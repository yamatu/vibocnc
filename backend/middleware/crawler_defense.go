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

// CrawlerDefenseMiddleware limits unknown or non-approved automation clients.
func CrawlerDefenseMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		// Public image assets are fetched repeatedly by the image optimizer.
		if (c.Request.Method == http.MethodGet || c.Request.Method == http.MethodHead) && strings.HasPrefix(c.Request.URL.Path, "/uploads/") {
			c.Next()
			return
		}
		setting := currentCrawlerDefenseSetting()
		if setting == nil || !setting.CrawlerDefenseEnabled {
			c.Next()
			return
		}
		ip := GetClientIP(c)
		// Never rate-limit or Cloudflare-challenge internal/Docker/loopback calls
		// (e.g. Next.js SSR, sitemap generation, health checks).
		if isInternalOrPrivateIP(ip) {
			c.Next()
			return
		}
		ua := c.GetHeader("User-Agent")
		isBot, botName := services.DetectBot(ua)
		knownCrawler := setting.AllowKnownCrawlers && services.IsKnownCrawlerAllowed(ua, botName)
		if knownCrawler || !isBot {
			c.Next()
			return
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
