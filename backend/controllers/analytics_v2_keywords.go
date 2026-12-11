package controllers

import (
	"encoding/json"
	"math"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ===========================================================================
// Inbound Search Keyword Intelligence (Exact + Landing-Page Attribution)
//
// Because modern search engines (Google, Bing, DuckDuckGo) encrypt referrer
// queries over HTTPS, this module combines:
//   1. Exact captured query terms (referrer q/wd/p/text, utm_term, landing ?q=)
//   2. On-site search queries made by the visitor during the same session
//   3. High-confidence landing-page attribution for Organic Search / AI / Paid:
//      - /products/<sku> -> "<Brand> <SKU>" (enriched in batch from products)
//      - /categories/<slug> -> Category name
//      - /news/<slug>, /blog/<slug> -> Clean article title / topic
//      - / -> Brand search
//   4. Direct/Referral landing directly onto a specific /products/<sku> page
//      (labeled transparently as "direct_product" for stripped-referrer mobile/app clicks)
// ===========================================================================

const analyticsSiteBrand = "Vibocnc"

var (
	kwLocalePrefixRe = regexp.MustCompile(`^/[a-z]{2}(?:-[a-z]{2,4})?(/.*)$`)
	kwTitleSuffixRe  = regexp.MustCompile(`(?i)\s*[\|\-–—]\s*(vibocnc|vcocncspare|vcocnc).*$`)
)

type InferredKeyword struct {
	Keyword    string `json:"inferred_keyword"`
	Basis      string `json:"keyword_basis"`      // exact | site_search | product_sku | category | article | brand | direct_product
	Confidence string `json:"keyword_confidence"` // high | medium | low
	Detail     string `json:"keyword_detail,omitempty"`
}

type kwSessionInput struct {
	SessionID     string
	Channel       string
	ReferrerHost  string
	UTMCampaign   string
	SearchKeyword string
	EntryPath     string
}

func stripLocaleFromPath(p string) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return "/"
	}
	if idx := strings.Index(p, "?"); idx >= 0 {
		p = p[:idx]
	}
	if m := kwLocalePrefixRe.FindStringSubmatch(p); len(m) == 2 {
		p = m[1]
	}
	if len(p) > 1 {
		p = strings.TrimRight(p, "/")
	}
	if p == "" {
		return "/"
	}
	return p
}

func extractProductTokenFromPath(entryPath string) string {
	p := stripLocaleFromPath(entryPath)
	low := strings.ToLower(p)
	if !strings.HasPrefix(low, "/products/") {
		return ""
	}
	raw := strings.TrimSpace(p[len("/products/"):])
	if raw == "" {
		return ""
	}
	if idx := strings.Index(raw, "/"); idx >= 0 {
		raw = raw[:idx]
	}
	if unesc, err := url.PathUnescape(raw); err == nil && strings.TrimSpace(unesc) != "" {
		raw = strings.TrimSpace(unesc)
	}
	return raw
}

func extractCategorySlugFromPath(entryPath string) string {
	p := stripLocaleFromPath(entryPath)
	low := strings.ToLower(p)
	if !strings.HasPrefix(low, "/categories/") {
		return ""
	}
	rest := strings.Trim(p[len("/categories/"):], "/")
	if rest == "" {
		return ""
	}
	parts := strings.Split(rest, "/")
	last := strings.TrimSpace(parts[len(parts)-1])
	if unesc, err := url.PathUnescape(last); err == nil && strings.TrimSpace(unesc) != "" {
		last = strings.TrimSpace(unesc)
	}
	return last
}

func isArticleEntryPath(entryPath string) bool {
	low := strings.ToLower(stripLocaleFromPath(entryPath))
	return strings.HasPrefix(low, "/news/") || strings.HasPrefix(low, "/blog/")
}

