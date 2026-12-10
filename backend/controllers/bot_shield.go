package controllers

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"fanuc-backend/middleware"
	"fanuc-backend/models"
	"fanuc-backend/services"

	"github.com/gin-gonic/gin"
)

type BotShieldController struct{}

func NewBotShieldController() *BotShieldController {
	return &BotShieldController{}
}

// GetChallenge issues a signed SHA-256 PoW challenge bound to client (/24 subnet + UA).
// GET /api/v1/public/shield/challenge
func (bc *BotShieldController) GetChallenge(c *gin.Context) {
	cfg := services.GetBotShieldConfig()
	ip := middleware.GetClientIP(c)
	ua := c.GetHeader("User-Agent")
	if cfg.Enabled && services.IsPublicIP(ip) && !services.IsIPWhitelisted(ip) {
		if hardBlock, reason := services.IsHardBlockScraperUA(ua); hardBlock {
			c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: reason})
			return
		}
		if burstBanned, reason := services.IsSubnetBurstBanned(c.Request.Context(), ip); burstBanned {
			c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: reason})
			return
		}
		// Reject direct non-browser script calls to /shield/challenge
		secSite := strings.ToLower(strings.TrimSpace(c.GetHeader("Sec-Fetch-Site")))
		if (secSite != "" && secSite != "same-origin") || strings.TrimSpace(c.GetHeader("Accept-Language")) == "" {
			c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: "invalid_challenge_origin"})
			return
		}
	}
	diff := cfg.PowDifficulty
	if services.IsConfirmedHeadlessFarmIP(ip) {
		diff = 5
	}
	ch := services.IssuePowChallenge(ip, ua, diff)
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate")
	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Challenge issued",
		Data:    ch,
	})
}

// static 1x1 transparent PNG (67 bytes) for same-origin image-load integrity probe.
var shieldBadgePNG = []byte{
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82,
}

// ServeBadge serves a tiny 1x1 PNG during PoW verification and records the fetch in Redis.
// Headless/Playwright farms using route.abort('image') or imagesEnabled=false fail this probe.
// GET /api/v1/public/shield/badge?n=<nonce>
func (bc *BotShieldController) ServeBadge(c *gin.Context) {
	nonce := strings.TrimSpace(c.Query("n"))
	secSite := strings.ToLower(strings.TrimSpace(c.GetHeader("Sec-Fetch-Site")))
	secDest := strings.ToLower(strings.TrimSpace(c.GetHeader("Sec-Fetch-Dest")))
	ref := strings.ToLower(strings.TrimSpace(c.GetHeader("Referer")))
	host := strings.ToLower(strings.TrimSpace(c.Request.Host))
	sameHost := host != "" && (strings.HasPrefix(ref, "https://"+host+"/") || strings.HasPrefix(ref, "http://"+host+"/"))
	if nonce != "" && (secSite == "same-origin" || (secSite == "" && sameHost)) && (secDest == "" || secDest == "image") {
		services.RecordPowBadgeHit(c.Request.Context(), nonce)
	}
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate")
	c.Header("X-Robots-Tag", "noindex, nofollow")
	c.Data(http.StatusOK, "image/png", shieldBadgePNG)
}

type verifyPowRequest struct {
	Nonce          string  `json:"nonce" binding:"required"`
	Timestamp      int64   `json:"ts" binding:"required"`
	Difficulty     int     `json:"difficulty" binding:"required"`
	Signature      string  `json:"sig" binding:"required"`
	Counter        string  `json:"counter" binding:"required"`
	Screen         int     `json:"sw"`
	ScreenHeight   int     `json:"sh"`
	AvailWidth     int     `json:"aw"`
	AvailHeight    int     `json:"ah"`
	InnerWidth     int     `json:"iw"`
	InnerHeight    int     `json:"ih"`
	OuterWidth     int     `json:"ow"`
	OuterHeight    int     `json:"oh"`
	DPR            float64 `json:"dpr"`
	HardwareCores  int     `json:"hc"`
	DeviceMemory   float64 `json:"dm"`
	TimeZone       string  `json:"tz"`
	Plugins        int     `json:"pl"`
	LanguagesCount int     `json:"lg"`
	Platform       string  `json:"pf"`
	WebGL          string  `json:"gl"`
	WebGLVendor    string  `json:"glv"`
	NotifTrap      int     `json:"np"`
	FinePointer    int     `json:"fp"`
	HasChromeObj   int     `json:"chr"`
	ImgOk          int     `json:"img"`
	SolveMs        int     `json:"ms"`
	ExtRef         int     `json:"ext_ref"`
	Webdriver      bool    `json:"wd"`
	HeadlessFlag   bool    `json:"hb"`
}

