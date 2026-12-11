package controllers

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/services"
	"fanuc-backend/utils"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ===========================================================================
// Visitor analytics v2: browser collection endpoint + dashboard queries.
// The legacy request-log endpoints in analytics.go are left untouched.
// ===========================================================================

const maxCollectBody = 32 << 10

// Collect receives tracker beacons. It always answers quickly; enrichment and
// persistence happen in the background writer.
// POST /api/v1/public/analytics/collect
func (ac *AnalyticsController) Collect(c *gin.Context) {
	body, err := io.ReadAll(io.LimitReader(c.Request.Body, maxCollectBody+1))
	if err != nil || len(body) == 0 || len(body) > maxCollectBody {
		c.Status(http.StatusBadRequest)
		return
	}
	var payload services.CollectPayload
	if err := json.Unmarshal(body, &payload); err != nil {
		c.Status(http.StatusBadRequest)
		return
	}

	db := config.GetDB()
	settings := services.GetCollectSettings(db)
	if !settings.Tracking {
		c.Status(http.StatusNoContent)
		return
	}

	ip := strings.TrimSpace(c.ClientIP())
	if !services.IsPublicIP(ip) || settings.IsExcludedIP(ip) {
		c.Status(http.StatusNoContent)
		return
	}

	if settings.ExcludeAdmin {
		if tok, err := c.Cookie(utils.AdminAuthCookieName); err == nil && tok != "" {
			if _, err := utils.ValidateToken(tok); err == nil {
				c.Status(http.StatusNoContent)
				return
			}
		}
	}

	var customerID *uint
	if tok, err := c.Cookie(utils.CustomerAuthCookieName); err == nil && tok != "" {
		if claims, err := utils.ValidateCustomerToken(tok); err == nil && claims.CustomerID > 0 {
			id := claims.CustomerID
			customerID = &id
		}
	}

	ua := c.GetHeader("User-Agent")
	shieldCookie, _ := c.Cookie(services.ShieldCookieName)
	shieldBot, shieldBotReason, dropBeacon := services.ClassifyBotWithShield(
		c.Request.Context(),
		ip,
		ua,
		c.GetHeader("Sec-Fetch-Mode"),
		c.GetHeader("Sec-Fetch-Site"),
		c.GetHeader("Sec-CH-UA"),
		c.GetHeader("Accept-Language"),
		shieldCookie,
		payload.VisitorID,
		true,
	)
	if dropBeacon {
		c.Status(http.StatusNoContent)
		return
	}

	cookieValid := services.VerifyShieldCookie(shieldCookie, ip, ua, services.GetBotShieldConfig().PowCookieTTLMin)
	if cookieValid {
		services.RecordVerifiedHumanIP(ip)
	}
	meta := services.CollectMeta{
		IP:                ip,
		UserAgent:         ua,
		CFCountry:         c.GetHeader("CF-IPCountry"),
		Host:              c.Request.Host,
		CustomerID:        customerID,
		ShieldIsBot:       shieldBot,
		ShieldBotReason:   shieldBotReason,
		ShieldCookieValid: cookieValid,
	}
	go services.ProcessCollect(payload, meta)
	c.Status(http.StatusNoContent)
}

// ---------------------------------------------------------------------------
// Query parsing & shared filter builder
// ---------------------------------------------------------------------------

type anQuery struct {
	From time.Time
	To   time.Time
	TZ   int // minutes east of UTC, used for hour/day buckets
	Bots bool
	Dims map[string]string
	Page string
}

// Session-level dimensions that can be used as filters (f_<key>=value).
var anSessionFilterCols = map[string]string{
	"channel":      "channel",
	"referrer":     "referrer_host",
	"utm_source":   "utm_source",
	"utm_medium":   "utm_medium",
	"utm_campaign": "utm_campaign",
	"country":      "country_code",
	"region":       "region",
	"city":         "city",
	"device":       "device",
	"browser":      "browser",
	"os":           "os",
	"language":     "language",
	"entry":        "entry_path",
	"exit":         "exit_path",
	"visitor_type": "",
}

const anNone = "(none)"

func parseAnQuery(c *gin.Context) (anQuery, error) {
	q := anQuery{Dims: map[string]string{}}
	now := time.Now().UTC()
	q.To = now
	q.From = now.Add(-7 * 24 * time.Hour)
	if v := strings.TrimSpace(c.Query("from")); v != "" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil {
			return q, errors.New("invalid 'from' (RFC3339 expected)")
		}
		q.From = t.UTC()
	}
	if v := strings.TrimSpace(c.Query("to")); v != "" {
		t, err := time.Parse(time.RFC3339, v)
		if err != nil {
			return q, errors.New("invalid 'to' (RFC3339 expected)")
		}
		q.To = t.UTC()
	}
	if !q.From.Before(q.To) {
		return q, errors.New("'from' must be before 'to'")
	}
	if q.To.Sub(q.From) > 400*24*time.Hour {
		return q, errors.New("date range is limited to 400 days")
	}
	if v, err := strconv.Atoi(c.DefaultQuery("tz", "0")); err == nil && v >= -840 && v <= 840 {
		q.TZ = v
	}
	q.Bots = c.Query("bots") == "1"
	for key := range anSessionFilterCols {
		if v := strings.TrimSpace(c.Query("f_" + key)); v != "" {
			if len(v) > 500 {
				v = v[:500]
			}
			q.Dims[key] = v
		}
	}
	if v := strings.TrimSpace(c.Query("f_page")); v != "" {
		if len(v) > 500 {
			v = v[:500]
		}
		q.Page = v
	}
	return q, nil
}

func (q anQuery) hasFilters() bool { return len(q.Dims) > 0 || q.Page != "" }

func (q anQuery) previous() anQuery {
	p := q
	d := q.To.Sub(q.From)
	p.To = q.From
	p.From = q.From.Add(-d)
	return p
}

