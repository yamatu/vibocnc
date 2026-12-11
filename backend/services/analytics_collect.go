package services

import (
	"context"
	"encoding/json"
	"fanuc-backend/config"
	"fanuc-backend/models"
	"log"
	"math"
	"net"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// ===========================================================================
// Browser-side analytics (v2)
//
// The storefront is served by Next.js, so the Go request middleware never sees
// page views — it only saw API calls. The tracker in the browser now posts
// pageviews / engagement / named events to /api/v1/public/analytics/collect,
// which lands here. Everything is enriched off the request path and written
// by a single batched writer, so the visitor log is near real-time (~2s).
// ===========================================================================

// CollectPayload is the JSON body sent by the storefront tracker.
type CollectPayload struct {
	Version            int            `json:"v"`
	VisitorID          string         `json:"vid"`
	SessionID          string         `json:"sid"`
	NewVisit           bool           `json:"nv"`
	Screen             int            `json:"sw"`
	ScreenHeight       int            `json:"sh"`
	AvailWidth         int            `json:"aw"`
	AvailHeight        int            `json:"ah"`
	InnerWidth         int            `json:"iw"`
	InnerHeight        int            `json:"ih"`
	OuterWidth         int            `json:"ow"` // -1 or omitted for legacy clients; 0 = headless Chromium
	OuterHeight        int            `json:"oh"`
	TimeZone           string         `json:"tz"`
	WebGL              string         `json:"gl"`
	HeadlessFlag       bool           `json:"hb"`
	HasInput           bool           `json:"hi"`
	ImagesLoaded       int            `json:"io"`
	ImagesTotal        int            `json:"it"`
	ProgrammaticScroll bool           `json:"ps"`
	Touch              int            `json:"tp"`
	Language           string         `json:"lang"`
	Webdriver          bool           `json:"wd"`
	Source             CollectSource  `json:"src"`
	Events             []CollectEvent `json:"ev"`
}

// CollectSource describes how the session started (sent with every hit so a
// lost first beacon does not turn a Google visit into "Direct").
type CollectSource struct {
	Referrer     string `json:"r"`
	LandingQuery string `json:"q"`
}

// CollectEvent is one hit inside a payload.
type CollectEvent struct {
	Type      string                 `json:"t"` // pageview | event | engagement
	UID       string                 `json:"id"`
	Name      string                 `json:"n"`
	URL       string                 `json:"u"`
	Title     string                 `json:"ti"`
	EngagedMs int                    `json:"e"`
	Scroll    int                    `json:"sc"`
	Props     map[string]interface{} `json:"p"`
	Value     float64                `json:"v"`
}

// CollectMeta is what the HTTP handler knows about the request itself.
type CollectMeta struct {
	IP              string
	UserAgent       string
	CFCountry       string
	Host            string
	CustomerID      *uint
	ShieldIsBot     bool
	ShieldBotReason   string
	ShieldCookieValid bool
}

const (
	maxCollectEvents     = 20
	analyticsQueueSize   = 16384
	analyticsBatchSize   = 150
	analyticsFlushPeriod = 2 * time.Second
)

var (
	collectIDRe   = regexp.MustCompile(`^[A-Za-z0-9_-]{8,40}$`)
	eventNameRe   = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)
	productPathRe = regexp.MustCompile(`(?i)^(?:/[a-z]{2}(?:-[a-z]{2,4})?)?/products/([^/]+)$`)
	propKeyRe     = regexp.MustCompile(`^[a-z][a-z0-9_]{0,29}$`)
)

var isoCountryNames = map[string]string{
	"US": "United States", "GB": "United Kingdom", "CA": "Canada", "AU": "Australia",
	"DE": "Germany", "FR": "France", "IT": "Italy", "ES": "Spain", "NL": "Netherlands",
	"BE": "Belgium", "CH": "Switzerland", "AT": "Austria", "SE": "Sweden", "NO": "Norway",
	"DK": "Denmark", "FI": "Finland", "IE": "Ireland", "PT": "Portugal", "PL": "Poland",
	"CZ": "Czechia", "HU": "Hungary", "RO": "Romania", "GR": "Greece", "UA": "Ukraine",
	"RU": "Russia", "TR": "Turkey", "IL": "Israel", "AE": "United Arab Emirates", "SA": "Saudi Arabia",
	"CN": "China", "HK": "Hong Kong", "TW": "Taiwan", "JP": "Japan", "KR": "South Korea",
	"SG": "Singapore", "MY": "Malaysia", "TH": "Thailand", "VN": "Vietnam", "ID": "Indonesia",
	"PH": "Philippines", "IN": "India", "PK": "Pakistan", "NZ": "New Zealand", "BR": "Brazil",
	"MX": "Mexico", "AR": "Argentina", "CL": "Chile", "CO": "Colombia", "PE": "Peru",
	"ZA": "South Africa", "EG": "Egypt", "NG": "Nigeria", "KE": "Kenya", "SK": "Slovakia",
	"SI": "Slovenia", "HR": "Croatia", "BG": "Bulgaria", "LT": "Lithuania", "LV": "Latvia",
	"EE": "Estonia", "LU": "Luxembourg", "IS": "Iceland", "MT": "Malta", "CY": "Cyprus",
}