// VerifyPow validates a solved SHA-256 PoW nonce and sets an HttpOnly HMAC pass cookie.
// POST /api/v1/public/shield/verify
func (bc *BotShieldController) VerifyPow(c *gin.Context) {
	var req verifyPowRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid challenge payload", Error: "invalid_payload"})
		return
	}

	cfg := services.GetBotShieldConfig()
	ip := middleware.GetClientIP(c)
	ua := c.GetHeader("User-Agent")

	// Multi-layer browser integrity, same-origin PNG badge, headless geometry, Client-Hints & swarm check.
	var telemetryEntry *services.PowTelemetryEntry
	if cfg.Enabled && services.IsPublicIP(ip) && !services.IsIPWhitelisted(ip) {
		headlessReason, entry := services.EvaluatePowIntegrity(c.Request.Context(), services.PowIntegrityInput{
			IP:             ip,
			UA:             ua,
			Host:           c.Request.Host,
			Origin:         c.GetHeader("Origin"),
			Referer:        c.GetHeader("Referer"),
			SecFetchSite:   c.GetHeader("Sec-Fetch-Site"),
			SecChUA:        c.GetHeader("Sec-CH-UA"),
			SecChPlatform:  c.GetHeader("Sec-CH-UA-Platform"),
			AcceptLanguage: c.GetHeader("Accept-Language"),
			Nonce:          req.Nonce,
			Screen:         req.Screen,
			ScreenHeight:   req.ScreenHeight,
			AvailWidth:     req.AvailWidth,
			AvailHeight:    req.AvailHeight,
			InnerWidth:     req.InnerWidth,
			InnerHeight:    req.InnerHeight,
			OuterWidth:     req.OuterWidth,
			OuterHeight:    req.OuterHeight,
			DPR:            req.DPR,
			HardwareCores:  req.HardwareCores,
			DeviceMemory:   req.DeviceMemory,
			TimeZone:       req.TimeZone,
			Plugins:        req.Plugins,
			LanguagesCount: req.LanguagesCount,
			Platform:       req.Platform,
			WebGL:          req.WebGL,
			WebGLVendor:    req.WebGLVendor,
			NotifTrap:      req.NotifTrap,
			FinePointer:    req.FinePointer,
			HasChromeObj:   req.HasChromeObj,
			ImgOk:          req.ImgOk,
			SolveMs:        req.SolveMs,
			ExtRef:         req.ExtRef,
			Webdriver:      req.Webdriver,
			HeadlessFlag:   req.HeadlessFlag,
		})
		telemetryEntry = &entry
		if headlessReason != "" {
			services.RecordPowTelemetry(c.Request.Context(), entry)
			services.MarkIPFlaggedAsBot(c.Request.Context(), ip, headlessReason)
			services.MarkRecentAnalyticsBotByIP(ip)
			services.RecordShieldStat("pow_failed", "", &services.ShieldEvent{
				Timestamp: time.Now().UTC().Format(time.RFC3339),
				Action:    "pow_headless_rejected",
				IP:        ip,
				Path:      c.Request.URL.Path,
				Reason:    headlessReason,
				UA:        ua,
			})
			c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Automated browser rejected", Error: headlessReason})
			return
		}
	}

	if err := services.VerifyPowSolution(ip, ua, req.Nonce, req.Timestamp, req.Difficulty, req.Signature, req.Counter); err != nil {
		if telemetryEntry != nil {
			telemetryEntry.Passed = false
			telemetryEntry.Reason = err.Error()
			services.RecordPowTelemetry(c.Request.Context(), *telemetryEntry)
		}
		services.RecordShieldStat("pow_failed", "", &services.ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "pow_failed",
			IP:        ip,
			Path:      c.Request.URL.Path,
			Reason:    err.Error(),
			UA:        ua,
		})
		c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Verification failed", Error: err.Error()})
		return
	}

	if telemetryEntry != nil {
		services.RecordPowTelemetry(c.Request.Context(), *telemetryEntry)
	}

	cookieVal := services.IssueShieldCookieValue(ip, ua)
	maxAge := cfg.PowCookieTTLMin * 60
	if maxAge < 600 {
		maxAge = 3600
	}
	isHTTPS := c.Request.TLS != nil || strings.EqualFold(c.GetHeader("X-Forwarded-Proto"), "https")
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(services.ShieldCookieName, cookieVal, maxAge, "/", "", isHTTPS, true)

	services.RecordShieldStat("pow_passed", "", nil)
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate")
	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Browser verified",
		Data: gin.H{
			"verified":    true,
			"ttl_seconds": maxAge,
		},
	})
}