// sessionWhere builds the WHERE clause for analytics_sessions aliased as a.
// withRange limits sessions by start time; event queries pass false and
// filter on the event timestamp instead.
func (q anQuery) sessionWhere(a string, withRange bool) (string, []interface{}) {
	var conds []string
	var args []interface{}
	if withRange {
		conds = append(conds, a+".started_at >= ?", a+".started_at < ?")
		args = append(args, q.From, q.To)
	}
	if !q.Bots {
		conds = append(conds, a+".is_bot = 0")
	}
	keys := make([]string, 0, len(q.Dims))
	for k := range q.Dims {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		v := q.Dims[k]
		if k == "visitor_type" {
			switch v {
			case "new":
				conds = append(conds, a+".is_new_visitor = 1")
			case "returning":
				conds = append(conds, a+".is_new_visitor = 0")
			}
			continue
		}
		col := anSessionFilterCols[k]
		if v == anNone {
			v = ""
		}
		conds = append(conds, a+"."+col+" = ?")
		args = append(args, v)
	}
	if q.Page != "" {
		conds = append(conds, a+".session_id IN (SELECT pe.session_id FROM analytics_events pe WHERE pe.type = 'pageview' AND pe.path = ? AND pe.created_at >= ? AND pe.created_at < ?)")
		args = append(args, q.Page, q.From, q.To)
	}
	if len(conds) == 0 {
		return "1=1", nil
	}
	return strings.Join(conds, " AND "), args
}

func anDB(c *gin.Context) *gorm.DB {
	db := config.GetDB()
	if db == nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Database not initialized"})
	}
	return db
}

func anBadRequest(c *gin.Context, err error) {
	c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error()})
}

func anServerError(c *gin.Context, err error) {
	c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Analytics query failed", Error: err.Error()})
}

func round1(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*10) / 10
}

// Session duration is capped so one forgotten tab cannot skew averages.
const anDurationExpr = "LEAST(GREATEST(TIMESTAMPDIFF(SECOND, s.started_at, s.last_seen_at), 0), 14400)"

// GA4-aligned bounce definition: single-page visit with zero events AND < 10s engaged time.
const anBounceExpr = "CASE WHEN s.pageviews <= 1 AND s.events = 0 AND TIMESTAMPDIFF(SECOND, s.started_at, s.last_seen_at) < 10 THEN 1 ELSE 0 END"

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/summary
// ---------------------------------------------------------------------------

type anMetrics struct {
	Visitors       int64   `json:"visitors"`
	Visits         int64   `json:"visits"`
	Pageviews      int64   `json:"pageviews"`
	ViewsPerVisit  float64 `json:"views_per_visit"`
	BounceRate     float64 `json:"bounce_rate"`
	AvgDuration    float64 `json:"avg_duration"`
	NewVisitorRate float64 `json:"new_visitor_rate"`
	ProductVisits  int64   `json:"product_visits"`
	CartVisits     int64   `json:"cart_visits"`
	CheckoutVisits int64   `json:"checkout_visits"`
	PurchaseVisits int64   `json:"purchase_visits"`
	ConversionRate float64 `json:"conversion_rate"`
	CartRate       float64 `json:"cart_rate"`
	Orders         int64   `json:"orders"`
	Revenue        float64 `json:"revenue"`
}

func computeMetrics(db *gorm.DB, q anQuery) (anMetrics, error) {
	var m anMetrics
	where, args := q.sessionWhere("s", true)
	var row struct {
		Visits   int64
		Visitors int64
		Bounces  int64
		DurSum   int64
		NewVis   int64
	}
	if err := db.Raw(`SELECT COUNT(*) AS visits, COUNT(DISTINCT s.visitor_id) AS visitors,
		COALESCE(SUM(`+anBounceExpr+`),0) AS bounces,
		COALESCE(SUM(`+anDurationExpr+`),0) AS dur_sum,
		COALESCE(SUM(s.is_new_visitor),0) AS new_vis
		FROM analytics_sessions s WHERE `+where, args...).Scan(&row).Error; err != nil {
		return m, err
	}
	m.Visits, m.Visitors = row.Visits, row.Visitors

	ew, eargs := q.sessionWhere("s", false)
	pvSQL := `SELECT COUNT(*) FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.type = 'pageview' AND e.created_at >= ? AND e.created_at < ?`
	if !q.Bots {
		pvSQL += " AND e.is_bot = 0"
	}
	pvArgs := []interface{}{q.From, q.To}
	if q.Page != "" {
		pvSQL += " AND e.path = ?"
		pvArgs = append(pvArgs, q.Page)
	}
	pvArgs = append(pvArgs, eargs...)
	if err := db.Raw(pvSQL+" AND "+ew, pvArgs...).Scan(&m.Pageviews).Error; err != nil {
		return m, err
	}

	// Funnel steps: distinct visits that reached each step inside the range.
	var steps []struct {
		Step string
		N    int64
	}
	stepArgs := append([]interface{}{q.From, q.To}, eargs...)
	if err := db.Raw(`SELECT CASE WHEN e.type = 'pageview' THEN 'product' ELSE e.name END AS step, COUNT(DISTINCT e.session_id) AS n
		FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.created_at >= ? AND e.created_at < ?
		  AND ((e.type = 'pageview' AND e.product_slug <> '') OR (e.type = 'event' AND e.name IN ('add_to_cart','begin_checkout','purchase')))
		  AND `+ew+` GROUP BY step`, stepArgs...).Scan(&steps).Error; err != nil {
		return m, err
	}
	for _, s := range steps {
		switch s.Step {
		case "product":
			m.ProductVisits = s.N
		case "add_to_cart":
			m.CartVisits = s.N
		case "begin_checkout":
			m.CheckoutVisits = s.N
		case "purchase":
			m.PurchaseVisits = s.N
		}
	}

	if m.Visits > 0 {
		v := float64(m.Visits)
		m.ViewsPerVisit = math.Round(float64(m.Pageviews)/v*100) / 100
		m.BounceRate = round1(float64(row.Bounces) / v * 100)
		m.AvgDuration = math.Round(float64(row.DurSum) / v)
		m.NewVisitorRate = round1(float64(row.NewVis) / v * 100)
		m.ConversionRate = math.Round(float64(m.PurchaseVisits)/v*10000) / 100
		m.CartRate = math.Round(float64(m.CartVisits)/v*10000) / 100
	}

	// Orders are the source of truth for money; they are site-wide, so they
	// are only meaningful when no visitor filter is applied.
	if !q.hasFilters() {
		var o struct {
			N   int64
			Rev float64
		}
		if err := db.Raw(`SELECT COUNT(*) AS n, COALESCE(SUM(total_amount - COALESCE(refunded_amount,0)),0) AS rev
			FROM orders WHERE payment_status IN ('paid','partially_refunded') AND created_at >= ? AND created_at < ?`,
			q.From, q.To).Scan(&o).Error; err == nil {
			m.Orders = o.N
			m.Revenue = math.Round(o.Rev*100) / 100
			if m.Visits > 0 && o.N > m.PurchaseVisits {
				m.ConversionRate = math.Round(float64(o.N)/float64(m.Visits)*10000) / 100
			}
		}
	}
	return m, nil
}

