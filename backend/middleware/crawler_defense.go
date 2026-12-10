package middleware

import (
	"context"
	"log"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/services"
	"fanuc-backend/utils"

	"github.com/gin-gonic/gin"
)

var crawlerDefenseCache struct {
	sync.RWMutex
	setting *models.CloudflareCacheSetting
	loaded  time.Time
}

var crawlerBuckets = struct {
	sync.Mutex
	items map[string]crawlerBucket
}{items: make(map[string]crawlerBucket)}

type crawlerBucket struct {
	count   int
	expires time.Time
}

func isInternalOrPrivateIP(raw string) bool {
	ipStr := strings.TrimSpace(raw)
	if ipStr == "" {
		return false
	}
	if host, _, err := net.SplitHostPort(ipStr); err == nil {
		ipStr = host
	}
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast()
}

func currentCrawlerDefenseSetting() *models.CloudflareCacheSetting {
	db := config.GetDB()
	if db == nil {
		return nil
	}
	now := time.Now()
	crawlerDefenseCache.RLock()
	cached, loaded := crawlerDefenseCache.setting, crawlerDefenseCache.loaded
	crawlerDefenseCache.RUnlock()
	if cached != nil && now.Sub(loaded) < 15*time.Second {
		return cached
	}
	var fresh models.CloudflareCacheSetting
	if err := db.First(&fresh, 1).Error; err != nil {
		return nil
	}
	crawlerDefenseCache.Lock()
	crawlerDefenseCache.setting, crawlerDefenseCache.loaded = &fresh, now
	crawlerDefenseCache.Unlock()
	return &fresh
}

func crawlerAllowed(key string, limit int) bool {
	now := time.Now()
	crawlerBuckets.Lock()
	defer crawlerBuckets.Unlock()
	bucket, ok := crawlerBuckets.items[key]
	if !ok || now.After(bucket.expires) {
		crawlerBuckets.items[key] = crawlerBucket{count: 1, expires: now.Add(time.Minute)}
		return true
	}
	if bucket.count >= limit {
		return false
	}
	bucket.count++
	crawlerBuckets.items[key] = bucket
	return true
}

func requestTemporaryChallenge(ip, botName string, setting *models.CloudflareCacheSetting) {
	if isInternalOrPrivateIP(ip) {
		return
	}
	db := config.GetDB()
	if db == nil || setting == nil || strings.TrimSpace(setting.ApiKeyEnc) == "" {
		return
	}
	var existing models.CloudflareChallengeRule
	if err := db.Where("ip_address = ?", ip).First(&existing).Error; err == nil && existing.ExpiresAt.After(time.Now()) {
		return
	}
	apiKey, err := utils.DecryptSecret(setting.ApiKeyEnc)
	if err != nil {
		log.Printf("crawler defense: decrypt Cloudflare key failed: %v", err)
		return
	}
	duration := setting.CrawlerChallengeDurationMin
	if duration < 5 {
		duration = 60
	}
	client := services.NewCloudflareClient()
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	notes := "crawler-defense " + botName + " " + time.Now().UTC().Format(time.RFC3339)
	ruleID, err := client.CreateIPChallengeRule(ctx, setting.Email, apiKey, setting.ZoneID, ip, setting.CrawlerChallengeMode, notes)
	if err != nil {
		log.Printf("crawler defense: create Cloudflare challenge failed for %s: %v", ip, err)
		return
	}
	rule := models.CloudflareChallengeRule{IPAddress: ip, RuleID: ruleID, Reason: botName, ExpiresAt: time.Now().UTC().Add(time.Duration(duration) * time.Minute)}
	if err := db.Where("ip_address = ?", ip).Assign(rule).FirstOrCreate(&rule).Error; err != nil {
		log.Printf("crawler defense: save rule failed for %s: %v", ip, err)
	}
}

