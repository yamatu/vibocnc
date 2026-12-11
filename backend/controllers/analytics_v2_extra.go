package controllers

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"fanuc-backend/models"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/heatmap  (7 days x 24 hours traffic intensity grid)
// ---------------------------------------------------------------------------

type anHeatmapCell struct {
	Day      int   `json:"day"`  // 0=Mon .. 6=Sun
	Hour     int   `json:"hour"` // 0..23
	Visits   int64 `json:"visits"`
	Visitors int64 `json:"visitors"`
}

func (ac *AnalyticsController) V2Heatmap(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}

	cacheKey := "heatmap:" + c.Request.URL.RawQuery
	serveAnalyticsCached(c, cacheKey, anQueryTTL(q, 30*time.Second, 180*time.Second), func() (interface{}, error) {
		where, args := q.sessionWhere("s", true)
		var aggRows []struct {
			D        int   `gorm:"column:d"`
			H        int   `gorm:"column:h"`
			Visits   int64 `gorm:"column:visits"`
			Visitors int64 `gorm:"column:visitors"`
		}
		// Aggregate directly in MySQL (<= 168 rows) instead of loading every session into Go memory.
		qArgs := append([]interface{}{q.TZ, q.TZ}, args...)
		if err := db.Raw(`SELECT ((DAYOFWEEK(DATE_ADD(s.started_at, INTERVAL ? MINUTE)) + 5) % 7) AS d,
			HOUR(DATE_ADD(s.started_at, INTERVAL ? MINUTE)) AS h,
			COUNT(*) AS visits,
			COUNT(DISTINCT s.visitor_id) AS visitors
			FROM analytics_sessions s WHERE `+where+`
			GROUP BY d, h`, qArgs...).Scan(&aggRows).Error; err != nil {
			return nil, err
		}

		grid := make([][]anHeatmapCell, 7)
		for d := 0; d < 7; d++ {
			grid[d] = make([]anHeatmapCell, 24)
			for h := 0; h < 24; h++ {
				grid[d][h] = anHeatmapCell{Day: d, Hour: h}
			}
		}
		var total int64
		for _, r := range aggRows {
			if r.D >= 0 && r.D < 7 && r.H >= 0 && r.H < 24 {
				grid[r.D][r.H].Visits = r.Visits
				grid[r.D][r.H].Visitors = r.Visitors
				total += r.Visits
			}
		}

		cells := make([]anHeatmapCell, 0, 7*24)
		var maxVisits int64
		peakDay, peakHour := 0, 0
		for d := 0; d < 7; d++ {
			for h := 0; h < 24; h++ {
				cell := grid[d][h]
				if cell.Visits > maxVisits {
					maxVisits = cell.Visits
					peakDay = d
					peakHour = h
				}
				cells = append(cells, cell)
			}
		}
		return gin.H{
			"cells":      cells,
			"max_visits": maxVisits,
			"peak_day":   peakDay,
			"peak_hour":  peakHour,
			"total":      total,
		}, nil
	})
}

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/events  (Custom events + Site search keywords)
// ---------------------------------------------------------------------------

type anEventSummaryRow struct {
	Name       string  `json:"name"`
	Count      int64   `json:"count"`
	Visitors   int64   `json:"visitors"`
	Sessions   int64   `json:"sessions"`
	TotalValue float64 `json:"total_value"`
}

type anSearchKeywordRow struct {
	Query       string `json:"query"`
	Searches    int64  `json:"searches"`
	Visitors    int64  `json:"visitors"`
	ZeroResults int64  `json:"zero_results"`
}

func (ac *AnalyticsController) V2Events(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}

	ew, eargs := q.sessionWhere("s", false)
	args := append([]interface{}{q.From, q.To}, eargs...)

	var eventRows []anEventSummaryRow
	if err := db.Raw(`SELECT e.name, COUNT(*) AS count, COUNT(DISTINCT e.visitor_id) AS visitors,
		COUNT(DISTINCT e.session_id) AS sessions, COALESCE(SUM(e.value), 0) AS total_value
		FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.type = 'event' AND e.name <> '' AND e.created_at >= ? AND e.created_at < ? AND `+ew+`
		GROUP BY e.name ORDER BY count DESC LIMIT 30`, args...).Scan(&eventRows).Error; err != nil {
		anServerError(c, err)
		return
	}
	for i := range eventRows {
		eventRows[i].TotalValue = math.Round(eventRows[i].TotalValue*100) / 100
	}
	if eventRows == nil {
		eventRows = []anEventSummaryRow{}
	}

	// Site search keywords (from event name = 'search')
	var rawSearches []struct {
		VisitorID string
		Props     string
	}
	_ = db.Raw(`SELECT e.visitor_id, e.props
		FROM analytics_events e JOIN analytics_sessions s ON s.session_id = e.session_id
		WHERE e.type = 'event' AND e.name = 'search' AND e.created_at >= ? AND e.created_at < ? AND `+ew+`
		ORDER BY e.created_at DESC LIMIT 2000`, args...).Scan(&rawSearches).Error

	type kwAgg struct {
		display     string
		searches    int64
		zeroResults int64
		visitors    map[string]struct{}
	}
	kwMap := map[string]*kwAgg{}
	for _, rs := range rawSearches {
		if strings.TrimSpace(rs.Props) == "" {
			continue
		}
		var props map[string]interface{}
		if json.Unmarshal([]byte(rs.Props), &props) != nil {
			continue
		}
		qRaw := ""
		for _, k := range []string{"query", "q", "term", "keyword"} {
			if s, ok := props[k].(string); ok && strings.TrimSpace(s) != "" {
				qRaw = strings.TrimSpace(s)
				break
			}
		}
		if qRaw == "" {
			continue
		}
		norm := strings.ToLower(qRaw)
		agg, ok := kwMap[norm]
		if !ok {
			agg = &kwAgg{display: qRaw, visitors: map[string]struct{}{}}
			kwMap[norm] = agg
		}
		agg.searches++
		if rs.VisitorID != "" {
			agg.visitors[rs.VisitorID] = struct{}{}
		}
		if rc, ok := props["results"].(float64); ok && rc == 0 {
			agg.zeroResults++
		}
	}

	keywords := make([]anSearchKeywordRow, 0, len(kwMap))
	for _, agg := range kwMap {
		keywords = append(keywords, anSearchKeywordRow{
			Query:       agg.display,
			Searches:    agg.searches,
			Visitors:    int64(len(agg.visitors)),
			ZeroResults: agg.zeroResults,
		})
	}
	sort.Slice(keywords, func(i, j int) bool {
		if keywords[i].Searches == keywords[j].Searches {
			return keywords[i].Visitors > keywords[j].Visitors
		}
		return keywords[i].Searches > keywords[j].Searches
	})
	if len(keywords) > 25 {
		keywords = keywords[:25]
	}

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "OK",
		Data: gin.H{
			"events":   eventRows,
			"searches": keywords,
		},
	})
}

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/export  (UTF-8 BOM CSV export of filtered sessions)
// ---------------------------------------------------------------------------