func (ac *AnalyticsController) V2Summary(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}
	cacheKey := "summary:" + c.Request.URL.RawQuery
	serveAnalyticsCached(c, cacheKey, anQueryTTL(q, 20*time.Second, 120*time.Second), func() (interface{}, error) {
		cur, err := computeMetrics(db, q)
		if err != nil {
			return nil, err
		}
		prev, err := computeMetrics(db, q.previous())
		if err != nil {
			return nil, err
		}
		firstEvent, legacyCount := getAnalyticsMetaCached(db)
		settings := services.GetCollectSettings(db)
		var botStats struct {
			BotSessions int64
			BotVisitors int64
		}
		_ = db.Raw(`SELECT COUNT(*) AS bot_sessions, COUNT(DISTINCT visitor_id) AS bot_visitors
			FROM analytics_sessions WHERE started_at >= ? AND started_at < ? AND is_bot = 1`, q.From, q.To).Scan(&botStats).Error
		return gin.H{
			"current":                   cur,
			"previous":                  prev,
			"orders_available":          !q.hasFilters(),
			"tracking_since":            firstEvent,
			"legacy_visitor_logs_count": legacyCount,
			"exclude_admin":             settings.ExcludeAdmin,
			"tracking_enabled":          settings.Tracking,
			"bot_sessions":              botStats.BotSessions,
			"bot_visitors":              botStats.BotVisitors,
		}, nil
	})
}

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/timeseries?interval=auto|hour|day
// ---------------------------------------------------------------------------

type anPoint struct {
	Bucket      string  `json:"bucket"`
	Visitors    int64   `json:"visitors"`
	Visits      int64   `json:"visits"`
	Pageviews   int64   `json:"pageviews"`
	BounceRate  float64 `json:"bounce_rate"`
	AvgDuration float64 `json:"avg_duration"`
}

func anBucketKeys(from, to time.Time, tz int, hourly bool) []string {
	loc := time.FixedZone("local", tz*60)
	s := from.In(loc)
	var cur time.Time
	layout := "2006-01-02"
	if hourly {
		cur = time.Date(s.Year(), s.Month(), s.Day(), s.Hour(), 0, 0, 0, loc)
		layout = "2006-01-02 15:00"
	} else {
		cur = time.Date(s.Year(), s.Month(), s.Day(), 0, 0, 0, 0, loc)
	}
	end := to.In(loc)
	var keys []string
	for cur.Before(end) && len(keys) < 1000 {
		keys = append(keys, cur.Format(layout))
		if hourly {
			cur = cur.Add(time.Hour)
		} else {
			cur = cur.AddDate(0, 0, 1)
		}
	}
	return keys
}

func computeSeries(db *gorm.DB, q anQuery, hourly bool) ([]anPoint, error) {
	format := "%Y-%m-%d"
	if hourly {
		format = "%Y-%m-%d %H:00"
	}
	where, args := q.sessionWhere("s", true)
	var srows []struct {
		B        string
		Visits   int64
		Visitors int64
		Bounces  int64
		DurSum   int64
	}
	sargs := append([]interface{}{q.TZ, format}, args...)
	if err := db.Raw(`SELECT DATE_FORMAT(DATE_ADD(s.started_at, INTERVAL ? MINUTE), ?) AS b,
		COUNT(*) AS visits, COUNT(DISTINCT s.visitor_id) AS visitors,
		COALESCE(SUM(`+anBounceExpr+`),0) AS bounces, COALESCE(SUM(`+anDurationExpr+`),0) AS dur_sum
		FROM analytics_sessions s WHERE `+where+` GROUP BY b`, sargs...).Scan(&srows).Error; err != nil {
		return nil, err
	}
	ew, eargs := q.sessionWhere("s", false)
	pargs := []interface{}{q.TZ, format, q.From, q.To}
	pvSQL := `SELECT DATE_FORMAT(DATE_ADD(e.created_at, INTERVAL ? MINUTE), ?) AS b, COUNT(*) AS n
		FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.type = 'pageview' AND e.created_at >= ? AND e.created_at < ?`
	if !q.Bots {
		pvSQL += " AND e.is_bot = 0"
	}
	if q.Page != "" {
		pvSQL += " AND e.path = ?"
		pargs = append(pargs, q.Page)
	}
	pargs = append(pargs, eargs...)
	var prows []struct {
		B string
		N int64
	}
	if err := db.Raw(pvSQL+" AND "+ew+" GROUP BY b", pargs...).Scan(&prows).Error; err != nil {
		return nil, err
	}

	byKey := map[string]*anPoint{}
	keys := anBucketKeys(q.From, q.To, q.TZ, hourly)
	out := make([]anPoint, len(keys))
	for i, k := range keys {
		out[i] = anPoint{Bucket: k}
		byKey[k] = &out[i]
	}
	for _, r := range srows {
		if p, ok := byKey[r.B]; ok {
			p.Visits, p.Visitors = r.Visits, r.Visitors
			if r.Visits > 0 {
				p.BounceRate = round1(float64(r.Bounces) / float64(r.Visits) * 100)
				p.AvgDuration = math.Round(float64(r.DurSum) / float64(r.Visits))
			}
		}
	}
	for _, r := range prows {
		if p, ok := byKey[r.B]; ok {
			p.Pageviews = r.N
		}
	}
	return out, nil
}

