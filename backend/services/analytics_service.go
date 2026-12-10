package services

import (
	"encoding/json"
	"errors"
	"fanuc-backend/config"
	"fanuc-backend/models"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"

	"gorm.io/gorm"
)

// ---------------------------------------------------------------------------
// GeoIP lookup (ip-api.com with in-memory cache)
// ---------------------------------------------------------------------------

// GeoIPResult holds the subset of fields we need from ip-api.com.
type GeoIPResult struct {
	Country     string  `json:"country"`
	CountryCode string  `json:"countryCode"`
	RegionName  string  `json:"regionName"`
	City        string  `json:"city"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
}

type geoIPCacheEntry struct {
	result    *GeoIPResult
	expiresAt time.Time
}

var (
	geoCache   = make(map[string]*geoIPCacheEntry)
	geoCacheMu sync.RWMutex
	// Semaphore channel limits outbound ip-api requests (~40/min free tier).
	geoSem = make(chan struct{}, 2)
)

const geoCacheTTL = 24 * time.Hour

// LookupGeoIP returns geo information for an IP. Results are cached for 24h.
// On error it returns an empty result (caller can still create the log).
func LookupGeoIP(ip string) *GeoIPResult {
	// Skip private / loopback addresses
	// Only RFC1918/loopback/link-local are skipped; the old prefix check
	// treated every 172.* address (e.g. 172.58.x mobile carriers) as private.
	if !IsPublicIP(ip) {
		return &GeoIPResult{}
	}

	// Check cache
	geoCacheMu.RLock()
	if entry, ok := geoCache[ip]; ok && time.Now().Before(entry.expiresAt) {
		geoCacheMu.RUnlock()
		return entry.result
	}
	geoCacheMu.RUnlock()

	// Rate-limit outbound requests
	select {
	case geoSem <- struct{}{}:
	default:
		// Too many concurrent lookups; return empty
		return &GeoIPResult{}
	}
	defer func() { <-geoSem }()

	url := fmt.Sprintf("http://ip-api.com/json/%s?fields=status,country,countryCode,regionName,city,lat,lon", ip)
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		log.Printf("geoip lookup failed for %s: %v", ip, err)
		return &GeoIPResult{}
	}
	defer resp.Body.Close()

	var raw struct {
		Status      string  `json:"status"`
		Country     string  `json:"country"`
		CountryCode string  `json:"countryCode"`
		RegionName  string  `json:"regionName"`
		City        string  `json:"city"`
		Lat         float64 `json:"lat"`
		Lon         float64 `json:"lon"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&raw); err != nil {
		log.Printf("geoip decode failed for %s: %v", ip, err)
		return &GeoIPResult{}
	}
	if raw.Status != "success" {
		return &GeoIPResult{}
	}

	result := &GeoIPResult{
		Country:     raw.Country,
		CountryCode: raw.CountryCode,
		RegionName:  raw.RegionName,
		City:        raw.City,
		Lat:         raw.Lat,
		Lon:         raw.Lon,
	}

	// Store in cache
	geoCacheMu.Lock()
	geoCache[ip] = &geoIPCacheEntry{result: result, expiresAt: time.Now().Add(geoCacheTTL)}
	// Evict expired entries occasionally (keep cache bounded)
	if len(geoCache) > 10000 {
		now := time.Now()
		for k, v := range geoCache {
			if now.After(v.expiresAt) {
				delete(geoCache, k)
			}
		}
	}
	geoCacheMu.Unlock()

	return result
}

var (
	geoAsyncSem    = make(chan struct{}, 8)
	geoInFlightMu  sync.Mutex
	geoInFlightIPs = make(map[string]struct{})
	geoFastClient  = &http.Client{Timeout: 2500 * time.Millisecond}
)

// LookupGeoIPCached returns cached GeoIP immediately (0ms) without network I/O.
func LookupGeoIPCached(ip string) (*GeoIPResult, bool) {
	if !IsPublicIP(ip) {
		return &GeoIPResult{}, true
	}
	geoCacheMu.RLock()
	entry, ok := geoCache[ip]
	geoCacheMu.RUnlock()
	if ok && time.Now().Before(entry.expiresAt) {
		return entry.result, true
	}
	return nil, false
}