func isGuardedPublicCatalogAPI(path string) bool {
	if strings.HasPrefix(path, "/api/v1/public/products/default-image") ||
		strings.HasPrefix(path, "/api/v1/public/products/sitemap") {
		return false
	}
	return strings.HasPrefix(path, "/api/v1/public/products") ||
		strings.HasPrefix(path, "/api/v1/public/categories") ||
		strings.HasPrefix(path, "/api/v1/public/news")
}

func isSameOriginBrowserAPIRequest(c *gin.Context) bool {
	secSite := strings.ToLower(strings.TrimSpace(c.GetHeader("Sec-Fetch-Site")))
	if secSite == "same-origin" {
		return true
	}
	// If browser explicitly sent a non-same-origin Sec-Fetch-Site, reject even if Referer is spoofed
	if secSite != "" {
		return false
	}
	// Legacy fallback only when Sec-Fetch-Site header is absent AND Accept-Language is present
	if strings.TrimSpace(c.GetHeader("Accept-Language")) == "" {
		return false
	}
	ref := strings.ToLower(strings.TrimSpace(c.GetHeader("Referer")))
	host := strings.ToLower(strings.TrimSpace(c.Request.Host))
	if ref != "" && host != "" {
		if strings.HasPrefix(ref, "https://"+host+"/") || strings.HasPrefix(ref, "http://"+host+"/") {
			return true
		}
	}
	return false
}