func (ac *AnalyticsController) V2Timeseries(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}
	interval := c.DefaultQuery("interval", "auto")
	hourly := interval == "hour" || (interval == "auto" && q.To.Sub(q.From) <= 48*time.Hour)
	if hourly && q.To.Sub(q.From) > 31*24*time.Hour {
		hourly = false
	}
	cacheKey := "timeseries:" + c.Request.URL.RawQuery
	serveAnalyticsCached(c, cacheKey, anQueryTTL(q, 20*time.Second, 120*time.Second), func() (interface{}, error) {
		cur, err := computeSeries(db, q, hourly)
		if err != nil {
			return nil, err
		}
		prev, err := computeSeries(db, q.previous(), hourly)
		if err != nil {
			return nil, err
		}
		iv := "day"
		if hourly {
			iv = "hour"
		}
		return gin.H{"interval": iv, "current": cur, "previous": prev}, nil
	})
}

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/breakdown?dim=...&limit=
// ---------------------------------------------------------------------------

type anBreakdownRow struct {
	Key         string  `json:"key"`
	Label2      string  `json:"label2"`
	Visitors    int64   `json:"visitors"`
	Visits      int64   `json:"visits"`
	Pageviews   int64   `json:"pageviews"`
	BounceRate  float64 `json:"bounce_rate"`
	AvgDuration float64 `json:"avg_duration"`
	AvgTime     float64 `json:"avg_time"`
	AvgScroll   float64 `json:"avg_scroll"`
	Carts       int64   `json:"carts"`
	Purchases   int64   `json:"purchases"`
	// Product report only
	ProductID    uint    `json:"product_id,omitempty"`
	ProductName  string  `json:"product_name,omitempty"`
	ProductSKU   string  `json:"product_sku,omitempty"`
	ProductSlug  string  `json:"product_slug,omitempty"`
	ProductImage string  `json:"product_image,omitempty"`
	ProductPrice float64 `json:"product_price,omitempty"`
	Adds         int64   `json:"adds,omitempty"`
}

type anSessionDim struct {
	key, label2, group string
}

var anSessionDims = map[string]anSessionDim{
	"channel":      {"s.channel", "''", "s.channel"},
	"referrer":     {"s.referrer_host", "''", "s.referrer_host"},
	"utm_source":   {"s.utm_source", "''", "s.utm_source"},
	"utm_medium":   {"s.utm_medium", "''", "s.utm_medium"},
	"utm_campaign": {"s.utm_campaign", "''", "s.utm_campaign"},
	"country":      {"s.country_code", "MAX(s.country)", "s.country_code"},
	"region":       {"s.region", "s.country_code", "s.region, s.country_code"},
	"city":         {"s.city", "s.country_code", "s.city, s.country_code"},
	"device":       {"s.device", "''", "s.device"},
	"browser":      {"s.browser", "''", "s.browser"},
	"os":           {"s.os", "''", "s.os"},
	"language":     {"s.language", "''", "s.language"},
	"entry":        {"s.entry_path", "''", "s.entry_path"},
	"exit":         {"s.exit_path", "''", "s.exit_path"},
	"visitor_type": {"CASE WHEN s.is_new_visitor = 1 THEN 'new' ELSE 'returning' END", "''", "s.is_new_visitor"},
}

func (ac *AnalyticsController) V2Breakdown(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "10"))
	if limit < 1 || limit > 200 {
		limit = 10
	}
	dim := c.Query("dim")

	if dim != "page" && dim != "product" {
		if _, ok := anSessionDims[dim]; !ok {
			anBadRequest(c, errors.New("unknown dimension"))
			return
		}
	}
	cacheKey := "breakdown:" + c.Request.URL.RawQuery
	serveAnalyticsCached(c, cacheKey, anQueryTTL(q, 20*time.Second, 120*time.Second), func() (interface{}, error) {
		var rows []anBreakdownRow
		var berr error
		switch {
		case dim == "page":
			rows, berr = anPageBreakdown(db, q, limit)
		case dim == "product":
			rows, berr = anProductBreakdown(db, q, limit)
		default:
			d := anSessionDims[dim]
			where, args := q.sessionWhere("s", true)
			var raw []struct {
				K         string
				L2        string
				Visitors  int64
				Visits    int64
				Pageviews int64
				Bounces   int64
				DurSum    int64
				Carts     int64
				Purchases int64
			}
			args = append(args, limit)
			berr = db.Raw(`SELECT `+d.key+` AS k, `+d.label2+` AS l2,
				COUNT(DISTINCT s.visitor_id) AS visitors, COUNT(*) AS visits, COALESCE(SUM(s.pageviews),0) AS pageviews,
				COALESCE(SUM(`+anBounceExpr+`),0) AS bounces, COALESCE(SUM(`+anDurationExpr+`),0) AS dur_sum,
				COALESCE(SUM(s.events > 0 AND EXISTS(SELECT 1 FROM analytics_events x WHERE x.session_id = s.session_id AND x.type = 'event' AND x.name = 'add_to_cart')),0) AS carts,
				COALESCE(SUM(s.events > 0 AND EXISTS(SELECT 1 FROM analytics_events x WHERE x.session_id = s.session_id AND x.type = 'event' AND x.name = 'purchase')),0) AS purchases
				FROM analytics_sessions s WHERE `+where+` GROUP BY `+d.group+`
				ORDER BY visitors DESC, visits DESC LIMIT ?`, args...).Scan(&raw).Error
			for _, r := range raw {
				row := anBreakdownRow{Key: r.K, Label2: r.L2, Visitors: r.Visitors, Visits: r.Visits, Pageviews: r.Pageviews, Carts: r.Carts, Purchases: r.Purchases}
				if r.Visits > 0 {
					row.BounceRate = round1(float64(r.Bounces) / float64(r.Visits) * 100)
					row.AvgDuration = math.Round(float64(r.DurSum) / float64(r.Visits))
				}
				rows = append(rows, row)
			}
		}
		if berr != nil {
			return nil, berr
		}
		if rows == nil {
			rows = []anBreakdownRow{}
		}
		return rows, nil
	})
}