func countryNameFallback(code string) string {
	if name, ok := isoCountryNames[strings.ToUpper(strings.TrimSpace(code))]; ok {
		return name
	}
	return ""
}

// ---------------------------------------------------------------------------
// Settings cache (tracking flag, admin exclusion, excluded IPs)
// ---------------------------------------------------------------------------

// CollectSettings is the cached subset of AnalyticsSetting used per hit.
type CollectSettings struct {
	Tracking     bool
	ExcludeAdmin bool
	ips          map[string]struct{}
	nets         []*net.IPNet
}

// IsExcludedIP reports whether visits from ip must not be recorded.
func (s CollectSettings) IsExcludedIP(ip string) bool {
	if _, ok := s.ips[ip]; ok {
		return true
	}
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return false
	}
	for _, n := range s.nets {
		if n.Contains(parsed) {
			return true
		}
	}
	return false
}

var (
	collectSettingsMu   sync.RWMutex
	collectSettingsVal  CollectSettings
	collectSettingsAt   time.Time
	collectSettingsInit bool
)

func invalidateCollectSettings() {
	collectSettingsMu.Lock()
	collectSettingsInit = false
	collectSettingsMu.Unlock()
}

// ParseExcludedIPs splits the admin-entered list into exact IPs and CIDRs.
// Invalid entries are returned separately so the settings API can reject them.
func ParseExcludedIPs(raw string) (map[string]struct{}, []*net.IPNet, []string) {
	ips := map[string]struct{}{}
	var nets []*net.IPNet
	var invalid []string
	fields := strings.FieldsFunc(raw, func(r rune) bool {
		return r == ',' || r == '\n' || r == '\r' || r == ' ' || r == '\t' || r == ';'
	})
	for _, f := range fields {
		f = strings.TrimSpace(f)
		if f == "" {
			continue
		}
		if strings.Contains(f, "/") {
			if _, n, err := net.ParseCIDR(f); err == nil {
				nets = append(nets, n)
				continue
			}
			invalid = append(invalid, f)
			continue
		}
		if ip := net.ParseIP(f); ip != nil {
			ips[ip.String()] = struct{}{}
			continue
		}
		invalid = append(invalid, f)
	}
	return ips, nets, invalid
}

// GetCollectSettings returns settings cached for trackingCacheTTL.
func GetCollectSettings(db *gorm.DB) CollectSettings {
	collectSettingsMu.RLock()
	if collectSettingsInit && time.Since(collectSettingsAt) < trackingCacheTTL {
		v := collectSettingsVal
		collectSettingsMu.RUnlock()
		return v
	}
	collectSettingsMu.RUnlock()

	if db == nil {
		return CollectSettings{}
	}
	s, err := GetOrCreateAnalyticsSetting(db)
	if err != nil {
		// Fail closed, like IsTrackingEnabled.
		return CollectSettings{}
	}
	ips, nets, _ := ParseExcludedIPs(s.ExcludedIPs)
	v := CollectSettings{Tracking: s.TrackingEnabled, ExcludeAdmin: s.ExcludeAdmin, ips: ips, nets: nets}

	collectSettingsMu.Lock()
	collectSettingsVal = v
	collectSettingsAt = time.Now()
	collectSettingsInit = true
	collectSettingsMu.Unlock()
	return v
}

// IsPublicIP reports whether ip is a routable public address.
func IsPublicIP(ip string) bool {
	parsed := net.ParseIP(strings.TrimSpace(ip))
	if parsed == nil {
		return false
	}
	return !(parsed.IsPrivate() || parsed.IsLoopback() || parsed.IsLinkLocalUnicast() ||
		parsed.IsLinkLocalMulticast() || parsed.IsUnspecified() || parsed.IsMulticast())
}

// ---------------------------------------------------------------------------
// User agent → device / browser / OS
// ---------------------------------------------------------------------------

// UAInfo is the coarse device breakdown shown on the dashboard.
type UAInfo struct {
	Device  string
	Browser string
	OS      string
}