func fetchGeoIPMulti(ip string) *GeoIPResult {
	if resp, err := geoFastClient.Get(fmt.Sprintf("http://ip-api.com/json/%s?fields=status,country,countryCode,regionName,city,lat,lon", ip)); err == nil {
		defer resp.Body.Close()
		var raw struct {
			Status      string  `json:"status"`
			Country     string  `json:"country"`
			CountryCode string  `json:"countryCode"`
			RegionName  string  `json:"regionName"`
			City        string  `json:"city"`
			Lat         float64 `json:"lat"`
			Lon         float64 `json:"lon"`
		}
		if json.NewDecoder(resp.Body).Decode(&raw) == nil && raw.Status == "success" && raw.CountryCode != "" {
			return &GeoIPResult{
				Country:     raw.Country,
				CountryCode: strings.ToUpper(raw.CountryCode),
				RegionName:  raw.RegionName,
				City:        raw.City,
				Lat:         raw.Lat,
				Lon:         raw.Lon,
			}
		}
	}
	if resp, err := geoFastClient.Get(fmt.Sprintf("https://ipwho.is/%s", ip)); err == nil {
		defer resp.Body.Close()
		var raw struct {
			Success     bool    `json:"success"`
			Country     string  `json:"country"`
			CountryCode string  `json:"country_code"`
			Region      string  `json:"region"`
			City        string  `json:"city"`
			Latitude    float64 `json:"latitude"`
			Longitude   float64 `json:"longitude"`
		}
		if json.NewDecoder(resp.Body).Decode(&raw) == nil && raw.Success && raw.CountryCode != "" {
			return &GeoIPResult{
				Country:     raw.Country,
				CountryCode: strings.ToUpper(raw.CountryCode),
				RegionName:  raw.Region,
				City:        raw.City,
				Lat:         raw.Latitude,
				Lon:         raw.Longitude,
			}
		}
	}
	return nil
}

// EnrichSessionGeoIPAsync resolves an uncached IP off the hot path and backfills
// recent analytics_sessions rows so visits appear in <0.4s with zero GeoIP blocking.
func EnrichSessionGeoIPAsync(ip string) {
	if _, ok := LookupGeoIPCached(ip); ok {
		return
	}
	geoInFlightMu.Lock()
	if _, busy := geoInFlightIPs[ip]; busy {
		geoInFlightMu.Unlock()
		return
	}
	geoInFlightIPs[ip] = struct{}{}
	geoInFlightMu.Unlock()

	go func() {
		defer func() {
			geoInFlightMu.Lock()
			delete(geoInFlightIPs, ip)
			geoInFlightMu.Unlock()
		}()
		select {
		case geoAsyncSem <- struct{}{}:
		default:
			return
		}
		defer func() { <-geoAsyncSem }()

		res := fetchGeoIPMulti(ip)
		if res == nil {
			return
		}
		geoCacheMu.Lock()
		geoCache[ip] = &geoIPCacheEntry{result: res, expiresAt: time.Now().Add(geoCacheTTL)}
		if len(geoCache) > 10000 {
			now := time.Now()
			for k, v := range geoCache {
				if now.After(v.expiresAt) {
					delete(geoCache, k)
				}
			}
		}
		geoCacheMu.Unlock()

		if db := config.GetDB(); db != nil {
			since := time.Now().UTC().Add(-15 * time.Minute)
			_ = db.Exec(
				`UPDATE analytics_sessions
				 SET country_code = IF(country_code = '', ?, country_code),
				     country = IF(country = '', ?, country),
				     region = IF(region = '', ?, region),
				     city = IF(city = '', ?, city)
				 WHERE ip_address = ? AND last_seen_at >= ? AND (country_code = '' OR city = '')`,
				res.CountryCode, res.Country, res.RegionName, res.City, ip, since,
			).Error
		}
	}()
}

// ---------------------------------------------------------------------------
// Bot detection
// ---------------------------------------------------------------------------

var strongBotPatterns = []string{
	"googlebot", "googleother", "google-extended",
	"cloudflare-ai-search", "cloudflare-browser",
	"oai-searchbot", "gptbot", "chatgpt-user",
	"perplexitybot", "perplexity-user", "claudebot", "claude-searchbot", "claude-user", "anthropic-ai",
	"meta-externalagent", "amazonbot",
	"bytespider", "tiktokspider", "toutiaospider", "deepseekbot", "deepseek",
	"moonshotbot", "yisouspider", "zhipubot", "metasobot", "360spider", "haosouspider", "petalbot", "sogou", "bingbot", "yandexbot", "baiduspider", "duckduckbot",
	"slurp", "sogou", "exabot", "facebot", "facebookexternalhit",
	"ia_archiver", "alexabot", "mj12bot", "ahrefsbot", "semrushbot",
	"dotbot", "rogerbot", "seznambot", "twitterbot", "linkedinbot",
	"applebot", "petalbot", "bytespider", "ccbot", "gptbot",
	"oai-searchbot", "chatgpt-user", "claudebot", "claude-searchbot", "claude-user",
	"perplexitybot", "perplexity-user", "google-extended", "googleother", "amazonbot",
	"headlesschrome", "phantomjs", "selenium", "puppeteer", "playwright",
	"scrapy", "httpclient", "apachebench", "loadrunner", "jmeter",
	"uptimerobot", "pingdom", "site24x7", "statuscake", "datadog",
}

var automationClientPatterns = []string{
	"curl/", "wget/", "python-requests", "python-urllib",
	"go-http-client", "java/", "okhttp", "aiohttp", "libwww-perl",
	"node-fetch", "axios/", "postmanruntime", "insomnia/",
}

var browserLikePatterns = []string{
	"mozilla/5.0", "applewebkit/", "chrome/", "safari/", "firefox/", "edg/", "opr/",
}