func anPageBreakdown(db *gorm.DB, q anQuery, limit int) ([]anBreakdownRow, error) {
	ew, eargs := q.sessionWhere("s", false)
	args := []interface{}{q.From, q.To}
	sql := `SELECT e.path AS k, MAX(e.title) AS l2, COUNT(DISTINCT e.visitor_id) AS visitors,
		COUNT(DISTINCT e.session_id) AS visits, COUNT(*) AS pageviews,
		AVG(NULLIF(e.engaged_ms, 0)) AS avg_ms, AVG(NULLIF(e.scroll_pct, 0)) AS avg_scroll
		FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.type = 'pageview' AND e.created_at >= ? AND e.created_at < ?`
	if !q.Bots {
		sql += " AND e.is_bot = 0"
	}
	if q.Page != "" {
		sql += " AND e.path = ?"
		args = append(args, q.Page)
	}
	args = append(args, eargs...)
	args = append(args, limit)
	var raw []struct {
		K         string
		L2        string
		Visitors  int64
		Visits    int64
		Pageviews int64
		AvgMs     *float64
		AvgScroll *float64
	}
	if err := db.Raw(sql+" AND "+ew+" GROUP BY e.path ORDER BY visitors DESC, pageviews DESC LIMIT ?", args...).Scan(&raw).Error; err != nil {
		return nil, err
	}
	rows := make([]anBreakdownRow, 0, len(raw))
	for _, r := range raw {
		row := anBreakdownRow{Key: r.K, Label2: r.L2, Visitors: r.Visitors, Visits: r.Visits, Pageviews: r.Pageviews}
		if r.AvgMs != nil {
			row.AvgTime = math.Round(*r.AvgMs / 1000)
		}
		if r.AvgScroll != nil {
			row.AvgScroll = math.Round(*r.AvgScroll)
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func anProductBreakdown(db *gorm.DB, q anQuery, limit int) ([]anBreakdownRow, error) {
	ew, eargs := q.sessionWhere("s", false)
	args := append([]interface{}{q.From, q.To}, eargs...)
	// Fetch more than requested: slug and SKU URLs of one product are merged below.
	args = append(args, limit*2)
	var raw []struct {
		K         string
		Visitors  int64
		Pageviews int64
		Visits    int64
		AvgMs     *float64
		Carts     int64
		Adds      int64
	}
	if err := db.Raw(`SELECT e.product_slug AS k,
		COUNT(DISTINCT e.visitor_id) AS visitors,
		COALESCE(SUM(CASE WHEN e.type = 'pageview' THEN 1 ELSE 0 END),0) AS pageviews,
		COUNT(DISTINCT CASE WHEN e.type = 'pageview' THEN e.session_id END) AS visits,
		AVG(CASE WHEN e.type = 'pageview' THEN NULLIF(e.engaged_ms, 0) END) AS avg_ms,
		COUNT(DISTINCT CASE WHEN e.type = 'event' THEN e.session_id END) AS carts,
		COALESCE(SUM(CASE WHEN e.type = 'event' THEN 1 ELSE 0 END),0) AS adds
		FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.product_slug <> '' AND e.created_at >= ? AND e.created_at < ?
		  AND (e.type = 'pageview' OR (e.type = 'event' AND e.name = 'add_to_cart'))
		  AND `+ew+`
		GROUP BY e.product_slug ORDER BY pageviews DESC, adds DESC LIMIT ?`, args...).Scan(&raw).Error; err != nil {
		return nil, err
	}
	if len(raw) == 0 {
		return []anBreakdownRow{}, nil
	}

	tokens := make([]string, 0, len(raw))
	for _, r := range raw {
		tokens = append(tokens, r.K)
	}
	var products []struct {
		ID    uint
		Name  string
		SKU   string
		Slug  string
		Price float64
	}
	if err := db.Raw(`SELECT id, name, sku, slug, price FROM products WHERE slug IN ? UNION SELECT id, name, sku, slug, price FROM products WHERE sku IN ?`, tokens, tokens).Scan(&products).Error; err != nil {
		return nil, err
	}
	byToken := map[string]int{}
	ids := make([]uint, 0, len(products))
	for i, p := range products {
		byToken[strings.ToLower(p.Slug)] = i
		byToken[strings.ToLower(p.SKU)] = i
		ids = append(ids, p.ID)
	}
	images := map[uint]string{}
	if len(ids) > 0 {
		var imgs []struct {
			ProductID uint
			URL       string
		}
		if err := db.Raw(`SELECT product_id, url FROM product_images WHERE product_id IN ? ORDER BY is_primary DESC, sort_order ASC, id ASC`, ids).Scan(&imgs).Error; err == nil {
			for _, im := range imgs {
				if _, ok := images[im.ProductID]; !ok {
					images[im.ProductID] = im.URL
				}
			}
		}
	}

	merged := map[string]*anBreakdownRow{}
	var order []string
	for _, r := range raw {
		key := "slug:" + r.K
		row := anBreakdownRow{Key: r.K, ProductSlug: r.K}
		if i, ok := byToken[r.K]; ok {
			p := products[i]
			key = "id:" + strconv.FormatUint(uint64(p.ID), 10)
			row = anBreakdownRow{Key: p.Slug, ProductID: p.ID, ProductName: p.Name, ProductSKU: p.SKU, ProductSlug: p.Slug, ProductPrice: p.Price, ProductImage: images[p.ID]}
		}
		existing, ok := merged[key]
		if !ok {
			cp := row
			existing = &cp
			merged[key] = existing
			order = append(order, key)
		}
		existing.Visitors += r.Visitors
		existing.Pageviews += r.Pageviews
		existing.Visits += r.Visits
		existing.Carts += r.Carts
		existing.Adds += r.Adds
		if r.AvgMs != nil && *r.AvgMs > 0 {
			existing.AvgTime = math.Max(existing.AvgTime, math.Round(*r.AvgMs/1000))
		}
	}
	rows := make([]anBreakdownRow, 0, len(order))
	for _, k := range order {
		rows = append(rows, *merged[k])
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Pageviews > rows[j].Pageviews })
	if len(rows) > limit {
		rows = rows[:limit]
	}
	return rows, nil
}

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/realtime
// ---------------------------------------------------------------------------

func (ac *AnalyticsController) V2Realtime(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	serveAnalyticsCached(c, "realtime", 5*time.Second, func() (interface{}, error) {
		return computeV2Realtime(db)
	})
}

func computeV2Realtime(db *gorm.DB) (interface{}, error) {
	now := time.Now().UTC()
	since5 := now.Add(-5 * time.Minute)
	since30 := now.Add(-30 * time.Minute)

	var online int64
	if err := db.Raw(`SELECT COUNT(DISTINCT visitor_id) FROM analytics_sessions WHERE last_seen_at >= ? AND is_bot = 0`, since5).Scan(&online).Error; err != nil {
		return nil, err
	}

	var minuteRows []struct {
		M        string
		N        int64
		Visitors int64
	}
	if err := db.Raw(`SELECT DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS m, COUNT(*) AS n, COUNT(DISTINCT visitor_id) AS visitors
		FROM analytics_events WHERE type = 'pageview' AND is_bot = 0 AND created_at >= ? GROUP BY m`, since30).Scan(&minuteRows).Error; err != nil {
		return nil, err
	}
	byMinute := map[string][2]int64{}
	for _, r := range minuteRows {
		byMinute[r.M] = [2]int64{r.N, r.Visitors}
	}
	type minutePoint struct {
		MinutesAgo int   `json:"minutes_ago"`
		Pageviews  int64 `json:"pageviews"`
		Visitors   int64 `json:"visitors"`
	}
	minutes := make([]minutePoint, 0, 30)
	for i := 29; i >= 0; i-- {
		k := now.Add(-time.Duration(i) * time.Minute).Format("2006-01-02 15:04")
		v := byMinute[k]
		minutes = append(minutes, minutePoint{MinutesAgo: i, Pageviews: v[0], Visitors: v[1]})
	}

	type kv struct {
		K  string `json:"key"`
		L2 string `json:"label2"`
		N  int64  `json:"visitors"`
	}
	var topPages, topSources, topCountries []kv
	if err := db.Raw(`SELECT path AS k, MAX(title) AS l2, COUNT(DISTINCT visitor_id) AS n FROM analytics_events
		WHERE type = 'pageview' AND is_bot = 0 AND created_at >= ? GROUP BY path ORDER BY n DESC LIMIT 8`, since30).Scan(&topPages).Error; err != nil {
		return nil, err
	}
	if err := db.Raw(`SELECT channel AS k, '' AS l2, COUNT(DISTINCT visitor_id) AS n FROM analytics_sessions
		WHERE last_seen_at >= ? AND is_bot = 0 GROUP BY channel ORDER BY n DESC LIMIT 8`, since30).Scan(&topSources).Error; err != nil {
		return nil, err
	}
	if err := db.Raw(`SELECT country_code AS k, MAX(country) AS l2, COUNT(DISTINCT visitor_id) AS n FROM analytics_sessions
		WHERE last_seen_at >= ? AND is_bot = 0 GROUP BY country_code ORDER BY n DESC LIMIT 8`, since30).Scan(&topCountries).Error; err != nil {
		return nil, err
	}

	type feedRow struct {
		CreatedAt    time.Time `json:"created_at"`
		Type         string    `json:"type"`
		Name         string    `json:"name"`
		Path         string    `json:"path"`
		Title        string    `json:"title"`
		Value        float64   `json:"value"`
		SessionID    string    `json:"session_id"`
		CountryCode  string    `json:"country_code"`
		City         string    `json:"city"`
		Device       string    `json:"device"`
		Browser      string    `json:"browser"`
		OS           string    `json:"os"`
		Channel      string    `json:"channel"`
		ReferrerHost string    `json:"referrer_host"`
		IsNewVisitor bool      `json:"is_new_visitor"`
	}
	var feed []feedRow
	if err := db.Raw(`SELECT e.created_at, e.type, e.name, e.path, e.title, e.value, e.session_id,
		s.country_code, s.city, s.device, s.browser, s.os, s.channel, s.referrer_host, s.is_new_visitor
		FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.created_at >= ? AND e.is_bot = 0 ORDER BY e.created_at DESC, e.id DESC LIMIT 40`, since30).Scan(&feed).Error; err != nil {
		return nil, err
	}
	for _, list := range []*[]kv{&topPages, &topSources, &topCountries} {
		if *list == nil {
			*list = []kv{}
		}
	}
	if feed == nil {
		feed = []feedRow{}
	}
	type activeSessRow struct {
		SessionID         string    `json:"session_id"`
		IPAddress         string    `json:"ip_address"`
		CountryCode       string    `json:"country_code"`
		Country           string    `json:"country"`
		City              string    `json:"city"`
		Device            string    `json:"device"`
		Browser           string    `json:"browser"`
		OS                string    `json:"os"`
		Channel           string    `json:"channel"`
		ReferrerHost      string    `json:"referrer_host"`
		UTMCampaign       string    `json:"utm_campaign"`
		SearchKeyword     string    `json:"search_keyword"`
		EntryPath         string    `json:"entry_path"`
		ExitPath          string    `json:"exit_path"`
		Pageviews         int       `json:"pageviews"`
		Events            int       `json:"events"`
		IsNewVisitor      bool      `json:"is_new_visitor"`
		CustomerEmail     string    `json:"customer_email"`
		StartedAt         time.Time `json:"started_at"`
		LastSeenAt        time.Time `json:"last_seen_at"`
		ShieldStatus      string    `json:"shield_status" gorm:"-"`
		InferredKeyword   string    `json:"inferred_keyword,omitempty" gorm:"-"`
		KeywordBasis      string    `json:"keyword_basis,omitempty" gorm:"-"`
		KeywordConfidence string    `json:"keyword_confidence,omitempty" gorm:"-"`
	}
	var activeSessions []activeSessRow
	_ = db.Raw(`SELECT s.session_id, s.ip_address, s.country_code, s.country, s.city, s.device, s.browser, s.os,
		s.channel, s.referrer_host, s.utm_campaign, s.search_keyword, s.entry_path, s.exit_path, s.pageviews, s.events, s.is_new_visitor,
		COALESCE(cu.email, '') AS customer_email, s.started_at, s.last_seen_at
		FROM analytics_sessions s LEFT JOIN customers cu ON cu.id = s.customer_id
		WHERE s.last_seen_at >= ? AND s.is_bot = 0
		ORDER BY s.last_seen_at DESC LIMIT 30`, since5).Scan(&activeSessions).Error
	if activeSessions == nil {
		activeSessions = []activeSessRow{}
	} else if len(activeSessions) > 0 {
		ips := make([]string, 0, len(activeSessions))
		kwInputs := make([]kwSessionInput, 0, len(activeSessions))
		for _, a := range activeSessions {
			if a.IPAddress != "" {
				ips = append(ips, a.IPAddress)
			}
			kwInputs = append(kwInputs, kwSessionInput{
				SessionID:     a.SessionID,
				Channel:       a.Channel,
				ReferrerHost:  a.ReferrerHost,
				UTMCampaign:   a.UTMCampaign,
				SearchKeyword: a.SearchKeyword,
				EntryPath:     a.EntryPath,
			})
		}
		stMap := services.GetIPShieldStatuses(context.Background(), ips)
		kwMap := resolveSessionKeywords(db, kwInputs)
		for i := range activeSessions {
			if st, ok := stMap[activeSessions[i].IPAddress]; ok {
				activeSessions[i].ShieldStatus = st.Status
			} else {
				activeSessions[i].ShieldStatus = "normal"
			}
			if ik, ok := kwMap[activeSessions[i].SessionID]; ok {
				activeSessions[i].InferredKeyword = ik.Keyword
				activeSessions[i].KeywordBasis = ik.Basis
				activeSessions[i].KeywordConfidence = ik.Confidence
			}
		}
	}

	return gin.H{
		"online":          online,
		"server_time":     now,
		"minutes":         minutes,
		"top_pages":       topPages,
		"top_sources":     topSources,
		"top_countries":   topCountries,
		"feed":            feed,
		"active_sessions": activeSessions,
	}, nil
}

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/sessions  (visitor log)
// GET /admin/analytics/v2/sessions/:id
// ---------------------------------------------------------------------------

type anSessionRow struct {
	models.AnalyticsSession
	Duration          int64    `json:"duration"`
	IsLive            bool     `json:"is_live"`
	CustomerEmail     string   `json:"customer_email"`
	CustomerName      string   `json:"customer_name"`
	EventNames        []string `json:"event_names" gorm:"-"`
	VisitCount        int64    `json:"visit_count" gorm:"-"`
	ShieldStatus      string   `json:"shield_status" gorm:"-"`
	ShieldReason      string   `json:"shield_reason,omitempty" gorm:"-"`
	InferredKeyword   string   `json:"inferred_keyword,omitempty" gorm:"-"`
	KeywordBasis      string   `json:"keyword_basis,omitempty" gorm:"-"`
	KeywordConfidence string   `json:"keyword_confidence,omitempty" gorm:"-"`
	KeywordDetail     string   `json:"keyword_detail,omitempty" gorm:"-"`
}

func (ac *AnalyticsController) V2Sessions(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "25"))
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 25
	}

	now := time.Now().UTC()

	// The visitor log lists visits that were active in the range (not only
	// started in it), so a visit that is still going shows up immediately.
	where, args := q.sessionWhere("s", false)
	where = "s.last_seen_at >= ? AND s.started_at < ? AND " + where
	args = append([]interface{}{q.From, q.To}, args...)
	if search := strings.TrimSpace(c.Query("q")); search != "" {
		if len(search) > 100 {
			search = search[:100]
		}
		like := "%" + strings.ReplaceAll(strings.ReplaceAll(search, "%", "\\%"), "_", "\\_") + "%"
		where += " AND (s.ip_address LIKE ? OR s.visitor_id = ? OR s.session_id = ? OR s.entry_path LIKE ? OR s.exit_path LIKE ? OR s.city LIKE ? OR s.country LIKE ? OR s.referrer_host LIKE ? OR s.utm_source LIKE ? OR s.utm_campaign LIKE ? OR s.search_keyword LIKE ? OR COALESCE(cu.email,'') LIKE ? OR COALESCE(cu.full_name,'') LIKE ?)"
		args = append(args, like, search, search, like, like, like, like, like, like, like, like, like, like)
	}
	switch c.Query("has") {
	case "live":
		where += " AND s.last_seen_at >= ?"
		args = append(args, now.Add(-5*time.Minute))
	case "add_to_cart", "begin_checkout", "purchase":
		where += " AND s.events > 0 AND EXISTS(SELECT 1 FROM analytics_events x WHERE x.session_id = s.session_id AND x.type = 'event' AND x.name = ?)"
		args = append(args, c.Query("has"))
	case "customer":
		where += " AND s.customer_id IS NOT NULL"
	case "engaged":
		where += " AND (s.pageviews > 1 OR s.events > 0)"
	}

	var total int64
	if err := db.Raw("SELECT COUNT(*) FROM analytics_sessions s LEFT JOIN customers cu ON cu.id = s.customer_id WHERE "+where, args...).Scan(&total).Error; err != nil {
		anServerError(c, err)
		return
	}

	rows := []anSessionRow{}
	listArgs := append([]interface{}{}, args...)
	listArgs = append(listArgs, pageSize, (page-1)*pageSize)
	if err := db.Raw(`SELECT s.*, `+anDurationExpr+` AS duration,
		COALESCE(cu.email, '') AS customer_email, COALESCE(cu.full_name, '') AS customer_name
		FROM analytics_sessions s LEFT JOIN customers cu ON cu.id = s.customer_id
		WHERE `+where+` ORDER BY s.last_seen_at DESC LIMIT ? OFFSET ?`, listArgs...).Scan(&rows).Error; err != nil {
		anServerError(c, err)
		return
	}

	if len(rows) > 0 {
		sids := make([]string, 0, len(rows))
		vids := make([]string, 0, len(rows))
		ips := make([]string, 0, len(rows))
		for _, r := range rows {
			sids = append(sids, r.SessionID)
			vids = append(vids, r.VisitorID)
			if r.IPAddress != "" {
				ips = append(ips, r.IPAddress)
			}
		}
		var evs []struct {
			SessionID string
			Name      string
		}
		_ = db.Raw(`SELECT session_id, name FROM analytics_events WHERE session_id IN ? AND type = 'event' GROUP BY session_id, name`, sids).Scan(&evs).Error
		names := map[string][]string{}
		for _, e := range evs {
			names[e.SessionID] = append(names[e.SessionID], e.Name)
		}
		var vc []struct {
			VisitorID string
			N         int64
		}
		_ = db.Raw(`SELECT visitor_id, COUNT(*) AS n FROM analytics_sessions WHERE visitor_id IN ? GROUP BY visitor_id`, vids).Scan(&vc).Error
		counts := map[string]int64{}
		for _, v := range vc {
			counts[v.VisitorID] = v.N
		}
		shieldMap := services.GetIPShieldStatuses(c.Request.Context(), ips)
		kwInputs := make([]kwSessionInput, 0, len(rows))
		for _, r := range rows {
			kwInputs = append(kwInputs, kwSessionInput{
				SessionID:     r.SessionID,
				Channel:       r.Channel,
				ReferrerHost:  r.ReferrerHost,
				UTMCampaign:   r.UTMCampaign,
				SearchKeyword: r.SearchKeyword,
				EntryPath:     r.EntryPath,
			})
		}
		kwMap := resolveSessionKeywords(db, kwInputs)
		for i := range rows {
			rows[i].EventNames = names[rows[i].SessionID]
			if rows[i].EventNames == nil {
				rows[i].EventNames = []string{}
			}
			rows[i].VisitCount = counts[rows[i].VisitorID]
			rows[i].IsLive = now.Sub(rows[i].LastSeenAt) <= 5*time.Minute
			if st, ok := shieldMap[rows[i].IPAddress]; ok {
				rows[i].ShieldStatus = st.Status
				rows[i].ShieldReason = st.Reason
			} else {
				rows[i].ShieldStatus = "normal"
			}
			if ik, ok := kwMap[rows[i].SessionID]; ok {
				rows[i].InferredKeyword = ik.Keyword
				rows[i].KeywordBasis = ik.Basis
				rows[i].KeywordConfidence = ik.Confidence
				rows[i].KeywordDetail = ik.Detail
			}
		}
	}

	totalPages := int((total + int64(pageSize) - 1) / int64(pageSize))
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: gin.H{
		"data": rows, "page": page, "page_size": pageSize, "total": total, "total_pages": totalPages,
	}})
}