// TriggerHoneypot catches automated scrapers that ignore robots.txt and crawl invisible links.
// GET /api/v1/public/shield/trap
func (bc *BotShieldController) TriggerHoneypot(c *gin.Context) {
	cfg := services.GetBotShieldConfig()
	ip := middleware.GetClientIP(c)
	ua := c.GetHeader("User-Agent")

	if cfg.Enabled && cfg.HoneypotEnabled && services.IsPublicIP(ip) {
		// Extra safety: never ban an officially verified SEO or AI GEO crawler even if it ignores robots.txt.
		verdict, _ := services.VerifyCrawlerIdentity(c.Request.Context(), ip, ua)
		if verdict != services.VerdictVerifiedBot && verdict != services.VerdictSoftAllowAI {
			banDur := time.Duration(cfg.HoneypotBanHours) * time.Hour
			_ = services.BanIP(c.Request.Context(), ip, "honeypot_trap", banDur)
			services.RecordShieldStat("honeypot_caught", "", &services.ShieldEvent{
				Timestamp: time.Now().UTC().Format(time.RFC3339),
				Action:    "honeypot_ban",
				IP:        ip,
				Path:      c.Query("path"),
				Reason:    "honeypot_trap",
				UA:        ua,
			})
		}
	}

	c.Header("Cache-Control", "no-store")
	c.Header("X-Robots-Tag", "noindex, nofollow, noarchive")
	c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: "access_denied"})
}

type evaluateRequest struct {
	IP             string `json:"ip"`
	UA             string `json:"ua"`
	Path           string `json:"path"`
	Query          string `json:"query"`
	Referer        string `json:"referer"`
	SecFetchMode   string `json:"sec_fetch_mode"`
	SecFetchSite   string `json:"sec_fetch_site"`
	SecChUA        string `json:"sec_ch_ua"`
	AcceptLanguage string `json:"accept_language"`
	ShieldCookie   string `json:"shield_cookie"`
	IsRSC          bool   `json:"is_rsc"`
}

// EvaluateInternal is invoked by Next.js middleware only for unverified (cookie-less) requests.
// POST /api/v1/internal/shield/evaluate
func (bc *BotShieldController) EvaluateInternal(c *gin.Context) {
	callerIP := middleware.GetClientIP(c)
	if !services.IsValidInternalSSRToken(c.GetHeader(services.ShieldInternalHeader)) && services.IsPublicIP(callerIP) {
		c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: "unauthorized_internal"})
		return
	}

	var req evaluateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid request", Error: "invalid_request"})
		return
	}

	decision := services.EvaluatePageRequest(
		c.Request.Context(),
		req.IP,
		req.UA,
		req.Path,
		req.Query,
		req.Referer,
		req.SecFetchMode,
		req.SecFetchSite,
		req.SecChUA,
		req.AcceptLanguage,
		req.ShieldCookie,
		req.IsRSC,
	)

	resp := gin.H{
		"action":     decision.Action,
		"reason":     decision.Reason,
		"bot_name":   decision.BotName,
		"difficulty": decision.Difficulty,
	}
	if decision.Action == "challenge_pow" {
		resp["challenge"] = services.IssuePowChallenge(req.IP, req.UA, decision.Difficulty)
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: resp})
}