// ParseUserAgent classifies a user agent. touch/screenWidth come from the
// browser and fix iPadOS, which reports itself as desktop macOS.
func ParseUserAgent(ua string, screenWidth int, touch bool) UAInfo {
	l := strings.ToLower(ua)
	info := UAInfo{Device: "desktop", Browser: "Other", OS: "Other"}

	switch {
	case strings.Contains(l, "windows nt") || strings.Contains(l, "windows phone"):
		info.OS = "Windows"
	case strings.Contains(l, "iphone") || strings.Contains(l, "ipad") || strings.Contains(l, "ipod"):
		info.OS = "iOS"
	case strings.Contains(l, "android"):
		info.OS = "Android"
	case strings.Contains(l, "cros "):
		info.OS = "ChromeOS"
	case strings.Contains(l, "mac os x") || strings.Contains(l, "macintosh"):
		info.OS = "macOS"
	case strings.Contains(l, "linux"):
		info.OS = "Linux"
	}

	switch {
	case strings.Contains(l, "edg/") || strings.Contains(l, "edga/") || strings.Contains(l, "edgios/"):
		info.Browser = "Edge"
	case strings.Contains(l, "opr/") || strings.Contains(l, "opera"):
		info.Browser = "Opera"
	case strings.Contains(l, "samsungbrowser"):
		info.Browser = "Samsung Internet"
	case strings.Contains(l, "yabrowser"):
		info.Browser = "Yandex"
	case strings.Contains(l, "ucbrowser"):
		info.Browser = "UC Browser"
	case strings.Contains(l, "fban") || strings.Contains(l, "fbav"):
		info.Browser = "Facebook App"
	case strings.Contains(l, "instagram"):
		info.Browser = "Instagram App"
	case strings.Contains(l, "micromessenger"):
		info.Browser = "WeChat"
	case strings.Contains(l, "firefox/") || strings.Contains(l, "fxios/"):
		info.Browser = "Firefox"
	case strings.Contains(l, "crios/") || strings.Contains(l, "chrome/"):
		info.Browser = "Chrome"
	case strings.Contains(l, "safari/"):
		info.Browser = "Safari"
	}

	switch {
	case strings.Contains(l, "ipad") || strings.Contains(l, "tablet") ||
		(strings.Contains(l, "android") && !strings.Contains(l, "mobile")):
		info.Device = "tablet"
	case strings.Contains(l, "mobi") || strings.Contains(l, "iphone") || strings.Contains(l, "ipod"):
		info.Device = "mobile"
	}

	// iPadOS 13+ sends a desktop Safari UA; only touch support gives it away.
	if info.Device == "desktop" && info.OS == "macOS" && touch {
		info.Device = "tablet"
		info.OS = "iOS"
	}
	// "Request desktop site" on phones still has a phone-sized viewport.
	if info.Device == "desktop" && touch && screenWidth > 0 && screenWidth < 600 {
		info.Device = "mobile"
	}
	return info
}

// ---------------------------------------------------------------------------
// Traffic channel classification (GA4-style default channel groups)
// ---------------------------------------------------------------------------

const (
	ChannelDirect        = "Direct"
	ChannelOrganicSearch = "Organic Search"
	ChannelPaid          = "Paid"
	ChannelSocial        = "Organic Social"
	ChannelAI            = "AI Assistants"
	ChannelEmail         = "Email"
	ChannelReferral      = "Referral"
	ChannelCampaign      = "Campaign"
)

var (
	aiHosts     = []string{"chatgpt.com", "chat.openai.com", "openai.com", "perplexity.ai", "gemini.google.com", "bard.google.com", "copilot.microsoft.com", "claude.ai", "poe.com", "you.com", "phind.com", "deepseek.com", "kimi.com", "kimi.moonshot.cn", "doubao.com", "meta.ai", "grok.com"}
	socialHosts = []string{"facebook.com", "fb.com", "fb.me", "messenger.com", "instagram.com", "t.co", "twitter.com", "x.com", "youtube.com", "youtu.be", "reddit.com", "linkedin.com", "lnkd.in", "tiktok.com", "whatsapp.com", "wa.me", "telegram.org", "t.me", "vk.com", "weibo.com", "quora.com", "discord.com", "threads.net", "snapchat.com", "tumblr.com", "pinterest.com", "pin.it", "bilibili.com", "xiaohongshu.com", "zhihu.com", "douyin.com"}
	emailHosts  = []string{"mail.google.com", "outlook.live.com", "outlook.office.com", "outlook.office365.com", "mail.yahoo.com", "mail.qq.com", "exmail.qq.com", "mail.163.com", "mail.126.com", "mail.aol.com", "mail.proton.me", "icloud.com"}
	// Search engines matched by a whole host label (google.co.uk, yandex.ru…).
	searchLabels = []string{"google", "bing", "yahoo", "duckduckgo", "baidu", "yandex", "ecosia", "naver", "sogou", "seznam", "qwant", "startpage", "so", "sm", "haosou", "aol", "ask", "dogpile", "petalsearch"}
	// Hosts that bounce the visitor back (payment / sign-in); never a source.
	ignoredReferrerHosts = []string{"paypal.com", "paypalobjects.com", "stripe.com", "accounts.google.com", "appleid.apple.com", "login.microsoftonline.com"}

	paidMediums   = map[string]bool{"cpc": true, "ppc": true, "paid": true, "paidsearch": true, "paid_search": true, "paid-search": true, "sem": true, "cpm": true, "cpv": true, "display": true, "banner": true, "paid_social": true, "paidsocial": true, "paid-social": true, "ads": true, "ad": true, "retargeting": true, "shopping": true}
	socialSources = map[string]bool{"facebook": true, "fb": true, "instagram": true, "ig": true, "twitter": true, "x": true, "youtube": true, "reddit": true, "pinterest": true, "linkedin": true, "tiktok": true, "whatsapp": true, "telegram": true, "discord": true, "threads": true, "vk": true}
	aiSources     = map[string]bool{"chatgpt": true, "chatgpt.com": true, "openai": true, "perplexity": true, "perplexity.ai": true, "gemini": true, "copilot": true, "claude": true, "claude.ai": true, "deepseek": true}
)