func (ac *AnalyticsController) V2SessionDetail(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	id := c.Param("id")
	if len(id) < 8 || len(id) > 40 {
		anBadRequest(c, errors.New("invalid session id"))
		return
	}
	var row anSessionRow
	res := db.Raw(`SELECT s.*, `+anDurationExpr+` AS duration,
		COALESCE(cu.email, '') AS customer_email, COALESCE(cu.full_name, '') AS customer_name
		FROM analytics_sessions s LEFT JOIN customers cu ON cu.id = s.customer_id WHERE s.session_id = ?`, id).Scan(&row)
	if res.Error != nil {
		anServerError(c, res.Error)
		return
	}
	if res.RowsAffected == 0 || row.SessionID == "" {
		c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "Session not found"})
		return
	}
	row.IsLive = time.Since(row.LastSeenAt) <= 5*time.Minute
	row.EventNames = []string{}

	var events []models.AnalyticsEvent
	if err := db.Where("session_id = ?", id).Order("created_at ASC, id ASC").Limit(500).Find(&events).Error; err != nil {
		anServerError(c, err)
		return
	}
	var others []struct {
		SessionID string    `json:"session_id"`
		StartedAt time.Time `json:"started_at"`
		Pageviews int       `json:"pageviews"`
		Channel   string    `json:"channel"`
		EntryPath string    `json:"entry_path"`
		DurationS int64     `json:"duration"`
	}
	_ = db.Raw(`SELECT s.session_id, s.started_at, s.pageviews, s.channel, s.entry_path, `+anDurationExpr+` AS duration_s
		FROM analytics_sessions s WHERE s.visitor_id = ? AND s.session_id <> ? ORDER BY s.started_at DESC LIMIT 10`, row.VisitorID, id).Scan(&others).Error
	var firstSeen struct{ T *time.Time }
	_ = db.Raw(`SELECT MIN(started_at) AS t FROM analytics_sessions WHERE visitor_id = ?`, row.VisitorID).Scan(&firstSeen).Error
	var visitCount int64
	_ = db.Raw(`SELECT COUNT(*) FROM analytics_sessions WHERE visitor_id = ?`, row.VisitorID).Scan(&visitCount).Error
	row.VisitCount = visitCount
	if row.IPAddress != "" {
		stMap := services.GetIPShieldStatuses(c.Request.Context(), []string{row.IPAddress})
		if st, ok := stMap[row.IPAddress]; ok {
			row.ShieldStatus = st.Status
			row.ShieldReason = st.Reason
		} else {
			row.ShieldStatus = "normal"
		}
	} else {
		row.ShieldStatus = "normal"
	}
	if kwMap := resolveSessionKeywords(db, []kwSessionInput{{
		SessionID:     row.SessionID,
		Channel:       row.Channel,
		ReferrerHost:  row.ReferrerHost,
		UTMCampaign:   row.UTMCampaign,
		SearchKeyword: row.SearchKeyword,
		EntryPath:     row.EntryPath,
	}}); len(kwMap) > 0 {
		if ik, ok := kwMap[row.SessionID]; ok {
			row.InferredKeyword = ik.Keyword
			row.KeywordBasis = ik.Basis
			row.KeywordConfidence = ik.Confidence
			row.KeywordDetail = ik.Detail
		}
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: gin.H{
		"session":            row,
		"events":             events,
		"other_sessions":     others,
		"visitor_first_seen": firstSeen.T,
	}})
}