// AdminGetStatus returns live anti-crawler shield configuration, counters, verified bots and bans.
// GET /api/v1/admin/shield/status
func (bc *BotShieldController) AdminGetStatus(c *gin.Context) {
	status := services.GetBotShieldStatus(c.Request.Context())
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: status})
}

// AdminGetTelemetry returns the latest PoW browser integrity telemetry & swarm cluster readings.
// GET /api/v1/admin/shield/telemetry
func (bc *BotShieldController) AdminGetTelemetry(c *gin.Context) {
	limit := 80
	if raw := strings.TrimSpace(c.Query("limit")); raw != "" {
		if n, err := strconv.Atoi(raw); err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}
	entries := services.GetRecentPowTelemetry(c.Request.Context(), limit)
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: entries})
}

// AdminUpdateConfig updates BotShieldConfig live in Redis.
// PUT /api/v1/admin/shield/config
func (bc *BotShieldController) AdminUpdateConfig(c *gin.Context) {
	var cfg services.BotShieldConfig
	if err := c.ShouldBindJSON(&cfg); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid config payload", Error: err.Error()})
		return
	}
	saved, err := services.SaveBotShieldConfig(cfg)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to save config", Error: err.Error()})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Shield config saved", Data: saved})
}

// AdminRefreshCIDRs immediately refreshes official Google/Bing/Apple/OpenAI/Perplexity/CF IP feeds.
// POST /api/v1/admin/shield/refresh-cidrs
func (bc *BotShieldController) AdminRefreshCIDRs(c *gin.Context) {
	counts := services.RefreshOfficialCrawlerCIDRs(c.Request.Context())
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Official crawler CIDRs refreshed", Data: counts})
}

// AdminUnbanIP removes an IP from the honeypot/manual ban list.
// POST /api/v1/admin/shield/unban
func (bc *BotShieldController) AdminUnbanIP(c *gin.Context) {
	var req struct {
		IP string `json:"ip" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "IP is required"})
		return
	}
	if err := services.UnbanIP(c.Request.Context(), req.IP); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to unban IP", Error: err.Error()})
		return
	}
	InvalidateAnalyticsV2Cache()
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "IP unbanned"})
}

// AdminBanIP manually bans an abusive scraper IP.
// POST /api/v1/admin/shield/ban
func (bc *BotShieldController) AdminBanIP(c *gin.Context) {
	var req struct {
		IP     string `json:"ip" binding:"required"`
		Reason string `json:"reason"`
		Hours  int    `json:"hours"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "IP is required"})
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		reason = "manual_admin_ban"
	}
	hours := req.Hours
	if hours <= 0 || hours > 168 {
		hours = 24
	}
	if err := services.BanIP(c.Request.Context(), req.IP, reason, time.Duration(hours)*time.Hour); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to ban IP", Error: err.Error()})
		return
	}
	InvalidateAnalyticsV2Cache()
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "IP banned"})
}

// AdminGetAnomalies scans clean Analytics sessions for emerging headless/proxy clusters.
// GET /api/v1/admin/shield/anomalies?days=7
func (bc *BotShieldController) AdminGetAnomalies(c *gin.Context) {
	days, _ := strconv.Atoi(c.DefaultQuery("days", "7"))
	report, err := services.ScanAnalyticsAnomalies(c.Request.Context(), days)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Anomaly scan failed", Error: err.Error()})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: report})
}

// AdminMarkBot marks a session/IP/CIDR as bot in Analytics, optionally bans IP or /24 CIDR,
// and immediately invalidates Analytics caches.
// POST /api/v1/admin/shield/mark-bot
func (bc *BotShieldController) AdminMarkBot(c *gin.Context) {
	var req services.MarkBotRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid payload", Error: err.Error()})
		return
	}
	res, err := services.MarkAnalyticsBotAction(c.Request.Context(), req)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error()})
		return
	}
	InvalidateAnalyticsV2Cache()
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Marked as bot and scrubbed", Data: res})
}

// AdminMarkHuman restores a session/IP back to real human, unbans and optionally whitelists IP.
// POST /api/v1/admin/shield/mark-human
func (bc *BotShieldController) AdminMarkHuman(c *gin.Context) {
	var req services.MarkHumanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid payload", Error: err.Error()})
		return
	}
	res, err := services.MarkAnalyticsHumanAction(c.Request.Context(), req)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error()})
		return
	}
	InvalidateAnalyticsV2Cache()
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Restored as human visitor", Data: res})
}