func hostIs(host string, domains []string) bool {
	for _, d := range domains {
		if host == d || strings.HasSuffix(host, "."+d) {
			return true
		}
	}
	return false
}

func hostHasLabel(host string, labels []string) bool {
	parts := strings.Split(host, ".")
	// Ignore the TLD so "something.so" is not a search engine.
	if len(parts) > 1 {
		parts = parts[:len(parts)-1]
	}
	for _, p := range parts {
		for _, l := range labels {
			if p == l {
				return true
			}
		}
	}
	return false
}

// ClassifyChannel maps a referrer host + UTM tags + click ids to a channel.
func ClassifyChannel(refHost, utmSource, utmMedium string, paidClick, socialClick bool) string {
	m := strings.ToLower(strings.TrimSpace(utmMedium))
	s := strings.ToLower(strings.TrimSpace(utmSource))

	switch {
	case paidClick || paidMediums[m]:
		return ChannelPaid
	case m == "email" || m == "e-mail" || m == "newsletter" || strings.Contains(s, "newsletter") ||
		strings.Contains(s, "email") || hostIs(refHost, emailHosts) || strings.HasPrefix(refHost, "mail.") ||
		strings.HasPrefix(refHost, "webmail."):
		return ChannelEmail
	case hostIs(refHost, aiHosts) || aiSources[s]:
		return ChannelAI
	case m == "social" || m == "social-network" || m == "social_network" || m == "sm" || socialClick ||
		socialSources[s] || hostIs(refHost, socialHosts) || hostHasLabel(refHost, []string{"pinterest"}):
		return ChannelSocial
	case m == "organic" || (refHost != "" && hostHasLabel(refHost, searchLabels)):
		return ChannelOrganicSearch
	case refHost != "":
		return ChannelReferral
	case s != "" || m != "":
		return ChannelCampaign
	default:
		return ChannelDirect
	}
}

func normalizeHost(h string) string {
	h = strings.ToLower(strings.TrimSpace(h))
	if i := strings.LastIndex(h, ":"); i >= 0 && !strings.Contains(h[i:], "]") {
		h = h[:i]
	}
	return strings.TrimPrefix(h, "www.")
}

func truncateUTF8(s string, max int) string {
	s = strings.TrimSpace(s)
	if len(s) <= max {
		return s
	}
	s = s[:max]
	for !utf8.ValidString(s) && len(s) > 0 {
		s = s[:len(s)-1]
	}
	return s
}

// parseSitePath accepts an absolute URL on this site (or a relative path) and
// returns the clean path and query. Hits for other hosts (copied pages,
// proxies, translators) are rejected.
func parseSitePath(raw, siteHost string) (string, url.Values, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > 4096 {
		return "", nil, false
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", nil, false
	}
	if u.Host != "" && normalizeHost(u.Host) != normalizeHost(siteHost) {
		return "", nil, false
	}
	p := u.Path
	if p == "" {
		p = "/"
	}
	if len(p) > 1 {
		p = strings.TrimRight(p, "/")
		if p == "" {
			p = "/"
		}
	}
	if !strings.HasPrefix(p, "/") {
		return "", nil, false
	}
	return truncateUTF8(p, 500), u.Query(), true
}

// sessionSource derives referrer/UTM/channel for the session.
func sessionSource(src CollectSource, siteHost string) (refHost, refURL, utmSource, utmMedium, utmCampaign, channel string) {
	if r := strings.TrimSpace(src.Referrer); r != "" && len(r) < 4096 {
		if u, err := url.Parse(r); err == nil && u.Host != "" && (u.Scheme == "http" || u.Scheme == "https" || u.Scheme == "android-app") {
			h := normalizeHost(u.Host)
			if h != normalizeHost(siteHost) && !hostIs(h, ignoredReferrerHosts) {
				refHost = truncateUTF8(h, 255)
				// Keep scheme+host+path only: referrer queries can carry personal data.
				refURL = truncateUTF8(u.Scheme+"://"+u.Host+u.EscapedPath(), 1000)
			}
		}
	}
	q, _ := url.ParseQuery(strings.TrimPrefix(strings.TrimSpace(src.LandingQuery), "?"))
	utmSource = truncateUTF8(q.Get("utm_source"), 150)
	utmMedium = truncateUTF8(q.Get("utm_medium"), 150)
	utmCampaign = truncateUTF8(q.Get("utm_campaign"), 150)
	paidClick := q.Get("gclid") != "" || q.Get("gbraid") != "" || q.Get("wbraid") != "" || q.Get("msclkid") != "" || q.Get("dclid") != ""
	socialClick := q.Get("fbclid") != "" || q.Get("ttclid") != "" || q.Get("twclid") != ""
	if utmSource == "" && refHost == "" && paidClick {
		if q.Get("msclkid") != "" {
			utmSource = "bing"
		} else {
			utmSource = "google"
		}
	}
	channel = ClassifyChannel(refHost, utmSource, utmMedium, paidClick, socialClick)
	return
}