func humanizeURLSlug(slug string) string {
	s := strings.TrimSpace(slug)
	if s == "" {
		return ""
	}
	s = strings.ReplaceAll(s, "-", " ")
	s = strings.ReplaceAll(s, "_", " ")
	words := strings.Fields(s)
	acronyms := map[string]string{
		"cnc": "CNC", "plc": "PLC", "hmi": "HMI", "vfd": "VFD", "io": "I/O",
		"sto": "STO", "igbt": "IGBT", "cpu": "CPU", "ac": "AC", "dc": "DC",
		"pcb": "PCB", "fanuc": "FANUC", "abb": "ABB", "oem": "OEM", "led": "LED",
	}
	for i, w := range words {
		lw := strings.ToLower(w)
		if ac, ok := acronyms[lw]; ok {
			words[i] = ac
			continue
		}
		runes := []rune(w)
		if len(runes) > 0 {
			runes[0] = unicode.ToUpper(runes[0])
			words[i] = string(runes)
		}
	}
	out := strings.Join(words, " ")
	if len(out) > 96 {
		out = out[:96]
	}
	return out
}

func cleanLandingPageTitle(title string) string {
	t := strings.TrimSpace(title)
	if t == "" {
		return ""
	}
	t = kwTitleSuffixRe.ReplaceAllString(t, "")
	t = strings.TrimSpace(strings.TrimRight(t, "|-–— "))
	if len(t) > 100 {
		t = t[:100]
	}
	return t
}

func isSearchIntentChannel(ch string) bool {
	return ch == "Organic Search" || ch == "AI Assistants" || ch == "Paid"
}

func formatProductKeyword(brand, sku, partNum, name, fallbackToken string) (string, string) {
	code := strings.TrimSpace(sku)
	if code == "" {
		code = strings.TrimSpace(partNum)
	}
	if code == "" {
		code = strings.TrimSpace(fallbackToken)
	}
	b := strings.TrimSpace(brand)
	if b != "" && code != "" {
		if !strings.Contains(strings.ToLower(code), strings.ToLower(b)) {
			return b + " " + code, strings.TrimSpace(name)
		}
	}
	if code != "" {
		return code, strings.TrimSpace(name)
	}
	return strings.TrimSpace(name), ""
}