// CrawlerDefenseMiddleware enforces pure-code verified-bot checking, honeypot bans,
// SHA-256 PoW cookie enforcement on bulk public catalog APIs, and legacy rate limits.
func CrawlerDefenseMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		path := c.Request.URL.Path
		// Never interfere with static media, health checks, shield endpoints, or authenticated/internal calls.
		if (c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead) &&
			(strings.HasPrefix(path, "/uploads/") ||
				strings.HasPrefix(path, "/media-thumb/") ||
				strings.HasPrefix(path, "/api/v1/public/products/default-image") ||
				path == "/health") {
			c.Next()
			return
		}
		if strings.HasPrefix(path, "/api/v1/public/shield/") ||
			strings.HasPrefix(path, "/api/v1/internal/") ||
			strings.HasPrefix(path, "/api/v1/admin/") ||
			strings.HasPrefix(path, "/api/v1/auth/") ||
			strings.HasPrefix(path, "/api/v1/public/analytics/") ||
			strings.HasPrefix(path, "/api/v1/public/email/") {
			c.Next()
			return
		}

		// Internal Next.js SSR & loopback/Docker calls bypass immediately.
		if services.IsValidInternalSSRToken(c.GetHeader(services.ShieldInternalHeader)) {
			c.Next()
			return
		}
		ip := GetClientIP(c)
		if isInternalOrPrivateIP(ip) {
			c.Next()
			return
		}

		ua := c.GetHeader("User-Agent")
		shieldCfg := services.GetBotShieldConfig()

		// --- Pure-Code Bot Shield Layer (Zero Cloudflare WAF Dependency) ---
		if shieldCfg.Enabled {
			// 0. Admin-whitelisted trusted IPs bypass shield immediately
			if services.IsIPWhitelisted(ip) {
				c.Next()
				return
			}

			// 1. Banned IPs (honeypot traps / manual admin ban) -> immediate 403
			if banned, reason := services.IsIPBanned(c.Request.Context(), ip); banned {
				services.RecordShieldStat("blocked_banned", "", nil)
				c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Access denied", Error: "ip_banned:" + reason})
				c.Abort()
				return
			}

			// 1b. Hard-blocked junk scrapers & pinned scraper-pool UAs -> immediate 403 on ALL public APIs
			if hardBlock, hbReason := services.IsHardBlockScraperUA(ua); hardBlock {
				services.RecordShieldStat("api_blocked", "", nil)
				c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: hbReason})
				c.Abort()
				return
			}

			// 1c. Auto burst-banned /24 subnets -> immediate 403 on ALL public APIs
			if burstBanned, bReason := services.IsSubnetBurstBanned(c.Request.Context(), ip); burstBanned {
				services.RecordShieldStat("api_blocked", "", nil)
				c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: bReason})
				c.Abort()
				return
			}

			// 2. Real vs Spoofed SEO / AI GEO Crawler Identity Check
			verifiedGoodBot := false
			if shieldCfg.VerifyCrawlers {
				verdict, botName := services.VerifyCrawlerIdentity(c.Request.Context(), ip, ua)
				switch verdict {
				case services.VerdictVerifiedBot:
					if !shieldCfg.RequirePowAll || services.IsCoreSEOCrawler(botName) {
						verifiedGoodBot = true
						services.RecordShieldStat("verified_bots_allowed", botName, nil)
					}
				case services.VerdictSoftAllowAI:
					if !shieldCfg.RequirePowAll {
						verifiedGoodBot = true
						services.RecordShieldStat("verified_bots_allowed", botName, nil)
					}
				case services.VerdictFakeCrawler:
					services.MarkIPFlaggedAsBot(c.Request.Context(), ip, "api_spoofed_"+botName)
					services.MarkRecentAnalyticsBotByIP(ip)
					services.RecordShieldStat("blocked_fake_bots", "", &services.ShieldEvent{
						Timestamp: time.Now().UTC().Format(time.RFC3339),
						Action:    "block_fake_bot",
						IP:        ip,
						Path:      path,
						Reason:    "api_spoofed_" + botName,
						UA:        ua,
					})
					c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Forbidden", Error: "spoofed_crawler"})
					c.Abort()
					return
				}
			}

			// 2b. Custom admin-blocked /24 CIDR subnets (checked AFTER verified good bots!)
			if !verifiedGoodBot {
				if blocked, cidr, reason := services.IsIPInCustomBlockedCIDR(ip); blocked {
					services.RecordShieldStat("blocked_banned", "", nil)
					c.JSON(http.StatusForbidden, models.APIResponse{Success: false, Message: "Access denied", Error: "subnet_blocked:" + cidr + ":" + reason})
					c.Abort()
					return
				}
			}

			// 3. Public Catalog API Guard (defeats direct curl/python/proxy-pool scraping of /api/v1/public/products|categories|news)
			if shieldCfg.PublicAPIGuard && !verifiedGoodBot && isGuardedPublicCatalogAPI(path) {
				cookieVal, _ := c.Cookie(services.ShieldCookieName)
				hasValidShieldCookie := services.VerifyShieldCookie(cookieVal, ip, ua, shieldCfg.PowCookieTTLMin)
				if !hasValidShieldCookie {
					// Under mandatory PoW mode, every genuine human already holds vibocnc_shield before page load.
					if shieldCfg.PowEnabled && shieldCfg.RequirePowAll {
						services.MarkIPFlaggedAsBot(c.Request.Context(), ip, "api_missing_mandatory_pow")
						services.RecordShieldStat("api_blocked", "", &services.ShieldEvent{
							Timestamp: time.Now().UTC().Format(time.RFC3339),
							Action:    "api_blocked",
							IP:        ip,
							Path:      path,
							Reason:    "api_missing_mandatory_pow",
							UA:        ua,
						})
						c.JSON(http.StatusForbidden, models.APIResponse{
							Success: false,
							Message: "Browser verification required",
							Error:   "shield_verification_required",
						})
						c.Abort()
						return
					}
					suspicious, reason := services.DetectSuspiciousClientSignals(
						ua,
						c.GetHeader("Sec-Fetch-Mode"),
						c.GetHeader("Sec-Fetch-Site"),
						c.GetHeader("Sec-CH-UA"),
						c.GetHeader("Accept-Language"),
						false,
					)
					sameOrigin := isSameOriginBrowserAPIRequest(c)
					if suspicious || !sameOrigin {
						if reason == "" {
							reason = "direct_api_scrape_no_cookie"
						}
						services.MarkIPFlaggedAsBot(c.Request.Context(), ip, reason)
						services.RecordShieldStat("api_blocked", "", &services.ShieldEvent{
							Timestamp: time.Now().UTC().Format(time.RFC3339),
							Action:    "api_blocked",
							IP:        ip,
							Path:      path,
							Reason:    reason,
							UA:        ua,
						})
						c.JSON(http.StatusForbidden, models.APIResponse{
							Success: false,
							Message: "Browser verification required",
							Error:   "shield_verification_required",
						})
						c.Abort()
						return
					}
					// Genuine first-millisecond same-origin browser XHR before background PoW finishes:
					// allow only a tight per-IP & /24 subnet grace budget so scrapers spoofing Referer cannot dump catalog APIs.
					if !crawlerAllowed("api_unverified_ip:"+ip, 8) || !crawlerAllowed("api_unverified_sub:"+services.NormalizeIPSubnet(ip), 25) {
						services.RecordShieldStat("api_blocked", "", &services.ShieldEvent{
							Timestamp: time.Now().UTC().Format(time.RFC3339),
							Action:    "api_rate_limited",
							IP:        ip,
							Path:      path,
							Reason:    "unverified_api_burst",
							UA:        ua,
						})
						c.JSON(http.StatusTooManyRequests, models.APIResponse{
							Success: false,
							Message: "Too many unverified API requests",
							Error:   "shield_verification_required",
						})
						c.Abort()
						return
					}
				}
			}
		}

		// --- Legacy optional Cloudflare challenge/rate-limit setting (if enabled in /admin/cache) ---
		setting := currentCrawlerDefenseSetting()
		if setting == nil || !setting.CrawlerDefenseEnabled {
			c.Next()
			return
		}
		isBot, botName := services.DetectBot(ua)
		if !isBot {
			c.Next()
			return
		}
		if setting.AllowKnownCrawlers {
			verdict, _ := services.VerifyCrawlerIdentity(c.Request.Context(), ip, ua)
			if verdict == services.VerdictVerifiedBot || verdict == services.VerdictSoftAllowAI {
				c.Next()
				return
			}
		}
		limit := setting.CrawlerRateLimitPerMinute
		if limit < 1 {
			limit = 30
		}
		if crawlerAllowed("crawler:"+ip, limit) {
			c.Next()
			return
		}
		if setting.CrawlerChallengeEnabled && isBot {
			go requestTemporaryChallenge(ip, botName, setting)
		}
		c.Header("Retry-After", "60")
		c.JSON(http.StatusTooManyRequests, models.APIResponse{Success: false, Message: "Crawler traffic rate limited", Error: "crawler_rate_limited"})
		c.Abort()
	}
}

// StartCrawlerDefenseCleanup removes expired Cloudflare rules.
func StartCrawlerDefenseCleanup() {
	go func() {
		ticker := time.NewTicker(5 * time.Minute)
		defer ticker.Stop()
		for range ticker.C {
			db := config.GetDB()
			if db == nil {
				continue
			}
			var rules []models.CloudflareChallengeRule
			if db.Where("expires_at <= ?", time.Now().UTC()).Limit(100).Find(&rules).Error != nil {
				continue
			}
			var setting models.CloudflareCacheSetting
			if db.First(&setting, 1).Error != nil || setting.ApiKeyEnc == "" {
				continue
			}
			apiKey, err := utils.DecryptSecret(setting.ApiKeyEnc)
			if err != nil {
				continue
			}
			client := services.NewCloudflareClient()
			for _, rule := range rules {
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
				err := client.DeleteIPChallengeRule(ctx, setting.Email, apiKey, setting.ZoneID, rule.RuleID)
				cancel()
				if err != nil {
					log.Printf("crawler defense: delete rule %s failed: %v", rule.RuleID, err)
					continue
				}
				_ = db.Delete(&rule).Error
			}
		}
	}()
}