// extractSessionSearchKeyword captures explicit search query keywords from
// search-engine referrer parameters (q/p/wd/word/text/query/keyword/kw),
// campaign utm_term, or landing search query params before query strings are stripped.
func extractSessionSearchKeyword(src CollectSource, siteHost string) string {
	cleanKW := func(raw string) string {
		s := strings.TrimSpace(raw)
		if s == "" {
			return ""
		}
		if decoded, err := url.QueryUnescape(s); err == nil && strings.TrimSpace(decoded) != "" {
			s = strings.TrimSpace(decoded)
		}
		s = strings.Join(strings.Fields(s), " ")
		if len(s) < 2 || len(s) > 200 {
			return ""
		}
		low := strings.ToLower(s)
		if strings.HasPrefix(low, "http://") || strings.HasPrefix(low, "https://") {
			return ""
		}
		return truncateUTF8(s, 200)
	}
	if r := strings.TrimSpace(src.Referrer); r != "" && len(r) < 4096 {
		if u, err := url.Parse(r); err == nil && u.Host != "" && normalizeHost(u.Host) != normalizeHost(siteHost) {
			rq := u.Query()
			for _, key := range []string{"q", "wd", "word", "p", "text", "query", "keyword", "kw", "k", "search"} {
				if kw := cleanKW(rq.Get(key)); kw != "" {
					return kw
				}
			}
		}
	}
	if lqStr := strings.TrimPrefix(strings.TrimSpace(src.LandingQuery), "?"); lqStr != "" {
		if lq, err := url.ParseQuery(lqStr); err == nil {
			for _, key := range []string{"utm_term", "q", "search", "keyword", "kw", "s"} {
				if kw := cleanKW(lq.Get(key)); kw != "" {
					return kw
				}
			}
		}
	}
	return ""
}

func sanitizeProps(in map[string]interface{}) string {
	if len(in) == 0 {
		return ""
	}
	out := map[string]interface{}{}
	for k, v := range in {
		if len(out) >= 10 || !propKeyRe.MatchString(k) {
			continue
		}
		switch t := v.(type) {
		case string:
			out[k] = truncateUTF8(t, 200)
		case float64:
			if !math.IsNaN(t) && !math.IsInf(t, 0) {
				out[k] = t
			}
		case bool:
			out[k] = t
		}
	}
	if len(out) == 0 {
		return ""
	}
	b, err := json.Marshal(out)
	if err != nil {
		return ""
	}
	return string(b)
}

// ---------------------------------------------------------------------------
// Payload processing
// ---------------------------------------------------------------------------

// AnalyticsItem is one unit of work for the batch writer.
type AnalyticsItem struct {
	Kind    string // pageview | event | engagement
	Event   models.AnalyticsEvent
	Session models.AnalyticsSession
}