// resolveSessionKeywords resolves exact or inferred inbound search keywords for a batch
// of sessions using at most 4 lightweight batched SQL queries (zero N+1 queries).
func resolveSessionKeywords(db *gorm.DB, sessions []kwSessionInput) map[string]InferredKeyword {
	out := make(map[string]InferredKeyword, len(sessions))
	if db == nil || len(sessions) == 0 {
		return out
	}

	sids := make([]string, 0, len(sessions))
	prodTokensSet := map[string]struct{}{}
	catSlugsSet := map[string]struct{}{}
	articleSids := make([]string, 0)

	for _, s := range sessions {
		if s.SessionID != "" {
			sids = append(sids, s.SessionID)
		}
		if strings.TrimSpace(s.SearchKeyword) != "" {
			continue
		}
		if tok := extractProductTokenFromPath(s.EntryPath); tok != "" {
			prodTokensSet[tok] = struct{}{}
			prodTokensSet[strings.ToLower(tok)] = struct{}{}
		} else if slug := extractCategorySlugFromPath(s.EntryPath); slug != "" {
			catSlugsSet[strings.ToLower(slug)] = struct{}{}
		} else if isArticleEntryPath(s.EntryPath) && s.SessionID != "" {
			articleSids = append(articleSids, s.SessionID)
		}
	}

	// 1. Batched on-site search events for these sessions
	siteSearchBySID := map[string]string{}
	if len(sids) > 0 {
		var sEvs []struct {
			SessionID string
			Props     string
		}
		_ = db.Raw(`SELECT session_id, props FROM analytics_events
			WHERE session_id IN ? AND type = 'event' AND name = 'search' AND props <> ''
			ORDER BY created_at ASC`, sids).Scan(&sEvs).Error
		for _, ev := range sEvs {
			if _, exists := siteSearchBySID[ev.SessionID]; exists {
				continue
			}
			var props map[string]interface{}
			if json.Unmarshal([]byte(ev.Props), &props) != nil {
				continue
			}
			for _, k := range []string{"query", "q", "term", "keyword"} {
				if val, ok := props[k].(string); ok {
					val = strings.TrimSpace(val)
					if len(val) >= 2 {
						siteSearchBySID[ev.SessionID] = val
						break
					}
				}
			}
		}
	}

	// 2. Batched products lookup (matches slug, sku, or part_number)
	type prodMeta struct {
		SKU        string
		Slug       string
		Name       string
		Brand      string
		PartNumber string
	}
	prodByToken := map[string]prodMeta{}
	if len(prodTokensSet) > 0 {
		toks := make([]string, 0, len(prodTokensSet))
		for t := range prodTokensSet {
			toks = append(toks, t)
		}
		var prods []prodMeta
		_ = db.Raw(`SELECT sku, slug, name, COALESCE(brand,'') AS brand, COALESCE(part_number,'') AS part_number
			FROM products WHERE slug IN ?
			UNION
			SELECT sku, slug, name, COALESCE(brand,'') AS brand, COALESCE(part_number,'') AS part_number
			FROM products WHERE sku IN ?`, toks, toks).Scan(&prods).Error
		for _, p := range prods {
			if p.Slug != "" {
				prodByToken[strings.ToLower(p.Slug)] = p
			}
			if p.SKU != "" {
				prodByToken[strings.ToLower(p.SKU)] = p
			}
			if p.PartNumber != "" {
				prodByToken[strings.ToLower(p.PartNumber)] = p
			}
		}
	}

	// 3. Batched categories lookup
	catNameBySlug := map[string]string{}
	if len(catSlugsSet) > 0 {
		slugs := make([]string, 0, len(catSlugsSet))
		for sl := range catSlugsSet {
			slugs = append(slugs, sl)
		}
		var cats []struct {
			Slug string
			Name string
		}
		_ = db.Raw(`SELECT slug, name FROM categories WHERE slug IN ?`, slugs).Scan(&cats).Error
		for _, c := range cats {
			catNameBySlug[strings.ToLower(c.Slug)] = strings.TrimSpace(c.Name)
		}
	}

	// 4. Batched landing page titles for news/blog sessions
	articleTitleBySID := map[string]string{}
	if len(articleSids) > 0 {
		var titles []struct {
			SessionID string
			Title     string
		}
		_ = db.Raw(`SELECT session_id, title FROM analytics_events
			WHERE session_id IN ? AND type = 'pageview' AND title <> ''
			ORDER BY created_at ASC`, articleSids).Scan(&titles).Error
		for _, t := range titles {
			if _, exists := articleTitleBySID[t.SessionID]; !exists {
				articleTitleBySID[t.SessionID] = cleanLandingPageTitle(t.Title)
			}
		}
	}

	// 5. Assign priority-ordered keyword to each session
	for _, s := range sessions {
		if kw := strings.TrimSpace(s.SearchKeyword); kw != "" {
			out[s.SessionID] = InferredKeyword{
				Keyword:    kw,
				Basis:      "exact",
				Confidence: "high",
			}
			continue
		}
		if sq, ok := siteSearchBySID[s.SessionID]; ok && sq != "" {
			out[s.SessionID] = InferredKeyword{
				Keyword:    sq,
				Basis:      "site_search",
				Confidence: "high",
			}
			continue
		}

		searchIntent := isSearchIntentChannel(s.Channel)
		if tok := extractProductTokenFromPath(s.EntryPath); tok != "" {
			var kw, detail string
			if pm, ok := prodByToken[strings.ToLower(tok)]; ok {
				kw, detail = formatProductKeyword(pm.Brand, pm.SKU, pm.PartNumber, pm.Name, tok)
			} else {
				kw = strings.ToUpper(tok)
			}
			if kw != "" {
				if searchIntent {
					out[s.SessionID] = InferredKeyword{
						Keyword:    kw,
						Basis:      "product_sku",
						Confidence: "high",
						Detail:     detail,
					}
				} else {
					out[s.SessionID] = InferredKeyword{
						Keyword:    kw,
						Basis:      "direct_product",
						Confidence: "low",
						Detail:     detail,
					}
				}
			}
			continue
		}

		if !searchIntent {
			continue
		}

		if slug := extractCategorySlugFromPath(s.EntryPath); slug != "" {
			name := catNameBySlug[strings.ToLower(slug)]
			if name == "" {
				name = humanizeURLSlug(slug)
			}
			if name != "" {
				out[s.SessionID] = InferredKeyword{
					Keyword:    name,
					Basis:      "category",
					Confidence: "medium",
				}
			}
			continue
		}

		if isArticleEntryPath(s.EntryPath) {
			title := articleTitleBySID[s.SessionID]
			if title == "" {
				cleanP := stripLocaleFromPath(s.EntryPath)
				parts := strings.Split(strings.Trim(cleanP, "/"), "/")
				if len(parts) >= 2 {
					title = humanizeURLSlug(parts[len(parts)-1])
				}
			}
			if title != "" {
				out[s.SessionID] = InferredKeyword{
					Keyword:    title,
					Basis:      "article",
					Confidence: "medium",
				}
			}
			continue
		}

		cleanP := stripLocaleFromPath(s.EntryPath)
		switch cleanP {
		case "/":
			out[s.SessionID] = InferredKeyword{
				Keyword:    analyticsSiteBrand,
				Basis:      "brand",
				Confidence: "medium",
				Detail:     "Homepage brand search",
			}
		case "/products":
			kw := strings.TrimSpace(s.UTMCampaign)
			if kw == "" {
				kw = analyticsSiteBrand + " CNC Spare Parts"
			}
			out[s.SessionID] = InferredKeyword{
				Keyword:    kw,
				Basis:      "category",
				Confidence: "low",
				Detail:     "Catalog landing",
			}
		case "/categories":
			out[s.SessionID] = InferredKeyword{
				Keyword:    analyticsSiteBrand + " Automation Categories",
				Basis:      "category",
				Confidence: "low",
			}
		case "/repair-request":
			out[s.SessionID] = InferredKeyword{
				Keyword:    "CNC Servo & Automation Repair",
				Basis:      "category",
				Confidence: "medium",
			}
		}
	}

	return out
}