var genericBotTokenRegex = regexp.MustCompile(`\b(bot|crawler|spider|crawl|scrape)\b`)

// DetectBot checks the User-Agent for known bot patterns.
// Returns (isBot, botName).
func DetectBot(ua string) (bool, string) {
	ua = strings.TrimSpace(ua)
	if ua == "" {
		return true, "empty-ua"
	}
	lower := strings.ToLower(ua)

	for _, pattern := range strongBotPatterns {
		if strings.Contains(lower, pattern) {
			return true, pattern
		}
	}

	if genericBotTokenRegex.FindString(lower) != "" {
		return true, "generic-bot-token"
	}

	hasAutomationClient := false
	for _, pattern := range automationClientPatterns {
		if strings.Contains(lower, pattern) {
			hasAutomationClient = true
			break
		}
	}

	hasBrowserSignature := false
	for _, pattern := range browserLikePatterns {
		if strings.Contains(lower, pattern) {
			hasBrowserSignature = true
			break
		}
	}

	if hasAutomationClient && !hasBrowserSignature {
		return true, "automation-client"
	}

	// Extremely short user-agents are usually machine-generated.
	if len(lower) < 12 {
		return true, "short-ua"
	}

	return false, ""
}

// ---------------------------------------------------------------------------
// Analytics settings helpers
// ---------------------------------------------------------------------------

// GetOrCreateAnalyticsSetting returns the single-row settings (ID=1), creating defaults if needed.
func GetOrCreateAnalyticsSetting(db *gorm.DB) (*models.AnalyticsSetting, error) {
	var s models.AnalyticsSetting
	err := db.First(&s, 1).Error
	if err == nil {
		return &s, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	s = models.AnalyticsSetting{
		ID:                 1,
		RetentionDays:      90,
		AutoCleanupEnabled: true,
		TrackingEnabled:    true,
	}
	if e := db.Create(&s).Error; e != nil {
		return nil, e
	}
	return &s, nil
}

// ---------------------------------------------------------------------------
// Scheduled cleanup
// ---------------------------------------------------------------------------

// StartAnalyticsCleanupScheduler runs a background goroutine that deletes old
// visitor_logs records based on the retention_days setting. Checks hourly, runs
// cleanup at most once per day.
func StartAnalyticsCleanupScheduler() {
	db := config.GetDB()
	if db == nil {
		return
	}

	go func() {
		t := time.NewTicker(1 * time.Hour)
		defer t.Stop()

		for range t.C {
			s, err := GetOrCreateAnalyticsSetting(db)
			if err != nil {
				log.Printf("analytics cleanup: settings load failed: %v", err)
				continue
			}
			if !s.AutoCleanupEnabled || s.RetentionDays <= 0 {
				continue
			}

			// Run at most once per day
			if s.LastCleanupAt != nil && time.Since(*s.LastCleanupAt) < 24*time.Hour {
				continue
			}

			cutoff := time.Now().AddDate(0, 0, -s.RetentionDays)
			result := db.Where("created_at < ?", cutoff).Delete(&models.VisitorLog{})
			if result.Error != nil {
				log.Printf("analytics cleanup: delete failed: %v", result.Error)
				continue
			}
			if ev, ss, err := DeleteAnalyticsBefore(db, cutoff.UTC()); err != nil {
				log.Printf("analytics cleanup: v2 delete failed: %v", err)
			} else if ev > 0 || ss > 0 {
				log.Printf("analytics cleanup: deleted %d events / %d sessions older than %s", ev, ss, cutoff.Format("2006-01-02"))
			}

			now := time.Now().UTC()
			_ = db.Model(&models.AnalyticsSetting{}).Where("id = ?", 1).Update("last_cleanup_at", &now).Error
			if result.RowsAffected > 0 {
				log.Printf("analytics cleanup: deleted %d records older than %s", result.RowsAffected, cutoff.Format("2006-01-02"))
			}
		}
	}()
}

// IsKnownCrawlerAllowed keeps recognized SEO and AI/GEO crawlers usable when defense is enabled.
func IsKnownCrawlerAllowed(ua, botName string) bool {
	value := strings.ToLower(strings.TrimSpace(ua + " " + botName))
	for _, token := range []string{
		"googlebot", "google-extended", "googleother",
		"bingbot", "yandexbot", "baiduspider", "duckduckbot", "sogou",
		"applebot", "petalbot",
		"gptbot", "oai-searchbot", "chatgpt-user",
		"claudebot", "claude-searchbot", "claude-user",
		"perplexitybot", "perplexity-user",
		"amazonbot", "ccbot",
		"bytespider", "tiktokspider", "doubao", "bytedance",
		"deepseek", "moonshot", "kimi", "yisouspider", "qwen", "tongyi", "quark",
		"hunyuan", "yuanbao", "zhipu", "chatglm", "metaso", "360spider", "haosouspider",
		"sparkbot", "minimax", "stepfun", "cloudflare-ai-search",
	} {
		if strings.Contains(value, token) {
			return true
		}
	}
	return false
}