// ProcessCollect validates and enriches a tracker payload and queues it. It
// is called off the request path (the handler already answered 204).
func ProcessCollect(p CollectPayload, meta CollectMeta) {
	if !collectIDRe.MatchString(p.VisitorID) || !collectIDRe.MatchString(p.SessionID) || len(p.Events) == 0 {
		return
	}
	if len(p.Events) > maxCollectEvents {
		p.Events = p.Events[:maxCollectEvents]
	}

	isBot, _ := DetectBot(meta.UserAgent)
	isBot = isBot || meta.ShieldIsBot || p.Webdriver || p.HeadlessFlag
	screen := p.Screen
	if screen < 0 || screen > 20000 {
		screen = 0
	}
	ua := ParseUserAgent(meta.UserAgent, screen, p.Touch > 1)
	if !isBot && !IsIPWhitelisted(meta.IP) && isSyntheticHeadlessFingerprint(ua, p, screen, meta.ShieldCookieValid) {
		isBot = true
		RecordShieldStat("analytics_bots_excluded", "", nil)
		// Retroactively flip this session if it was first created on initial pageview before engagement signals arrived.
		MarkIPFlaggedAsBot(context.Background(), meta.IP, "analytics_behavioral_bot")
		MarkRecentAnalyticsBotByIP(meta.IP)
	}
	if !isBot && !meta.ShieldCookieValid && strings.TrimSpace(p.Source.Referrer) == "" && !IsIPWhitelisted(meta.IP) {
		if TrackDirectUnverifiedSubnet(context.Background(), meta.IP, p.VisitorID) {
			isBot = true
			RecordShieldStat("analytics_bots_excluded", "", nil)
		}
	}
	now := time.Now().UTC()

	var sessionTemplate *models.AnalyticsSession
	buildSession := func(path string, ts time.Time) models.AnalyticsSession {
		if sessionTemplate == nil {
			refHost, refURL, us, um, uc, channel := sessionSource(p.Source, meta.Host)
			searchKW := extractSessionSearchKeyword(p.Source, meta.Host)
			geo, geoCached := LookupGeoIPCached(meta.IP)
			if geo == nil {
				geo = &GeoIPResult{}
			}
			code := strings.ToUpper(strings.TrimSpace(meta.CFCountry))
			if len(code) != 2 || code == "XX" || code == "T1" {
				code = strings.ToUpper(geo.CountryCode)
			}
			country, region, city := "", "", ""
			if strings.EqualFold(geo.CountryCode, code) {
				country, region, city = geo.Country, geo.RegionName, geo.City
			}
			if country == "" && code != "" {
				country = countryNameFallback(code)
			}
			if !geoCached && !isBot {
				EnrichSessionGeoIPAsync(meta.IP)
			}
			sessionTemplate = &models.AnalyticsSession{
				SessionID:    p.SessionID,
				VisitorID:    p.VisitorID,
				IsNewVisitor: p.NewVisit,
				CustomerID:   meta.CustomerID,
				IPAddress:    truncateUTF8(meta.IP, 45),
				CountryCode:  truncateUTF8(code, 2),
				Country:      truncateUTF8(country, 100),
				Region:       truncateUTF8(region, 100),
				City:         truncateUTF8(city, 100),
				Channel:      channel,
				ReferrerHost: refHost,
				Referrer:     refURL,
				UTMSource:     us,
				UTMMedium:     um,
				UTMCampaign:   uc,
				SearchKeyword: searchKW,
				Device:        ua.Device,
				Browser:      ua.Browser,
				OS:           ua.OS,
				ScreenWidth:  screen,
				Language:     truncateUTF8(p.Language, 20),
				IsBot:        isBot,
			}
		}
		s := *sessionTemplate
		s.EntryPath, s.ExitPath = path, path
		s.StartedAt, s.LastSeenAt = ts, ts
		return s
	}

	for i, ev := range p.Events {
		// Keep the in-payload order stable (engagement of the previous page,
		// then the new pageview) even though they arrive together.
		ts := now.Add(time.Duration(i) * time.Millisecond)
		if !collectIDRe.MatchString(ev.UID) {
			continue
		}
		switch ev.Type {
		case "pageview":
			path, _, ok := parseSitePath(ev.URL, meta.Host)
			if !ok || strings.HasPrefix(path, "/admin") {
				continue
			}
			slug := ""
			if m := productPathRe.FindStringSubmatch(path); m != nil {
				slug = truncateUTF8(strings.ToLower(m[1]), 255)
			}
			EnqueueAnalyticsItem(AnalyticsItem{
				Kind: "pageview",
				Event: models.AnalyticsEvent{
					EventUID: ev.UID, SessionID: p.SessionID, VisitorID: p.VisitorID,
					Type: "pageview", Path: path, Title: truncateUTF8(ev.Title, 300),
					ProductSlug: slug, IsBot: isBot, CreatedAt: ts,
				},
				Session: buildSession(path, ts),
			})
		case "event":
			if !eventNameRe.MatchString(ev.Name) {
				continue
			}
			path, _, ok := parseSitePath(ev.URL, meta.Host)
			if !ok {
				path = ""
			}
			slug := ""
			if s, ok := ev.Props["slug"].(string); ok {
				slug = truncateUTF8(strings.ToLower(s), 255)
			}
			value := ev.Value
			if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 10_000_000 {
				value = 0
			}
			EnqueueAnalyticsItem(AnalyticsItem{
				Kind: "event",
				Event: models.AnalyticsEvent{
					EventUID: ev.UID, SessionID: p.SessionID, VisitorID: p.VisitorID,
					Type: "event", Name: ev.Name, Path: path, ProductSlug: slug,
					Props: sanitizeProps(ev.Props), Value: math.Round(value*100) / 100,
					IsBot: isBot, CreatedAt: ts,
				},
			})
		case "engagement":
			engaged := ev.EngagedMs
			if engaged < 0 {
				engaged = 0
			}
			if engaged > 6*3600*1000 {
				engaged = 6 * 3600 * 1000
			}
			scroll := ev.Scroll
			if scroll < 0 {
				scroll = 0
			}
			if scroll > 100 {
				scroll = 100
			}
			EnqueueAnalyticsItem(AnalyticsItem{
				Kind: "engagement",
				Event: models.AnalyticsEvent{
					EventUID: ev.UID, SessionID: p.SessionID, EngagedMs: engaged, ScrollPct: scroll, CreatedAt: ts,
				},
			})
		}
	}
}

// ---------------------------------------------------------------------------
// Batched writer
// ---------------------------------------------------------------------------

var (
	analyticsQueue     = make(chan AnalyticsItem, analyticsQueueSize)
	analyticsStartOnce sync.Once
	analyticsDropMu    sync.Mutex
	analyticsDrops     int
)

// EnqueueAnalyticsItem never blocks; on overload the hit is dropped and counted.
func EnqueueAnalyticsItem(it AnalyticsItem) {
	select {
	case analyticsQueue <- it:
	default:
		analyticsDropMu.Lock()
		analyticsDrops++
		d := analyticsDrops
		analyticsDropMu.Unlock()
		if d%500 == 1 {
			log.Printf("analytics: event queue full, dropped %d hits so far", d)
		}
	}
}