// ---------------------------------------------------------------------------
// GET /admin/analytics/v2/keywords  (Inbound Human Search Keyword Intelligence)
// ---------------------------------------------------------------------------

type anInboundKeywordRow struct {
	Keyword     string  `json:"keyword"`
	Detail      string  `json:"detail,omitempty"`
	Basis       string  `json:"basis"`
	Confidence  string  `json:"confidence"`
	TopChannel  string  `json:"top_channel"`
	TopReferrer string  `json:"top_referrer"`
	EntryPath   string  `json:"entry_path"`
	Visitors    int64   `json:"visitors"`
	Visits      int64   `json:"visits"`
	Pageviews   int64   `json:"pageviews"`
	AvgDuration float64 `json:"avg_duration"`
	Events      int64   `json:"events"`
}

func (ac *AnalyticsController) V2Keywords(c *gin.Context) {
	db := anDB(c)
	if db == nil {
		return
	}
	q, err := parseAnQuery(c)
	if err != nil {
		anBadRequest(c, err)
		return
	}

	cacheKey := "keywords:" + c.Request.URL.RawQuery
	serveAnalyticsCached(c, cacheKey, anQueryTTL(q, 20*time.Second, 90*time.Second), func() (interface{}, error) {
		where, args := q.sessionWhere("s", true)
		var rawSessions []struct {
			SessionID     string
			VisitorID     string
			Channel       string
			ReferrerHost  string
			UTMCampaign   string
			SearchKeyword string
			EntryPath     string
			Pageviews     int64
			Events        int64
			Duration      int64
		}
		if err := db.Raw(`SELECT s.session_id, s.visitor_id, s.channel, s.referrer_host,
			s.utm_campaign, s.search_keyword, s.entry_path, s.pageviews, s.events,
			`+anDurationExpr+` AS duration
			FROM analytics_sessions s WHERE `+where+`
			ORDER BY s.started_at DESC LIMIT 3000`, args...).Scan(&rawSessions).Error; err != nil {
			return nil, err
		}

		inputs := make([]kwSessionInput, 0, len(rawSessions))
		for _, r := range rawSessions {
			inputs = append(inputs, kwSessionInput{
				SessionID:     r.SessionID,
				Channel:       r.Channel,
				ReferrerHost:  r.ReferrerHost,
				UTMCampaign:   r.UTMCampaign,
				SearchKeyword: r.SearchKeyword,
				EntryPath:     r.EntryPath,
			})
		}
		resolved := resolveSessionKeywords(db, inputs)

		type aggEntry struct {
			keyword    string
			detail     string
			basis      string
			confidence string
			entryPath  string
			visitors   map[string]struct{}
			visits     int64
			pageviews  int64
			durSum     int64
			events     int64
			chCounts   map[string]int64
			refCounts  map[string]int64
		}
		aggMap := map[string]*aggEntry{}

		var exactVisits, searchInferredVisits, aiVisits, directProductVisits int64
		for _, r := range rawSessions {
			ik, ok := resolved[r.SessionID]
			if !ok || strings.TrimSpace(ik.Keyword) == "" {
				continue
			}
			switch ik.Basis {
			case "exact", "site_search":
				exactVisits++
			case "direct_product":
				directProductVisits++
			default:
				searchInferredVisits++
			}
			if r.Channel == "AI Assistants" {
				aiVisits++
			}

			// Group direct_product separately from search-attributed keywords so organic search
			// rankings are never conflated with stripped-referrer direct hits.
			groupBucket := "search"
			if ik.Basis == "direct_product" {
				groupBucket = "direct"
			}
			normKey := groupBucket + "|" + strings.ToLower(strings.TrimSpace(ik.Keyword))
			a, exists := aggMap[normKey]
			if !exists {
				a = &aggEntry{
					keyword:    ik.Keyword,
					detail:     ik.Detail,
					basis:      ik.Basis,
					confidence: ik.Confidence,
					entryPath:  r.EntryPath,
					visitors:   map[string]struct{}{},
					chCounts:   map[string]int64{},
					refCounts:  map[string]int64{},
				}
				aggMap[normKey] = a
			}
			// Upgrade basis if an exact match appears for the same keyword
			if ik.Basis == "exact" && a.basis != "exact" {
				a.basis = "exact"
				a.confidence = "high"
			}
			if a.detail == "" && ik.Detail != "" {
				a.detail = ik.Detail
			}
			if r.VisitorID != "" {
				a.visitors[r.VisitorID] = struct{}{}
			}
			a.visits++
			a.pageviews += r.Pageviews
			a.durSum += r.Duration
			a.events += r.Events
			if r.Channel != "" {
				a.chCounts[r.Channel]++
			}
			if r.ReferrerHost != "" {
				a.refCounts[r.ReferrerHost]++
			}
		}

		pickTop := func(m map[string]int64) string {
			bestK := ""
			var bestV int64
			for k, v := range m {
				if v > bestV {
					bestV = v
					bestK = k
				}
			}
			return bestK
		}

		rows := make([]anInboundKeywordRow, 0, len(aggMap))
		for _, a := range aggMap {
			avgDur := 0.0
			if a.visits > 0 {
				avgDur = math.Round(float64(a.durSum) / float64(a.visits))
			}
			rows = append(rows, anInboundKeywordRow{
				Keyword:     a.keyword,
				Detail:      a.detail,
				Basis:       a.basis,
				Confidence:  a.confidence,
				TopChannel:  pickTop(a.chCounts),
				TopReferrer: pickTop(a.refCounts),
				EntryPath:   a.entryPath,
				Visitors:    int64(len(a.visitors)),
				Visits:      a.visits,
				Pageviews:   a.pageviews,
				AvgDuration: avgDur,
				Events:      a.events,
			})
		}

		sort.Slice(rows, func(i, j int) bool {
			if rows[i].Visitors != rows[j].Visitors {
				return rows[i].Visitors > rows[j].Visitors
			}
			if rows[i].Visits != rows[j].Visits {
				return rows[i].Visits > rows[j].Visits
			}
			return rows[i].Keyword < rows[j].Keyword
		})
		if len(rows) > 80 {
			rows = rows[:80]
		}

		return gin.H{
			"keywords": rows,
			"summary": gin.H{
				"total_sessions":         len(rawSessions),
				"exact_visits":           exactVisits,
				"search_inferred_visits": searchInferredVisits,
				"ai_visits":              aiVisits,
				"direct_product_visits":  directProductVisits,
			},
		}, nil
	})
}