func (ac *AnalyticsController) V2ExportCSV(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}

	now := time.Now().UTC()
	where, args := q.sessionWhere("s", false)
	where = "s.last_seen_at >= ? AND s.started_at < ? AND " + where
	args = append([]interface{}{q.From, q.To}, args...)

	if search := strings.TrimSpace(c.Query("q")); search != "" {
		if len(search) > 100 {
			search = search[:100]
		}
		like := "%" + strings.ReplaceAll(strings.ReplaceAll(search, "%", "\\%"), "_", "\\_") + "%"
		where += " AND (s.ip_address LIKE ? OR s.visitor_id = ? OR s.session_id = ? OR s.entry_path LIKE ? OR s.exit_path LIKE ? OR s.city LIKE ? OR s.country LIKE ? OR s.referrer_host LIKE ? OR s.utm_source LIKE ? OR s.utm_campaign LIKE ? OR COALESCE(cu.email,'') LIKE ? OR COALESCE(cu.full_name,'') LIKE ?)"
		args = append(args, like, search, search, like, like, like, like, like, like, like, like, like)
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

	var rows []anSessionRow
	if err := db.Raw(`SELECT s.*, `+anDurationExpr+` AS duration,
		COALESCE(cu.email, '') AS customer_email, COALESCE(cu.full_name, '') AS customer_name
		FROM analytics_sessions s LEFT JOIN customers cu ON cu.id = s.customer_id
		WHERE `+where+` ORDER BY s.last_seen_at DESC LIMIT 5000`, args...).Scan(&rows).Error; err != nil {
		anServerError(c, err)
		return
	}

	loc := time.FixedZone("local", q.TZ*60)
	filename := fmt.Sprintf("vibocnc-analytics-sessions-%s.csv", time.Now().In(loc).Format("20060102-1504"))
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	// UTF-8 BOM so Excel opens Chinese/Unicode columns cleanly
	_, _ = c.Writer.Write([]byte{0xEF, 0xBB, 0xBF})

	w := csv.NewWriter(c.Writer)
	_ = w.Write([]string{
		"Started At", "Last Seen", "Duration (s)", "Visitor Type", "Customer Email",
		"IP Address", "Country", "Region", "City", "Channel", "Referrer",
		"Inbound Keyword", "Keyword Basis",
		"UTM Source", "UTM Medium", "UTM Campaign", "Device", "Browser", "OS",
		"Language", "Entry Page", "Exit Page", "Pageviews", "Events", "Is Bot", "Session ID",
	})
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
	for _, r := range rows {
		vt := "Returning"
		if r.IsNewVisitor {
			vt = "New"
		}
		botStr := "No"
		if r.IsBot {
			botStr = "Yes"
		}
		ik := kwMap[r.SessionID]
		_ = w.Write([]string{
			r.StartedAt.In(loc).Format("2006-01-02 15:04:05"),
			r.LastSeenAt.In(loc).Format("2006-01-02 15:04:05"),
			strconv.FormatInt(r.Duration, 10),
			vt,
			r.CustomerEmail,
			r.IPAddress,
			r.Country,
			r.Region,
			r.City,
			r.Channel,
			r.ReferrerHost,
			ik.Keyword,
			ik.Basis,
			r.UTMSource,
			r.UTMMedium,
			r.UTMCampaign,
			r.Device,
			r.Browser,
			r.OS,
			r.Language,
			r.EntryPath,
			r.ExitPath,
			strconv.Itoa(r.Pageviews),
			strconv.Itoa(r.Events),
			botStr,
			r.SessionID,
		})
	}
	w.Flush()
}