const sessionUpsertSQL = `INSERT INTO analytics_sessions
 (session_id, visitor_id, is_new_visitor, customer_id, ip_address, country_code, country, region, city,
  channel, referrer_host, referrer, utm_source, utm_medium, utm_campaign, search_keyword, device, browser, os,
  screen_width, language, entry_path, exit_path, pageviews, events, is_bot, started_at, last_seen_at)
 VALUES (?,?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?,?, ?,?,?,?,1,0,?,?,?)
 ON DUPLICATE KEY UPDATE
  exit_path = IF(VALUES(last_seen_at) >= last_seen_at, VALUES(exit_path), exit_path),
  last_seen_at = GREATEST(last_seen_at, VALUES(last_seen_at)),
  pageviews = pageviews + 1,
  customer_id = COALESCE(customer_id, VALUES(customer_id)),
  country_code = IF(country_code = '', VALUES(country_code), country_code),
  country = IF(country = '', VALUES(country), country),
  region = IF(region = '', VALUES(region), region),
  city = IF(city = '', VALUES(city), city),
  search_keyword = IF(search_keyword = '', VALUES(search_keyword), search_keyword),
  is_bot = (is_bot OR VALUES(is_bot))`

func persistAnalyticsItem(db *gorm.DB, it AnalyticsItem) error {
	switch it.Kind {
	case "pageview":
		res := db.Clauses(clause.Insert{Modifier: "IGNORE"}).Create(&it.Event)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return nil // retried beacon: already counted
		}
		s := it.Session
		return db.Exec(sessionUpsertSQL,
			s.SessionID, s.VisitorID, s.IsNewVisitor, s.CustomerID, s.IPAddress, s.CountryCode, s.Country, s.Region, s.City,
			s.Channel, s.ReferrerHost, s.Referrer, s.UTMSource, s.UTMMedium, s.UTMCampaign, s.SearchKeyword, s.Device, s.Browser, s.OS,
			s.ScreenWidth, s.Language, s.EntryPath, s.ExitPath, s.IsBot, s.StartedAt, s.LastSeenAt,
		).Error
	case "event":
		res := db.Clauses(clause.Insert{Modifier: "IGNORE"}).Create(&it.Event)
		if res.Error != nil || res.RowsAffected == 0 {
			return res.Error
		}
		// Only touches an existing visit; an event never creates a ghost session.
		return db.Exec("UPDATE analytics_sessions SET events = events + 1, last_seen_at = GREATEST(last_seen_at, ?) WHERE session_id = ?",
			it.Event.CreatedAt, it.Event.SessionID).Error
	case "engagement":
		if err := db.Exec("UPDATE analytics_events SET engaged_ms = GREATEST(engaged_ms, ?), scroll_pct = GREATEST(scroll_pct, ?) WHERE event_uid = ? AND session_id = ? AND type = 'pageview'",
			it.Event.EngagedMs, it.Event.ScrollPct, it.Event.EventUID, it.Event.SessionID).Error; err != nil {
			return err
		}
		return db.Exec("UPDATE analytics_sessions SET last_seen_at = GREATEST(last_seen_at, ?) WHERE session_id = ?",
			it.Event.CreatedAt, it.Event.SessionID).Error
	}
	return nil
}

// StartAnalyticsEventWriter launches the single background flusher.
func StartAnalyticsEventWriter() {
	analyticsStartOnce.Do(func() {
		go func() {
			ticker := time.NewTicker(analyticsFlushPeriod)
			defer ticker.Stop()
			batch := make([]AnalyticsItem, 0, analyticsBatchSize)
			flush := func() {
				if len(batch) == 0 {
					return
				}
				db := config.GetDB()
				if db != nil {
					// Coalesce repeated engagement heartbeats for the same pageview in one batch
					// and commit the entire batch inside a single InnoDB transaction (1 fsync vs 2*N).
					engIdx := make(map[string]int, 16)
					compact := make([]AnalyticsItem, 0, len(batch))
					for _, it := range batch {
						if it.Kind == "engagement" {
							k := it.Event.SessionID + "|" + it.Event.EventUID
							if idx, ok := engIdx[k]; ok {
								if it.Event.EngagedMs > compact[idx].Event.EngagedMs {
									compact[idx].Event.EngagedMs = it.Event.EngagedMs
								}
								if it.Event.ScrollPct > compact[idx].Event.ScrollPct {
									compact[idx].Event.ScrollPct = it.Event.ScrollPct
								}
								if it.Event.CreatedAt.After(compact[idx].Event.CreatedAt) {
									compact[idx].Event.CreatedAt = it.Event.CreatedAt
								}
								continue
							}
							engIdx[k] = len(compact)
						}
						compact = append(compact, it)
					}
					failed := 0
					var lastErr error
					_ = db.Transaction(func(tx *gorm.DB) error {
						for _, it := range compact {
							if err := persistAnalyticsItem(tx, it); err != nil {
								failed++
								lastErr = err
							}
						}
						return nil
					})
					if failed > 0 {
						log.Printf("analytics: %d/%d hits failed to persist: %v", failed, len(compact), lastErr)
					}
				}
				batch = batch[:0]
			}
			for {
				select {
				case it := <-analyticsQueue:
					batch = append(batch, it)
					if len(batch) >= analyticsBatchSize {
						flush()
					}
				case <-ticker.C:
					flush()
				}
			}
		}()
	})
}