// AdminCleanHistory runs a safe idempotent 1-click sweep over historical Analytics bot sessions.
// POST /api/v1/admin/shield/clean-history
func (bc *BotShieldController) AdminCleanHistory(c *gin.Context) {
	var req struct {
		Days int `json:"days"`
	}
	_ = c.ShouldBindJSON(&req)
	res, err := services.CleanHistoricalBotAnalytics(c.Request.Context(), req.Days)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "History cleanup failed", Error: err.Error()})
		return
	}
	InvalidateAnalyticsV2Cache()
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Historical bot data cleaned", Data: res})
}

// AdminAddBlockedCIDR blocks a custom /24 (or /16../32) subnet live in Redis and scrubs its Analytics UV.
// POST /api/v1/admin/shield/blocked-cidrs
func (bc *BotShieldController) AdminAddBlockedCIDR(c *gin.Context) {
	var req struct {
		CIDR   string `json:"cidr" binding:"required"`
		Reason string `json:"reason"`
		Scrub  *bool  `json:"scrub"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "CIDR is required"})
		return
	}
	scrub := true
	if req.Scrub != nil {
		scrub = *req.Scrub
	}
	if scrub {
		res, err := services.MarkAnalyticsBotAction(c.Request.Context(), services.MarkBotRequest{
			CIDR:      req.CIDR,
			BanSubnet: true,
			Reason:    req.Reason,
			Days:      90,
		})
		if err != nil {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error()})
			return
		}
		if res.BlockedCIDR == "" {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid public CIDR or IP"})
			return
		}
		InvalidateAnalyticsV2Cache()
		c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Subnet blocked and scrubbed", Data: res})
		return
	}
	cidr, err := services.AddCustomBlockedCIDR(c.Request.Context(), req.CIDR, req.Reason)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error()})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Subnet blocked", Data: gin.H{"blocked_cidr": cidr}})
}

// AdminRemoveBlockedCIDR unblocks a custom CIDR subnet.
// DELETE /api/v1/admin/shield/blocked-cidrs
func (bc *BotShieldController) AdminRemoveBlockedCIDR(c *gin.Context) {
	cidr := strings.TrimSpace(c.Query("cidr"))
	if cidr == "" {
		var req struct {
			CIDR string `json:"cidr"`
		}
		if err := c.ShouldBindJSON(&req); err == nil {
			cidr = strings.TrimSpace(req.CIDR)
		}
	}
	if cidr == "" {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "CIDR is required"})
		return
	}
	if err := services.RemoveCustomBlockedCIDR(c.Request.Context(), cidr); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to remove CIDR", Error: err.Error()})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Subnet unblocked"})
}

// AdminAddWhitelistIP adds a trusted IP to BotShield allowlist.
// POST /api/v1/admin/shield/whitelist
func (bc *BotShieldController) AdminAddWhitelistIP(c *gin.Context) {
	var req struct {
		IP   string `json:"ip" binding:"required"`
		Note string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "IP is required"})
		return
	}
	ip, err := services.AddWhitelistedIP(c.Request.Context(), req.IP, req.Note)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error()})
		return
	}
	InvalidateAnalyticsV2Cache()
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "IP whitelisted", Data: gin.H{"ip": ip}})
}

// AdminRemoveWhitelistIP removes an IP from BotShield allowlist.
// DELETE /api/v1/admin/shield/whitelist
func (bc *BotShieldController) AdminRemoveWhitelistIP(c *gin.Context) {
	ip := strings.TrimSpace(c.Query("ip"))
	if ip == "" {
		var req struct {
			IP string `json:"ip"`
		}
		if err := c.ShouldBindJSON(&req); err == nil {
			ip = strings.TrimSpace(req.IP)
		}
	}
	if ip == "" {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "IP is required"})
		return
	}
	if err := services.RemoveWhitelistedIP(c.Request.Context(), ip); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to remove IP", Error: err.Error()})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "IP removed from whitelist"})
}