// DeleteAnalyticsBefore removes v2 events and sessions older than cutoff in
// small chunks so the tables are never locked for long.
func DeleteAnalyticsBefore(db *gorm.DB, cutoff time.Time) (int64, int64, error) {
	var events, sessions int64
	for {
		res := db.Exec("DELETE FROM analytics_events WHERE created_at < ? LIMIT 5000", cutoff)
		if res.Error != nil {
			return events, sessions, res.Error
		}
		events += res.RowsAffected
		if res.RowsAffected < 5000 {
			break
		}
	}
	for {
		res := db.Exec("DELETE FROM analytics_sessions WHERE last_seen_at < ? LIMIT 5000", cutoff)
		if res.Error != nil {
			return events, sessions, res.Error
		}
		sessions += res.RowsAffected
		if res.RowsAffected < 5000 {
			break
		}
	}
	return events, sessions, nil
}

// isSyntheticHeadlessFingerprint detects cloud headless farms, software-GPU
// Playwright/Puppeteer scrapers, randomized viewport bots, and direct
// deep-pagination residential-proxy scrapers even when navigator.webdriver is spoofed:
//   - Software GPU WebGL renderer (SwiftShader / llvmpipe / Mesa OffScreen)
//   - outerWidth == 0 on a reported desktop screen (classic headless Chromium)
//   - screen_width == 0 or 800 (headless default)
//   - Direct randomized non-standard desktop screen width in 1201..1399 (not 1280/1344/1360/1366)
//   - Direct brand-new landing onto deep pagination (?page >= 3 with empty referrer)
//   - Android UA paired with 430px viewport (iPhone Pro Max mobile-proxy spoof)
//   - Direct macOS Chrome + 1366px viewport + no touch (Alibaba SG farm preset)
//   - Unverified direct Linux desktop + 1920/1280px + en-US
func isSyntheticHeadlessFingerprint(ua UAInfo, p CollectPayload, screen int, hasShieldCookie bool) bool {
	if screen == 0 || screen == 800 {
		return true
	}
	if IsSoftwareHeadlessGPU(p.WebGL) {
		return true
	}
	// Legacy clients omit `ow` (Go zero-value 0), so only check OuterWidth == 0 when
	// updated tracker sends ScreenHeight > 0 alongside OuterWidth == 0 on desktop.
	if ua.Device == "desktop" && p.ScreenHeight > 0 && p.OuterWidth == 0 {
		return true
	}
	if ua.OS == "Android" && screen == 430 {
		return true
	}
	direct := strings.TrimSpace(p.Source.Referrer) == ""
	// Wave 1: Direct randomized non-standard desktop screen widths (1201..1399 excluding real widths)
	if direct && ua.Device == "desktop" && IsOddRandomizedDesktopWidth(screen) {
		return true
	}
	// Wave 2: Direct cold landing onto deep category/product pagination (?page >= 3)
	if direct {
		if pg := ParsePageQueryParam(p.Source.LandingQuery); pg >= 3 {
			return true
		}
		for _, ev := range p.Events {
			if ev.Type == "pageview" && strings.Contains(ev.URL, "page=") {
				if qIdx := strings.IndexByte(ev.URL, '?'); qIdx >= 0 {
					if pg := ParsePageQueryParam(ev.URL[qIdx+1:]); pg >= 3 && p.NewVisit {
						return true
					}
				}
			}
		}
	}
	if direct && ua.OS == "macOS" && ua.Browser == "Chrome" && screen == 1366 && p.Touch == 0 {
		return true
	}
	// Headless zero-chrome + zero-taskbar geometry on Direct desktop sessions
	noTaskbar := ua.Device == "desktop" && p.ScreenHeight > 0 && p.AvailHeight > 0 && p.AvailWidth > 0 && p.AvailHeight == p.ScreenHeight && p.AvailWidth == screen
	noBrowserChrome := ua.Device == "desktop" && p.OuterHeight > 0 && p.InnerHeight > 0 && p.OuterHeight == p.InnerHeight && p.OuterWidth == p.InnerWidth
	if direct && noTaskbar && noBrowserChrome && (!IsRealHardwareGPU(p.WebGL) || ua.OS == "Linux" || strings.EqualFold(strings.TrimSpace(p.TimeZone), "UTC")) {
		return true
	}
	// Post-load behavioral hygiene (only fires on engagement/scroll beacons, never initial t=0 pageview):
	// 1. Direct desktop scraper jumped straight to 98-100% scroll on a tall page with ZERO mouse/wheel/touch/key input
	if direct && ua.Device == "desktop" && p.ProgrammaticScroll && !p.HasInput {
		return true
	}
	// 2. Direct desktop scraper with images disabled (route.abort('image')) after staying >= 2.5s on a page with >= 2 images
	if direct && ua.Device == "desktop" && p.ImagesTotal >= 2 && p.ImagesLoaded == 0 {
		for _, ev := range p.Events {
			if ev.Type == "engagement" && ev.EngagedMs >= 2500 {
				return true
			}
		}
	}
	if direct && !hasShieldCookie && ua.OS == "Linux" && ua.Device == "desktop" && (screen == 1920 || screen == 1280) && strings.EqualFold(strings.TrimSpace(p.Language), "en-US") {
		return true
	}
	return false
}
