package services

import (
	"bufio"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"fanuc-backend/config"
)

// ============================================================================
// Pure-Code Anti-Crawler Shield Engine (Zero Cloudflare WAF Dependency)
//
// Layers:
//   1. Verified SEO & LLM/GEO Crawler Engine:
//      - Official IP CIDR feeds (Google, Bing, Apple, OpenAI, Perplexity, CF AI)
//      - Forward-Confirmed Reverse DNS (FCrDNS) for Baidu, Yandex, Amazon, DuckDuckGo, etc.
//      - Confirmed spoofed crawler UAs -> immediate 403 block.
//   2. Cryptographic SHA-256 Proof-of-Work (PoW) + HMAC-SHA256 Pass Cookie:
//      - Invisible ~80ms browser WebCrypto SHA-256 challenge; issues 60m HttpOnly
//        cookie bound to (/24 subnet + User-Agent).
//   3. Proxy-Pool Resistant Risk Engine + Public API Guard + Honeypot Banning:
//      - Detects ancient spoofed Chrome (<115), missing Sec-Fetch-* headers,
//        automation UAs, deep pagination, and /24 subnet velocity bursts.
// ============================================================================

const (
	ShieldCookieName        = "vibocnc_shield"
	ShieldInternalHeader    = "X-Vibocnc-Internal"
	shieldRedisConfigKey    = "vibocnc:shield:config"
	shieldRedisCIDRKey      = "vibocnc:shield:cidrs:v1"
	shieldRedisStatsKey     = "vibocnc:shield:stats"
	shieldRedisBotsKey      = "vibocnc:shield:verified_bots"
	shieldRedisEventsKey    = "vibocnc:shield:events"
	shieldRedisBanPrefix    = "vibocnc:shield:ban:"
	shieldRedisBanSetKey    = "vibocnc:shield:banned_ips"
	shieldRedisNoncePrefix  = "vibocnc:shield:nonce:"
	shieldRedisFcrdnsPrefix = "vibocnc:shield:fcrdns:"
	shieldRedisBotIPPrefix  = "vibocnc:shield:bot_ip:"
	shieldRedisVidPrefix    = "vibocnc:shield:vid:"
	shieldRedisBadgePrefix  = "vibocnc:shield:badge:"
	shieldRedisSwarmPrefix  = "vibocnc:shield:fpc:"
	shieldRedisRatioPrefix  = "vibocnc:shield:rpc:"
	shieldRedisTelemetryKey = "vibocnc:shield:pow_telemetry"
)

// BotShieldConfig controls every anti-crawler layer live via Redis (no restart needed).
type BotShieldConfig struct {
	Enabled            bool `json:"enabled"`
	VerifyCrawlers     bool `json:"verify_crawlers"`
	PowEnabled         bool `json:"pow_enabled"`
	RequirePowAll      bool `json:"require_pow_all"` // Mandatory PoW gate for all non-verified-bot/non-whitelisted visitors
	PowDifficulty      int  `json:"pow_difficulty"`  // Leading hex zeros (3..5; default 4 = ~65k hashes = ~80ms)
	PowCookieTTLMin    int  `json:"pow_cookie_ttl_minutes"`
	PublicAPIGuard     bool `json:"public_api_guard"`
	PublicMaxPageSize  int  `json:"public_max_page_size"`
	HoneypotEnabled    bool `json:"honeypot_enabled"`
	HoneypotBanHours   int  `json:"honeypot_ban_hours"`
	IPLimitPer5Min     int  `json:"ip_limit_per_5min"`
	SubnetLimitPer5Min int  `json:"subnet_limit_per_5min"`
}

func DefaultBotShieldConfig() BotShieldConfig {
	return BotShieldConfig{
		Enabled:            true,
		VerifyCrawlers:     true,
		PowEnabled:         true,
		RequirePowAll:      true,
		PowDifficulty:      4,
		PowCookieTTLMin:    240,
		PublicAPIGuard:     true,
		PublicMaxPageSize:  48,
		HoneypotEnabled:    true,
		HoneypotBanHours:   24,
		IPLimitPer5Min:     6,
		SubnetLimitPer5Min: 24,
	}
}

func sanitizeShieldConfig(cfg BotShieldConfig) BotShieldConfig {
	// Mandatory full-site PoW implies PoW is enabled; prevents stale UI saves or
	// conflicting toggles from silently disabling the PoW gate.
	if cfg.RequirePowAll {
		cfg.PowEnabled = true
	}
	if cfg.PowDifficulty < 3 || cfg.PowDifficulty > 5 {
		cfg.PowDifficulty = 4
	}
	if cfg.PowCookieTTLMin < 10 || cfg.PowCookieTTLMin > 1440 {
		cfg.PowCookieTTLMin = 60
	}
	if cfg.PublicMaxPageSize < 12 || cfg.PublicMaxPageSize > 100 {
		cfg.PublicMaxPageSize = 48
	}
	if cfg.HoneypotBanHours < 1 || cfg.HoneypotBanHours > 168 {
		cfg.HoneypotBanHours = 24
	}
	if cfg.IPLimitPer5Min < 3 || cfg.IPLimitPer5Min > 500 {
		cfg.IPLimitPer5Min = 8
	}
	if cfg.SubnetLimitPer5Min < 10 || cfg.SubnetLimitPer5Min > 2000 {
		cfg.SubnetLimitPer5Min = 30
	}
	return cfg
}

var (
	shieldCfgMu       sync.RWMutex
	shieldCfgCached   *BotShieldConfig
	shieldCfgLoadedAt time.Time
)

func GetBotShieldConfig() BotShieldConfig {
	shieldCfgMu.RLock()
	if shieldCfgCached != nil && time.Since(shieldCfgLoadedAt) < 5*time.Second {
		c := *shieldCfgCached
		shieldCfgMu.RUnlock()
		return c
	}
	shieldCfgMu.RUnlock()

	cfg := DefaultBotShieldConfig()
	if rdb := config.GetRedis(); rdb != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		raw, err := rdb.Get(ctx, shieldRedisConfigKey).Bytes()
		cancel()
		if err == nil && len(raw) > 0 {
			var parsed BotShieldConfig
			if json.Unmarshal(raw, &parsed) == nil {
				cfg = sanitizeShieldConfig(parsed)
			}
		}
	}

	shieldCfgMu.Lock()
	cfgCopy := cfg
	shieldCfgCached = &cfgCopy
	shieldCfgLoadedAt = time.Now()
	shieldCfgMu.Unlock()
	return cfg
}

func SaveBotShieldConfig(cfg BotShieldConfig) (BotShieldConfig, error) {
	cfg = sanitizeShieldConfig(cfg)
	rdb := config.GetRedis()
	if rdb == nil {
		return cfg, errors.New("redis not initialized")
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return cfg, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	defer cancel()
	if err := rdb.Set(ctx, shieldRedisConfigKey, raw, 0).Err(); err != nil {
		return cfg, err
	}
	shieldCfgMu.Lock()
	cfgCopy := cfg
	shieldCfgCached = &cfgCopy
	shieldCfgLoadedAt = time.Now()
	shieldCfgMu.Unlock()
	return cfg, nil
}

// ============================================================================
// Shared Secret Derivation (matches Next.js Edge middleware.ts WebCrypto)
// ============================================================================

func shieldBaseSecret() string {
	for _, envKey := range []string{"REVALIDATE_SECRET", "BOT_SHIELD_SECRET", "JWT_SECRET"} {
		if v := strings.TrimSpace(os.Getenv(envKey)); v != "" {
			return v
		}
	}
	return "vibocnc-default-shield-fallback"
}

func shieldPowKeyBytes() []byte {
	sum := sha256.Sum256([]byte("vibocnc-pow-v1:" + shieldBaseSecret()))
	return sum[:]
}

// ShieldInternalToken returns the shared SSR -> Backend bypass token.
func ShieldInternalToken() string {
	sum := sha256.Sum256([]byte("vibocnc-ssr-v1:" + shieldBaseSecret()))
	return hex.EncodeToString(sum[:16])
}

func IsValidInternalSSRToken(headerVal string) bool {
	if headerVal == "" {
		return false
	}
	expected := ShieldInternalToken()
	return hmac.Equal([]byte(headerVal), []byte(expected))
}

// NormalizeIPSubnet normalizes IPv4 to /24 and IPv6 to /48 so legitimate mobile
// NAT users don't get re-challenged while proxy pools hopping subnets cannot
// share solved PoW cookies.
func NormalizeIPSubnet(rawIP string) string {
	ipStr := strings.TrimSpace(rawIP)
	if host, _, err := net.SplitHostPort(ipStr); err == nil {
		ipStr = host
	}
	ip := net.ParseIP(ipStr)
	if ip == nil {
		return "unknown"
	}
	if v4 := ip.To4(); v4 != nil {
		return fmt.Sprintf("%d.%d.%d.0/24", v4[0], v4[1], v4[2])
	}
	mask := net.CIDRMask(48, 128)
	return ip.Mask(mask).String() + "/48"
}

func shieldShortHash(parts ...string) string {
	mac := hmac.New(sha256.New, shieldPowKeyBytes())
	for i, p := range parts {
		if i > 0 {
			mac.Write([]byte("|"))
		}
		mac.Write([]byte(p))
	}
	return hex.EncodeToString(mac.Sum(nil))[:12]
}

func shieldSignString(payload string) string {
	mac := hmac.New(sha256.New, shieldPowKeyBytes())
	mac.Write([]byte(payload))
	return hex.EncodeToString(mac.Sum(nil))[:32]
}

// ============================================================================
// SHA-256 Proof-of-Work Challenge & Cookie Signing
// ============================================================================

type PowChallenge struct {
	Nonce      string `json:"nonce"`
	Timestamp  int64  `json:"ts"`
	Difficulty int    `json:"difficulty"`
	Signature  string `json:"sig"`
}

func IssuePowChallenge(ip, ua string, difficulty int) PowChallenge {
	if difficulty < 3 || difficulty > 5 {
		difficulty = 4
	}
	buf := make([]byte, 16)
	_, _ = rand.Read(buf)
	nonce := hex.EncodeToString(buf)
	ts := time.Now().Unix()
	ipHash := shieldShortHash("ip", NormalizeIPSubnet(ip))
	uaHash := shieldShortHash("ua", strings.TrimSpace(ua))
	payload := fmt.Sprintf("ch|%s|%d|%d|%s|%s", nonce, ts, difficulty, ipHash, uaHash)
	return PowChallenge{
		Nonce:      nonce,
		Timestamp:  ts,
		Difficulty: difficulty,
		Signature:  shieldSignString(payload),
	}
}

func IssueShieldCookieValue(ip, ua string) string {
	ts := time.Now().Unix()
	ipHash := shieldShortHash("ip", NormalizeIPSubnet(ip))
	uaHash := shieldShortHash("ua", strings.TrimSpace(ua))
	body := fmt.Sprintf("v1.%d.%s.%s", ts, ipHash, uaHash)
	sig := shieldSignString(body)
	return body + "." + sig
}

func VerifyShieldCookie(cookieVal, ip, ua string, ttlMinutes int) bool {
	if cookieVal == "" {
		return false
	}
	parts := strings.Split(cookieVal, ".")
	if len(parts) != 5 || parts[0] != "v1" {
		return false
	}
	ts, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil {
		return false
	}
	if ttlMinutes < 5 {
		ttlMinutes = 60
	}
	age := time.Now().Unix() - ts
	if age < -60 || age > int64(ttlMinutes*60) {
		return false
	}
	expectedIPHash := shieldShortHash("ip", NormalizeIPSubnet(ip))
	expectedUAHash := shieldShortHash("ua", strings.TrimSpace(ua))
	if !hmac.Equal([]byte(parts[2]), []byte(expectedIPHash)) || !hmac.Equal([]byte(parts[3]), []byte(expectedUAHash)) {
		return false
	}
	body := strings.Join(parts[:4], ".")
	expectedSig := shieldSignString(body)
	return hmac.Equal([]byte(parts[4]), []byte(expectedSig))
}

func VerifyPowSolution(ip, ua, nonce string, ts int64, difficulty int, sig, counter string) error {
	if nonce == "" || sig == "" || counter == "" || difficulty < 3 || difficulty > 6 {
		return errors.New("invalid_parameters")
	}
	now := time.Now().Unix()
	if now-ts > 240 || ts-now > 60 {
		return errors.New("challenge_expired")
	}
	ipHash := shieldShortHash("ip", NormalizeIPSubnet(ip))
	uaHash := shieldShortHash("ua", strings.TrimSpace(ua))
	payload := fmt.Sprintf("ch|%s|%d|%d|%s|%s", nonce, ts, difficulty, ipHash, uaHash)
	expectedSig := shieldSignString(payload)
	if !hmac.Equal([]byte(sig), []byte(expectedSig)) {
		return errors.New("invalid_signature")
	}

	// Verify SHA-256(nonce + ":" + counter) has `difficulty` leading hex zeros.
	sum := sha256.Sum256([]byte(nonce + ":" + counter))
	hexDigest := hex.EncodeToString(sum[:])
	prefix := strings.Repeat("0", difficulty)
	if !strings.HasPrefix(hexDigest, prefix) {
		return errors.New("invalid_hash")
	}

	// Single-use nonce replay guard via Redis
	if rdb := config.GetRedis(); rdb != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		ok, err := rdb.SetNX(ctx, shieldRedisNoncePrefix+nonce, "1", 5*time.Minute).Result()
		cancel()
		if err == nil && !ok {
			return errors.New("nonce_replayed")
		}
	}
	ClearIPFlaggedAsBot(context.Background(), ip)
	RecordVerifiedHumanIP(ip)
	return nil
}

// ============================================================================
// Verified SEO & LLM GEO Crawler Identity Engine (Official CIDRs + FCrDNS)
// ============================================================================

type CrawlerVerdict string

const (
	VerdictNotClaimedBot CrawlerVerdict = "not_bot"
	VerdictVerifiedBot   CrawlerVerdict = "verified_bot"
	VerdictSoftAllowAI   CrawlerVerdict = "soft_allow_ai"
	VerdictFakeCrawler   CrawlerVerdict = "fake_crawler"
)

type crawlerCIDRStore struct {
	sync.RWMutex
	groups    map[string][]*net.IPNet
	updatedAt time.Time
	loaded    bool
}

var verifiedCIDRs = &crawlerCIDRStore{
	groups: make(map[string][]*net.IPNet),
}

type fcrdnsCacheItem struct {
	verified  bool
	host      string
	expiresAt time.Time
}

var (
	fcrdnsMu    sync.RWMutex
	fcrdnsCache = make(map[string]fcrdnsCacheItem)
)

type cidrFeedDef struct {
	Group string
	URL   string
	Plain bool // true for line-delimited CIDR text (Cloudflare ips-v4/v6)
}

var officialCrawlerFeeds = []cidrFeedDef{
	{Group: "google", URL: "https://developers.google.com/search/apis/ipranges/googlebot.json"},
	{Group: "google", URL: "https://developers.google.com/search/apis/ipranges/special-crawlers.json"},
	{Group: "google", URL: "https://developers.google.com/search/apis/ipranges/user-triggered-fetchers.json"},
	{Group: "google", URL: "https://developers.google.com/search/apis/ipranges/user-triggered-fetchers-google.json"},
	{Group: "bing", URL: "https://www.bing.com/toolbox/bingbot.json"},
	{Group: "apple", URL: "https://search.developer.apple.com/applebot.json"},
	{Group: "openai", URL: "https://openai.com/gptbot.json"},
	{Group: "openai", URL: "https://openai.com/searchbot.json"},
	{Group: "openai", URL: "https://openai.com/chatgpt-user.json"},
	{Group: "perplexity", URL: "https://www.perplexity.ai/perplexitybot.json"},
	{Group: "perplexity", URL: "https://www.perplexity.ai/perplexity-user.json"},
	{Group: "cloudflare", URL: "https://www.cloudflare.com/ips-v4", Plain: true},
	{Group: "cloudflare", URL: "https://www.cloudflare.com/ips-v6", Plain: true},
}

// StartCrawlerCIDRSyncScheduler loads cached official crawler CIDRs from Redis
// immediately and refreshes all official feeds every 6 hours in background.
func StartCrawlerCIDRSyncScheduler() {
	loadCrawlerCIDRsFromRedis()
	go func() {
		RefreshOfficialCrawlerCIDRs(context.Background())
		ticker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		for range ticker.C {
			RefreshOfficialCrawlerCIDRs(context.Background())
		}
	}()
}

func parseCIDRs(raw []string) []*net.IPNet {
	out := make([]*net.IPNet, 0, len(raw))
	for _, s := range raw {
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		_, ipNet, err := net.ParseCIDR(s)
		if err == nil && ipNet != nil {
			out = append(out, ipNet)
		}
	}
	return out
}

func loadCrawlerCIDRsFromRedis() {
	rdb := config.GetRedis()
	if rdb == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
	raw, err := rdb.Get(ctx, shieldRedisCIDRKey).Bytes()
	cancel()
	if err != nil || len(raw) == 0 {
		return
	}
	var persisted map[string][]string
	if json.Unmarshal(raw, &persisted) != nil || len(persisted) == 0 {
		return
	}
	groups := make(map[string][]*net.IPNet, len(persisted))
	total := 0
	for k, list := range persisted {
		nets := parseCIDRs(list)
		groups[k] = nets
		total += len(nets)
	}
	if total > 0 {
		verifiedCIDRs.Lock()
		verifiedCIDRs.groups = groups
		verifiedCIDRs.loaded = true
		verifiedCIDRs.updatedAt = time.Now()
		verifiedCIDRs.Unlock()
	}
}

func RefreshOfficialCrawlerCIDRs(ctx context.Context) map[string]int {
	client := &http.Client{Timeout: 8 * time.Second}
	rawGroups := make(map[string][]string)

	for _, feed := range officialCrawlerFeeds {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, feed.URL, nil)
		if err != nil {
			continue
		}
		req.Header.Set("User-Agent", "Vibocnc-BotVerifier/1.0")
		resp, err := client.Do(req)
		if err != nil {
			log.Printf("bot_shield: feed %s fetch failed: %v", feed.URL, err)
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
		resp.Body.Close()
		if readErr != nil || resp.StatusCode != http.StatusOK {
			continue
		}
		if feed.Plain {
			scanner := bufio.NewScanner(strings.NewReader(string(body)))
			for scanner.Scan() {
				line := strings.TrimSpace(scanner.Text())
				if line != "" && !strings.HasPrefix(line, "#") {
					rawGroups[feed.Group] = append(rawGroups[feed.Group], line)
				}
			}
		} else {
			var doc struct {
				Prefixes []struct {
					IPv4Prefix string `json:"ipv4Prefix"`
					IPv6Prefix string `json:"ipv6Prefix"`
				} `json:"prefixes"`
			}
			if json.Unmarshal(body, &doc) == nil {
				for _, p := range doc.Prefixes {
					if p.IPv4Prefix != "" {
						rawGroups[feed.Group] = append(rawGroups[feed.Group], p.IPv4Prefix)
					}
					if p.IPv6Prefix != "" {
						rawGroups[feed.Group] = append(rawGroups[feed.Group], p.IPv6Prefix)
					}
				}
			}
		}
	}

	counts := make(map[string]int)
	if len(rawGroups) == 0 {
		return counts
	}

	verifiedCIDRs.Lock()
	for group, list := range rawGroups {
		if len(list) == 0 {
			continue
		}
		nets := parseCIDRs(list)
		if len(nets) > 0 {
			verifiedCIDRs.groups[group] = nets
			counts[group] = len(nets)
		}
	}
	if len(verifiedCIDRs.groups) > 0 {
		verifiedCIDRs.loaded = true
		verifiedCIDRs.updatedAt = time.Now()
	}
	// Persist full snapshot to Redis for instant warm restarts
	snapshot := make(map[string][]string, len(verifiedCIDRs.groups))
	for g, nets := range verifiedCIDRs.groups {
		arr := make([]string, 0, len(nets))
		for _, n := range nets {
			arr = append(arr, n.String())
		}
		snapshot[g] = arr
		counts[g] = len(arr)
	}
	verifiedCIDRs.Unlock()

	if rdb := config.GetRedis(); rdb != nil {
		if encoded, err := json.Marshal(snapshot); err == nil {
			sctx, scancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
			_ = rdb.Set(sctx, shieldRedisCIDRKey, encoded, 24*time.Hour).Err()
			scancel()
		}
	}
	log.Printf("bot_shield: refreshed official crawler CIDRs: %v", counts)
	return counts
}

func ipMatchesCIDRGroup(ip net.IP, group string) (matched bool, groupAvailable bool) {
	if builtin, ok := builtinChinaCrawlerCIDRs[group]; ok {
		for _, n := range builtin {
			if n.Contains(ip) {
				return true, true
			}
		}
	}
	verifiedCIDRs.RLock()
	nets := verifiedCIDRs.groups[group]
	verifiedCIDRs.RUnlock()
	if len(nets) == 0 {
		if _, ok := builtinChinaCrawlerCIDRs[group]; ok {
			return false, true
		}
		return false, false
	}
	for _, n := range nets {
		if n.Contains(ip) {
			return true, true
		}
	}
	return false, true
}

type knownBotRule struct {
	Name        string
	Tokens      []string
	CIDRGroup   string
	DNSSuffixes []string
	Strict      bool // true = mismatch -> 403 fake bot; false = soft-allow if PTR unavailable
}

// Built-in official Baidu / China crawler CIDRs so overseas VPS DNS timeouts
// never falsely block genuine Chinese search & AI GEO crawlers.
// Confirmed cloud headless Chromium scraper farm blocks observed attacking
// vibocnc (Alibaba Cloud AS45102, Tencent Cloud AS132203/AS45090, Huawei Cloud
// AS136907, and confirmed burst scraper ranges). Verified official search/AI GEO
// crawlers are ALWAYS checked BEFORE this list and remain HTTP 200.
var confirmedHeadlessFarmCIDRs = parseCIDRs([]string{
	// Alibaba Cloud scraper ranges
	"8.208.0.0/13",    // Alibaba Cloud International (DE/SG/US, incl. 8.211.*)
	"43.119.96.0/20",
	"47.82.192.0/19",
	"47.245.0.0/16",
	// Tencent Cloud global & CN headless farm ranges (observed rotating odd viewports 1201..1399)
	"43.128.0.0/13",   // 43.128.0.0 - 43.135.255.255
	"43.136.0.0/13",   // 43.136.0.0 - 43.143.255.255
	"43.152.0.0/13",   // 43.152.0.0 - 43.159.255.255
	"43.160.0.0/14",   // 43.160.0.0 - 43.163.255.255
	"43.172.0.0/14",   // 43.172.0.0 - 43.175.255.255
	"101.32.0.0/15",   // Tencent Cloud HK/SG
	"101.42.0.0/15",   // Tencent Cloud CN
	"124.156.0.0/16",  // Tencent Cloud HK
	"129.226.0.0/16",  // Tencent Cloud HK/SG
	"150.109.0.0/16",  // Tencent Cloud HK/SG
	"152.136.0.0/16",  // Tencent Cloud CN
	"161.120.160.0/19",// Tencent/Aceville SG
	"170.106.0.0/16",  // Tencent Cloud US
	"192.144.128.0/17",// Tencent Cloud CN
	"82.156.0.0/15",   // Tencent Cloud CN
	"49.51.0.0/16",    // Tencent Cloud US
	"49.232.0.0/14",   // Tencent Cloud CN
	"42.192.0.0/14",   // Tencent Cloud CN
	// Huawei Cloud HK scraper range
	"159.138.0.0/16",
	// JD Cloud CN headless scraper range observed in live logs
	"116.196.0.0/16",
	// DigitalOcean AS14061 headless Linux Chrome scraper pools observed in live logs
	"24.199.64.0/18",
	"46.101.0.0/16",
	"64.23.128.0/17",
	"67.205.128.0/18",
	"68.183.0.0/16",
	"104.131.0.0/16",
	"104.248.0.0/16",
	"128.199.0.0/16",
	"134.199.128.0/17",
	"134.209.0.0/16",
	"137.184.0.0/16",
	"138.68.0.0/16",
	"138.197.0.0/16",
	"139.59.0.0/16",
	"142.93.0.0/16",
	"143.198.0.0/16",
	"144.126.192.0/18",
	"146.190.0.0/16",
	"147.182.0.0/16",
	"157.230.0.0/16",
	"159.65.0.0/16",
	"159.89.0.0/16",
	"159.223.0.0/16",
	"161.35.0.0/16",
	"162.243.0.0/16",
	"164.92.0.0/16",
	"165.22.0.0/16",
	"165.227.0.0/16",
	"167.99.0.0/16",
	"167.172.0.0/16",
	"174.138.0.0/17",
	"178.128.0.0/16",
	"192.241.128.0/17",
	"198.199.64.0/18",
	"206.189.0.0/16",
	"207.154.192.0/18",
	"209.97.128.0/17",
	// Confirmed high-volume proxy/scraper pools observed in live logs
	"222.141.5.0/24",  // 3,842 req/5m Chrome/99 & Chrome/48 scraper
	"142.86.0.0/16",   // US proxy pool Chrome/101 & Chrome/116 product scraper
})

// IsHardBlockScraperUA identifies junk SEO backlink scrapers, vulnerability scanners,
// and pinned headless-scraper build UAs that should receive an immediate 403
// instead of burning CPU on PoW HTML pages or public API responses.
func IsHardBlockScraperUA(ua string) (bool, string) {
	trimmed := strings.TrimSpace(ua)
	if trimmed == "" {
		return false, ""
	}
	// Exact pinned scraper build versions observed in automated proxy pools
	for _, pinned := range []string{
		"Chrome/99.0.4844.51",
		"Chrome/48.0.2564.116",
		"Chrome/101.0.4951.64",
	} {
		if strings.Contains(trimmed, pinned) {
			return true, "pinned_scraper_ua:" + pinned
		}
	}
	lower := strings.ToLower(trimmed)
	for _, tok := range []string{
		"ahrefsbot", "semrushbot", "mj12bot", "dotbot", "blexbot",
		"serankingbacklinksbot", "barkrowler", "dataforseobot", "megaindex",
		"rogerbot", "seokicks", "zgrab", "masscan", "nuclei", "nikto", "sqlmap",
		"headlesschrome", "phantomjs",
	} {
		if strings.Contains(lower, tok) {
			return true, "junk_scraper:" + tok
		}
	}
	return false, ""
}

// IsOddRandomizedDesktopWidth detects synthetic Playwright/Puppeteer random viewport widths
// (e.g. random.randint(1200, 1400) producing 1207, 1237, 1253, 1299, 1314, 1396) that do not
// correspond to real physical desktop monitor CSS widths.
func IsOddRandomizedDesktopWidth(sw int) bool {
	if sw < 1201 || sw > 1399 {
		return false
	}
	switch sw {
	case 1280, 1344, 1360, 1366:
		return false
	}
	return true
}

// IsSoftwareHeadlessGPU reports whether a WebGL renderer string belongs to a
// headless cloud server CPU rasterizer rather than a real user GPU.
func IsSoftwareHeadlessGPU(gl string) bool {
	low := strings.ToLower(strings.TrimSpace(gl))
	if low == "" {
		return false
	}
	for _, tok := range []string{
		"swiftshader", "llvmpipe", "softpipe", "subzero", "mesa offscreen",
		"mesa/x.org", "mesa dri", "brian paul", "microsoft basic render",
		"angle (google,", "angle (google ", "software rasterizer", "webgl disabled",
	} {
		if strings.Contains(low, tok) {
			return true
		}
	}
	return false
}

// IsSoftwareHeadlessGPUWithVendor also checks WebGL vendor string (e.g. Google Inc. (Google) without hardware vendor).
func IsSoftwareHeadlessGPUWithVendor(gl, glv string) bool {
	if IsSoftwareHeadlessGPU(gl) {
		return true
	}
	vLow := strings.ToLower(strings.TrimSpace(glv))
	if vLow != "" {
		for _, tok := range []string{"brian paul", "mesa", "swiftshader", "llvmpipe"} {
			if strings.Contains(vLow, tok) && !IsRealHardwareGPU(gl) {
				return true
			}
		}
		if strings.Contains(vLow, "google inc. (google)") && !IsRealHardwareGPU(gl) {
			return true
		}
	}
	return false
}

var (
	powBadgeNonceRe    = regexp.MustCompile(`^[a-f0-9]{16,64}$`)
	uaChromeMajorRe    = regexp.MustCompile(`Chrome/(\d+)`)
	secChBrandMajorRe  = regexp.MustCompile(`"(?:Google Chrome|Chromium|Microsoft Edge)";v="(\d+)"`)
)

// RecordPowBadgeHit records that the browser actually fetched the same-origin 1x1 PNG badge for nonce.
func RecordPowBadgeHit(ctx context.Context, nonce string) {
	if !powBadgeNonceRe.MatchString(nonce) {
		return
	}
	rdb := config.GetRedis()
	if rdb == nil {
		return
	}
	rctx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancel()
	_ = rdb.Set(rctx, shieldRedisBadgePrefix+nonce, "1", 5*time.Minute).Err()
}

// HasPowBadgeHit checks whether the browser fetched the same-origin PNG badge for this challenge nonce.
// Fails open if Redis is unavailable so legitimate visitors are never locked out.
func HasPowBadgeHit(ctx context.Context, nonce string) bool {
	if !powBadgeNonceRe.MatchString(nonce) {
		return false
	}
	rdb := config.GetRedis()
	if rdb == nil {
		return true
	}
	rctx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancel()
	n, err := rdb.Exists(rctx, shieldRedisBadgePrefix+nonce).Result()
	if err != nil {
		return true
	}
	return n > 0
}

// PowIntegrityInput carries full browser telemetry collected during the PoW check.
type PowIntegrityInput struct {
	IP             string
	UA             string
	Host           string
	Origin         string
	Referer        string
	SecFetchSite   string
	SecChUA        string
	SecChPlatform  string
	AcceptLanguage string
	Nonce          string
	Screen         int
	ScreenHeight   int
	AvailWidth     int
	AvailHeight    int
	InnerWidth     int
	InnerHeight    int
	OuterWidth     int
	OuterHeight    int
	DPR            float64
	HardwareCores  int
	DeviceMemory   float64
	TimeZone       string
	Plugins        int
	LanguagesCount int
	Platform       string
	WebGL          string
	WebGLVendor    string
	NotifTrap      int
	FinePointer    int
	HasChromeObj   int
	ImgOk          int
	SolveMs        int
	ExtRef         int
	Webdriver      bool
	HeadlessFlag   bool
}

// PowTelemetryEntry is stored in a capped Redis ring buffer for live forensic auditing.
type PowTelemetryEntry struct {
	Timestamp     string `json:"ts"`
	IP            string `json:"ip"`
	Subnet        string `json:"subnet"`
	Passed        bool   `json:"ok"`
	Reason        string `json:"reason"`
	UA            string `json:"ua"`
	SecChUA       string `json:"sec_ch_ua,omitempty"`
	SecChPlatform string `json:"sec_ch_plat,omitempty"`
	Platform      string `json:"pf,omitempty"`
	Screen        string `json:"screen"`
	Avail         string `json:"avail"`
	Outer         string `json:"outer"`
	Inner         string `json:"inner"`
	DPR           int    `json:"dpr10"`
	Cores         int    `json:"hc"`
	TimeZone      string `json:"tz"`
	Plugins       int    `json:"pl"`
	FinePointer   int    `json:"fp"`
	NotifTrap     int    `json:"np"`
	HasChrome     int    `json:"chr"`
	ImgClient     int    `json:"img_c"`
	ImgServer     bool   `json:"img_s"`
	ExtRef        int    `json:"ext_ref"`
	SolveMs       int    `json:"ms"`
	WebGL         string `json:"gl"`
	WebGLVendor   string `json:"glv,omitempty"`
	FPSig         string `json:"fp_sig"`
	SwarmSubnets  int64  `json:"swarm_subs"`
	RatioSubnets  int64  `json:"ratio_subs"`
}

func RecordPowTelemetry(ctx context.Context, entry PowTelemetryEntry) {
	rdb := config.GetRedis()
	if rdb == nil {
		return
	}
	raw, err := json.Marshal(entry)
	if err != nil {
		return
	}
	rctx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancel()
	pipe := rdb.Pipeline()
	pipe.LPush(rctx, shieldRedisTelemetryKey, raw)
	pipe.LTrim(rctx, shieldRedisTelemetryKey, 0, 199)
	_, _ = pipe.Exec(rctx)
}

func GetRecentPowTelemetry(ctx context.Context, limit int) []PowTelemetryEntry {
	if limit <= 0 || limit > 200 {
		limit = 80
	}
	rdb := config.GetRedis()
	if rdb == nil {
		return nil
	}
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	raws, err := rdb.LRange(rctx, shieldRedisTelemetryKey, 0, int64(limit-1)).Result()
	if err != nil {
		return nil
	}
	out := make([]PowTelemetryEntry, 0, len(raws))
	for _, s := range raws {
		var e PowTelemetryEntry
		if json.Unmarshal([]byte(s), &e) == nil {
			out = append(out, e)
		}
	}
	return out
}

func detectOSGPUMismatch(ua, gl string) bool {
	gLow := strings.ToLower(strings.TrimSpace(gl))
	if gLow == "" {
		return false
	}
	uLow := strings.ToLower(ua)
	hasD3D := strings.Contains(gLow, "direct3d") || strings.Contains(gLow, "d3d11") || strings.Contains(gLow, "d3d9")
	hasAppleMetal := strings.Contains(gLow, "apple gpu") || strings.Contains(gLow, "apple m1") || strings.Contains(gLow, "apple m2") || strings.Contains(gLow, "apple m3") || strings.Contains(gLow, "apple m4") || strings.Contains(gLow, "angle (apple")
	isLinuxDesktop := strings.Contains(uLow, "x11; linux") && !strings.Contains(uLow, "android")
	isMacDesktop := (strings.Contains(uLow, "macintosh") || strings.Contains(uLow, "mac os x")) && !strings.Contains(uLow, "iphone") && !strings.Contains(uLow, "ipad")
	isWinDesktop := strings.Contains(uLow, "windows nt")

	// Direct3D is strictly Windows-only; impossible on real Linux or macOS browsers.
	if (isLinuxDesktop || isMacDesktop) && hasD3D {
		return true
	}
	// Apple Silicon / Apple GPU / Metal ANGLE is impossible on real Windows or x86_64 Linux.
	if (isWinDesktop || isLinuxDesktop) && hasAppleMetal {
		return true
	}
	return false
}

func detectOSPlatformMismatch(ua, secChPlatform, navPlatform string) bool {
	uLow := strings.ToLower(ua)
	chPlat := strings.ToLower(strings.Trim(strings.TrimSpace(secChPlatform), `"`))
	navPlat := strings.ToLower(strings.TrimSpace(navPlatform))

	uaIsWin := strings.Contains(uLow, "windows nt")
	uaIsMac := strings.Contains(uLow, "macintosh") || strings.Contains(uLow, "mac os x")
	uaIsLinuxDesktop := strings.Contains(uLow, "x11; linux") && !strings.Contains(uLow, "android")

	if uaIsWin {
		if chPlat != "" && chPlat != "windows" && chPlat != "unknown" {
			return true
		}
		if navPlat != "" && (strings.HasPrefix(navPlat, "linux") || strings.HasPrefix(navPlat, "mac") || strings.Contains(navPlat, "iphone") || strings.Contains(navPlat, "android")) {
			return true
		}
	}
	if uaIsMac && !strings.Contains(uLow, "iphone") && !strings.Contains(uLow, "ipad") {
		if chPlat != "" && chPlat != "macos" && chPlat != "unknown" {
			return true
		}
		if navPlat != "" && (strings.HasPrefix(navPlat, "win") || strings.HasPrefix(navPlat, "linux")) {
			return true
		}
	}
	if uaIsLinuxDesktop {
		if chPlat != "" && chPlat != "linux" && chPlat != "chrome os" && chPlat != "unknown" {
			return true
		}
		if navPlat != "" && (strings.HasPrefix(navPlat, "win") || strings.HasPrefix(navPlat, "mac")) {
			return true
		}
	}
	return false
}

func detectSecChUAMismatch(ua, secChUA string) bool {
	if secChUA == "" {
		return false
	}
	uaM := uaChromeMajorRe.FindStringSubmatch(ua)
	if len(uaM) < 2 {
		return false
	}
	uaVer, err1 := strconv.Atoi(uaM[1])
	if err1 != nil || uaVer < 90 {
		return false
	}
	matches := secChBrandMajorRe.FindAllStringSubmatch(secChUA, -1)
	if len(matches) == 0 {
		return false
	}
	for _, m := range matches {
		if v, err := strconv.Atoi(m[1]); err == nil && v >= 90 {
			diff := uaVer - v
			if diff < 0 {
				diff = -diff
			}
			if diff <= 1 {
				return false
			}
		}
	}
	return true
}

func trackPowFingerprintSwarm(ctx context.Context, ip, ua string, in PowIntegrityInput) (fpSig string, swarmSubs int64, ratioSubs int64) {
	sub := NormalizeIPSubnet(ip)
	uaMajor := "other"
	if m := uaChromeMajorRe.FindStringSubmatch(ua); len(m) >= 2 {
		uaMajor = "ch" + m[1]
	}
	uaOS := "other"
	uLow := strings.ToLower(ua)
	switch {
	case strings.Contains(uLow, "windows"):
		uaOS = "win"
	case strings.Contains(uLow, "android"):
		uaOS = "and"
	case strings.Contains(uLow, "iphone") || strings.Contains(uLow, "ipad"):
		uaOS = "ios"
	case strings.Contains(uLow, "mac os x"):
		uaOS = "mac"
	case strings.Contains(uLow, "linux"):
		uaOS = "lin"
	}
	dpr10 := int(in.DPR*10 + 0.5)
	if dpr10 <= 0 {
		dpr10 = 10
	}
	glNorm := strings.ToLower(strings.TrimSpace(in.WebGL))
	if len(glNorm) > 64 {
		glNorm = glNorm[:64]
	}
	tzNorm := strings.ToLower(strings.TrimSpace(in.TimeZone))

	rawFP := fmt.Sprintf("%s|%s|%dx%d|%dx%d|%dx%d|%dx%d|%d|%d|%s|%s|%d",
		uaMajor, uaOS, in.Screen, in.ScreenHeight, in.AvailWidth, in.AvailHeight,
		in.OuterWidth, in.OuterHeight, in.InnerWidth, in.InnerHeight, dpr10, in.HardwareCores, glNorm, tzNorm, in.Plugins)
	sumFP := sha256.Sum256([]byte(rawFP))
	fpSig = hex.EncodeToString(sumFP[:8])

	rawRatio := fmt.Sprintf("%s|%dx%d|%dx%d|%dx%d|%s",
		strings.TrimSpace(ua), in.Screen, in.ScreenHeight, in.AvailWidth, in.AvailHeight, in.OuterWidth, in.OuterHeight, glNorm)
	sumRatio := sha256.Sum256([]byte(rawRatio))
	ratioSig := hex.EncodeToString(sumRatio[:8])

	rdb := config.GetRedis()
	if rdb == nil || !IsPublicIP(ip) {
		return fpSig, 1, 1
	}
	rctx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancel()
	fpKey := shieldRedisSwarmPrefix + fpSig
	ratioKey := shieldRedisRatioPrefix + ratioSig
	pipe := rdb.Pipeline()
	pipe.SAdd(rctx, fpKey, sub)
	pipe.Expire(rctx, fpKey, 2*time.Hour)
	fpCard := pipe.SCard(rctx, fpKey)
	pipe.SAdd(rctx, ratioKey, sub)
	pipe.Expire(rctx, ratioKey, 2*time.Hour)
	ratioCard := pipe.SCard(rctx, ratioKey)
	if _, err := pipe.Exec(rctx); err == nil {
		swarmSubs = fpCard.Val()
		ratioSubs = ratioCard.Val()
	}
	return fpSig, swarmSubs, ratioSubs
}

// EvaluatePowIntegrity runs the multi-layer browser integrity, server-verified badge,
// headless geometry physics, Client-Hints consistency, and cross-IP swarm detector.
func EvaluatePowIntegrity(ctx context.Context, in PowIntegrityInput) (rejectReason string, entry PowTelemetryEntry) {
	badgeServerOK := HasPowBadgeHit(ctx, in.Nonce)
	fpSig, swarmSubs, ratioSubs := trackPowFingerprintSwarm(ctx, in.IP, in.UA, in)
	dpr10 := int(in.DPR*10 + 0.5)
	if dpr10 <= 0 {
		dpr10 = 10
	}
	entry = PowTelemetryEntry{
		Timestamp:     time.Now().UTC().Format(time.RFC3339),
		IP:            in.IP,
		Subnet:        NormalizeIPSubnet(in.IP),
		UA:            truncateStr(in.UA, 180),
		SecChUA:       truncateStr(in.SecChUA, 120),
		SecChPlatform: truncateStr(in.SecChPlatform, 32),
		Platform:      truncateStr(in.Platform, 32),
		Screen:        fmt.Sprintf("%dx%d", in.Screen, in.ScreenHeight),
		Avail:         fmt.Sprintf("%dx%d", in.AvailWidth, in.AvailHeight),
		Outer:         fmt.Sprintf("%dx%d", in.OuterWidth, in.OuterHeight),
		Inner:         fmt.Sprintf("%dx%d", in.InnerWidth, in.InnerHeight),
		DPR:           dpr10,
		Cores:         in.HardwareCores,
		TimeZone:      truncateStr(in.TimeZone, 48),
		Plugins:       in.Plugins,
		FinePointer:   in.FinePointer,
		NotifTrap:     in.NotifTrap,
		HasChrome:     in.HasChromeObj,
		ImgClient:     in.ImgOk,
		ImgServer:     badgeServerOK,
		ExtRef:        in.ExtRef,
		SolveMs:       in.SolveMs,
		WebGL:         truncateStr(in.WebGL, 96),
		WebGLVendor:   truncateStr(in.WebGLVendor, 64),
		FPSig:         fpSig,
		SwarmSubnets:  swarmSubs,
		RatioSubnets:  ratioSubs,
	}

	secSite := strings.ToLower(strings.TrimSpace(in.SecFetchSite))
	origin := strings.ToLower(strings.TrimSpace(in.Origin))
	ref := strings.ToLower(strings.TrimSpace(in.Referer))
	host := strings.ToLower(strings.TrimSpace(in.Host))
	sameHostOrigin := host != "" && (strings.HasPrefix(origin, "https://"+host) || strings.HasPrefix(origin, "http://"+host) || strings.HasPrefix(ref, "https://"+host+"/") || strings.HasPrefix(ref, "http://"+host+"/"))
	sameOriginHeader := secSite == "same-origin" || (secSite == "" && sameHostOrigin)

	isDesktop := in.Screen >= 800
	uLow := strings.ToLower(in.UA)
	isChromeDesktopUA := isDesktop && strings.Contains(uLow, "chrome/") && !strings.Contains(uLow, "firefox") && !strings.Contains(uLow, "mobile")
	isLinuxDesktop := isDesktop && strings.Contains(uLow, "linux") && !strings.Contains(uLow, "android")
	isCloudFarm := IsConfirmedHeadlessFarmIP(in.IP)
	hasRealGPU := IsRealHardwareGPU(in.WebGL)
	tzLow := strings.ToLower(strings.TrimSpace(in.TimeZone))

	noTaskbar := isDesktop && in.AvailHeight > 0 && in.AvailWidth > 0 && in.AvailHeight == in.ScreenHeight && in.AvailWidth == in.Screen
	noBrowserChrome := isDesktop && in.OuterHeight > 0 && in.InnerHeight > 0 && in.OuterHeight == in.InnerHeight && in.OuterWidth == in.InnerWidth
	// Physically impossible geometry for real desktop browsers (immune to browser zoom Ctrl+-):
	//  - outerHeight > screenHeight + 48 while innerHeight > screenHeight (outerHeight & screenHeight share OS DIP units, never affected by zoom!)
	//  - square/mismatched viewport larger than window at DPR=1 without hardware GPU (e.g. out=945x1060 vs in=1366x1366)
	impossibleGeom := isDesktop &&
		((in.ScreenHeight > 0 && in.OuterHeight > in.ScreenHeight+48 && in.InnerHeight > in.ScreenHeight) ||
			(in.OuterWidth > 0 && in.OuterHeight > 0 && in.InnerWidth > in.OuterWidth+64 && in.InnerHeight > in.OuterHeight+64 && !hasRealGPU))
	// Physically impossible floating window with 0px browser tab/address bar (not fullscreen, yet outerHeight === innerHeight)
	impossibleFloatingChrome := isDesktop && in.OuterHeight > 0 && in.InnerHeight > 0 &&
		in.OuterHeight == in.InnerHeight &&
		((in.Screen > 0 && in.OuterWidth > 0 && in.OuterWidth < in.Screen-24) ||
			(in.ScreenHeight > 0 && in.OuterHeight < in.ScreenHeight-24))

	switch {
	case !sameOriginHeader || strings.TrimSpace(in.AcceptLanguage) == "":
		rejectReason = "pow_non_browser_origin"
	case in.Screen < 240 || in.ScreenHeight < 240:
		rejectReason = "pow_missing_or_zero_viewport"
	case isDesktop && in.OuterWidth < 240:
		rejectReason = "pow_zero_outer_width"
	case isDesktop && in.OuterWidth > in.Screen+128:
		rejectReason = "pow_inconsistent_viewport"
	case in.Webdriver || in.HeadlessFlag || strings.Contains(strings.ToLower(in.SecChUA), "headlesschrome"):
		rejectReason = "pow_headless_webdriver"
	case IsSoftwareHeadlessGPUWithVendor(in.WebGL, in.WebGLVendor):
		rejectReason = "pow_software_gpu"
	case detectOSPlatformMismatch(in.UA, in.SecChPlatform, in.Platform):
		rejectReason = "pow_os_platform_mismatch"
	case detectOSGPUMismatch(in.UA, in.WebGL):
		rejectReason = "pow_os_gpu_mismatch"
	case detectSecChUAMismatch(in.UA, in.SecChUA):
		rejectReason = "pow_sec_ch_ua_mismatch"
	case impossibleGeom:
		rejectReason = "pow_impossible_window_geometry"
	case impossibleFloatingChrome:
		rejectReason = "pow_impossible_floating_chrome"
	case in.NotifTrap == 1:
		rejectReason = "pow_notification_headless_trap"
	case isChromeDesktopUA && in.HasChromeObj == 0 && (in.AvailHeight > 0 || in.InnerHeight > 0):
		rejectReason = "pow_chrome_missing_object"
	case !badgeServerOK:
		// Client never fetched the 67-byte same-origin PNG badge (Playwright route.abort('image') / imagesEnabled=false / script solver)
		rejectReason = "pow_images_disabled"
	case IsOddRandomizedDesktopWidth(in.Screen) && !hasRealGPU:
		rejectReason = "pow_odd_random_viewport"
	case isCloudFarm && isDesktop && (noBrowserChrome || noTaskbar || !hasRealGPU || in.Plugins == 0 || in.FinePointer == 0):
		rejectReason = "pow_cloud_headless_browser"
	case noTaskbar && noBrowserChrome && (isLinuxDesktop || !hasRealGPU || in.Plugins == 0 || in.FinePointer == 0 || tzLow == "utc" || tzLow == "etc/utc" || strings.TrimSpace(in.SecChUA) == "" && isChromeDesktopUA || swarmSubs >= 3):
		rejectReason = "pow_headless_zero_chrome"
	case in.ExtRef == 0 && isDesktop && swarmSubs >= 6:
		rejectReason = fmt.Sprintf("pow_fingerprint_swarm_%d", swarmSubs)
	case in.ExtRef == 0 && isDesktop && ratioSubs >= 10 && (!hasRealGPU || noTaskbar || noBrowserChrome || in.ImgOk == 0 || isLinuxDesktop || swarmSubs >= 4):
		rejectReason = fmt.Sprintf("pow_ratio_swarm_%d", ratioSubs)
	case in.ExtRef == 0 && isDesktop && ratioSubs >= 14:
		rejectReason = fmt.Sprintf("pow_ratio_swarm_hard_%d", ratioSubs)
	}

	entry.Passed = rejectReason == ""
	entry.Reason = rejectReason
	if entry.Passed {
		entry.Reason = "passed"
	}
	return rejectReason, entry
}

func truncateStr(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

// IsRealHardwareGPU checks whether a WebGL renderer string matches a known physical
// GPU vendor (desktop or mobile) rather than empty/headless software rendering.
func IsRealHardwareGPU(gl string) bool {
	low := strings.ToLower(strings.TrimSpace(gl))
	if low == "" || IsSoftwareHeadlessGPU(low) {
		return false
	}
	for _, tok := range []string{
		"intel", "nvidia", "geforce", "rtx", "gtx", "quadro",
		"amd", "radeon", "vega", "apple", "adreno", "mali",
		"powervr", "iris", "uhd", "arc", "direct3d", "d3d11", "metal",
	} {
		if strings.Contains(low, tok) {
			return true
		}
	}
	return false
}

// CheckSoftBotVelocity prevents malicious scrapers from spoofing SoftAllowAI UAs
// (e.g. DeepSeekBot, ClaudeBot, WhatsApp) for unlimited PoW bypass while keeping
// genuine low-to-moderate AI GEO & social preview crawling 100% HTTP 200.
func CheckSoftBotVelocity(ctx context.Context, ip, botName string) (exceeded bool, reason string) {
	rdb := config.GetRedis()
	if rdb == nil || !IsPublicIP(ip) {
		return false, ""
	}
	rctx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()

	sub := NormalizeIPSubnet(ip)
	ipKey := "vibocnc:shield:softbot:ip:" + ip
	subKey := "vibocnc:shield:softbot:sub:" + sub

	pipe := rdb.Pipeline()
	ipCmd := pipe.Incr(rctx, ipKey)
	pipe.Expire(rctx, ipKey, 5*time.Minute)
	subCmd := pipe.Incr(rctx, subKey)
	pipe.Expire(rctx, subKey, 5*time.Minute)
	if _, err := pipe.Exec(rctx); err != nil {
		return false, ""
	}
	if ipCmd.Val() > 25 {
		return true, fmt.Sprintf("soft_bot_ip_burst_%s_%d", botName, ipCmd.Val())
	}
	if subCmd.Val() > 100 {
		return true, fmt.Sprintf("soft_bot_sub_burst_%s_%d", botName, subCmd.Val())
	}
	return false, ""
}

// CheckUnverifiedRSCVelocity guards unverified RSC prefetch endpoints from abuse
// separately from document navigations so page-1 Next.js <Link> prefetches never
// falsely trigger PoW on genuine first-time visitors.
func CheckUnverifiedRSCVelocity(ctx context.Context, ip string) (exceeded bool, reason string) {
	rdb := config.GetRedis()
	if rdb == nil || !IsPublicIP(ip) {
		return false, ""
	}
	rctx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()

	ipKey := "vibocnc:shield:rsc:ip:" + ip
	subKey := "vibocnc:shield:rsc:sub:" + NormalizeIPSubnet(ip)

	pipe := rdb.Pipeline()
	ipCmd := pipe.Incr(rctx, ipKey)
	pipe.Expire(rctx, ipKey, 5*time.Minute)
	subCmd := pipe.Incr(rctx, subKey)
	pipe.Expire(rctx, subKey, 5*time.Minute)
	if _, err := pipe.Exec(rctx); err != nil {
		return false, ""
	}
	if ipCmd.Val() > 60 {
		return true, fmt.Sprintf("rsc_ip_burst_%d", ipCmd.Val())
	}
	if subCmd.Val() > 240 {
		return true, fmt.Sprintf("rsc_sub_burst_%d", subCmd.Val())
	}
	return false, ""
}

// ParsePageQueryParam extracts the numeric `page=` query parameter (0 if absent).
func ParsePageQueryParam(rawQuery string) int {
	lq := strings.ToLower(strings.TrimPrefix(strings.TrimSpace(rawQuery), "?"))
	if lq == "" {
		return 0
	}
	for _, part := range strings.Split(lq, "&") {
		if strings.HasPrefix(part, "page=") {
			if n, err := strconv.Atoi(strings.TrimSpace(part[5:])); err == nil && n > 0 {
				return n
			}
		}
	}
	return 0
}

const shieldRedisBurstBanPrefix = "vibocnc:shield:burst_ban:"

func IsSubnetBurstBanned(ctx context.Context, ip string) (bool, string) {
	rdb := config.GetRedis()
	if rdb == nil || !IsPublicIP(ip) {
		return false, ""
	}
	sub := NormalizeIPSubnet(ip)
	if sub == "unknown" {
		return false, ""
	}
	rctx, cancel := context.WithTimeout(ctx, 120*time.Millisecond)
	val, err := rdb.Get(rctx, shieldRedisBurstBanPrefix+sub).Result()
	cancel()
	if err == nil && val != "" {
		return true, val
	}
	return false, ""
}

func IsConfirmedHeadlessFarmIP(rawIP string) bool {
	ip := net.ParseIP(strings.TrimSpace(rawIP))
	if ip == nil {
		return false
	}
	for _, n := range confirmedHeadlessFarmCIDRs {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}

var builtinChinaCrawlerCIDRs = map[string][]*net.IPNet{
	"baidu": parseCIDRs([]string{
		"116.179.32.0/20",
		"116.179.37.0/24",
		"220.181.108.0/24",
		"220.181.51.0/24",
		"123.125.71.0/24",
		"180.76.15.0/24",
		"111.206.198.0/24",
		"111.206.221.0/24",
		"182.61.200.0/24",
		"110.242.68.0/24",
		"39.156.66.0/24",
		"124.166.232.0/24",
	}),
	"bytedance": parseCIDRs([]string{
		"111.225.148.0/22",
		"111.225.212.0/22",
		"110.249.201.0/24",
		"110.249.202.0/24",
		"220.243.135.0/24",
		"220.243.136.0/24",
		"60.8.123.0/24",
		"60.8.151.0/24",
		"47.128.0.0/16",
	}),
}

var verifiedBotRules = []knownBotRule{
	// --- Global Search Engines & AI GEO (Authoritative JSON CIDR Feeds -> Strict fake-UA block) ---
	{
		Name:        "Googlebot",
		Tokens:      []string{"googlebot", "google-extended", "googleother", "adsbot-google", "apis-google", "storebot-google", "google-inspectiontool"},
		CIDRGroup:   "google",
		DNSSuffixes: []string{".googlebot.com", ".google.com", ".googleusercontent.com"},
		Strict:      true,
	},
	{
		Name:        "Bingbot",
		Tokens:      []string{"bingbot", "msnbot", "bingpreview", "adidxbot"},
		CIDRGroup:   "bing",
		DNSSuffixes: []string{".search.msn.com"},
		Strict:      true,
	},
	{
		Name:        "OpenAI-GEO",
		Tokens:      []string{"oai-searchbot", "gptbot", "chatgpt-user"},
		CIDRGroup:   "openai",
		DNSSuffixes: nil,
		Strict:      true,
	},
	{
		Name:        "Perplexity-GEO",
		Tokens:      []string{"perplexitybot", "perplexity-user"},
		CIDRGroup:   "perplexity",
		DNSSuffixes: nil,
		Strict:      true,
	},
	{
		Name:        "Applebot",
		Tokens:      []string{"applebot"},
		CIDRGroup:   "apple",
		DNSSuffixes: []string{".applebot.apple.com"},
		Strict:      true,
	},
	{
		Name:        "Cloudflare-AI",
		Tokens:      []string{"cloudflare-ai-search", "cloudflare-browser"},
		CIDRGroup:   "cloudflare",
		DNSSuffixes: nil,
		Strict:      true,
	},
	// --- China AI / LLM GEO & Search Crawlers (Allowed cleanly for GEO; always marked is_bot=1 in Analytics) ---
	{
		Name:        "Doubao-ByteDance-AI",
		Tokens:      []string{"bytespider", "tiktokspider", "bytedance", "doubao", "toutiaospider", "larkurl", "coze"},
		CIDRGroup:   "bytedance",
		DNSSuffixes: []string{".bytedance.com", ".toutiao.com", ".byteimg.com"},
		Strict:      false,
	},
	{
		Name:        "DeepSeek-AI",
		Tokens:      []string{"deepseekbot", "deepseek", "deepseek-ai"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".deepseek.com"},
		Strict:      false,
	},
	{
		Name:        "Kimi-Moonshot-AI",
		Tokens:      []string{"moonshotbot", "moonshot", "kimi", "kimibot"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".moonshot.cn"},
		Strict:      false,
	},
	{
		Name:        "Qwen-Alibaba-AI",
		Tokens:      []string{"yisouspider", "qwen", "tongyi", "quark", "ucbot", "aliyun"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".sm.cn", ".aliyun.com", ".alibaba.com"},
		Strict:      false,
	},
	{
		Name:        "Baidu-Ernie-AI",
		Tokens:      []string{"baiduspider", "erniebot"},
		CIDRGroup:   "baidu",
		DNSSuffixes: []string{".baidu.com", ".baidu.jp"},
		Strict:      false, // Overseas forward DNS to China frequently flakes; CIDR+PTR match allows cleanly
	},
	{
		Name:        "Tencent-Hunyuan-Sogou",
		Tokens:      []string{"sogou", "hunyuan", "yuanbao", "tencent", "micromessenger", "weixin"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".sogou.com", ".tencent.com"},
		Strict:      false,
	},
	{
		Name:        "Zhipu-GLM-AI",
		Tokens:      []string{"zhipubot", "zhipu", "chatglm", "glmbot"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".zhipuai.cn"},
		Strict:      false,
	},
	{
		Name:        "Metaso-AI",
		Tokens:      []string{"metasobot", "metaso"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".metaso.cn"},
		Strict:      false,
	},
	{
		Name:        "360-Nano-AI",
		Tokens:      []string{"360spider", "haosouspider", "namicrawler"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".360.cn"},
		Strict:      false,
	},
	{
		Name:        "Huawei-PetalBot",
		Tokens:      []string{"petalbot", "aspiegelbot"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".petalsearch.com"},
		Strict:      false,
	},
	{
		Name:        "China-Other-AI",
		Tokens:      []string{"sparkbot", "iflytek", "minimax", "stepfun", "lingyi", "zhihuspider", "baichuan"},
		CIDRGroup:   "",
		DNSSuffixes: nil,
		Strict:      false,
	},
	// --- Global AI & Search & Social Preview Crawlers ---
	{
		Name:        "ClaudeBot-GEO",
		Tokens:      []string{"claudebot", "claude-searchbot", "claude-user", "anthropic-ai"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".anthropic.com"},
		Strict:      false,
	},
	{
		Name:        "YandexBot",
		Tokens:      []string{"yandexbot", "yandeximages", "yandexmobilebot", "yandexaccessibilitybot"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".yandex.ru", ".yandex.net", ".yandex.com"},
		Strict:      false,
	},
	{
		Name:        "Amazonbot",
		Tokens:      []string{"amazonbot"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".crawl.amazonbot.amazon"},
		Strict:      true,
	},
	{
		Name:        "DuckDuckBot",
		Tokens:      []string{"duckduckbot"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".duckduckgo.com"},
		Strict:      false,
	},
	{
		Name:        "Meta-AI",
		Tokens:      []string{"meta-externalagent", "meta-webindexer", "facebookexternalhit"},
		CIDRGroup:   "",
		DNSSuffixes: []string{".fbsv.net", ".facebook.com"},
		Strict:      true,
	},
	{
		Name:        "Social-Preview",
		Tokens:      []string{"linkedinbot", "twitterbot", "whatsapp", "telegrambot", "slackbot", "discordbot", "yeti"},
		CIDRGroup:   "",
		DNSSuffixes: nil,
		Strict:      false,
	},
}

func matchKnownBotRule(ua string) *knownBotRule {
	lower := strings.ToLower(strings.TrimSpace(ua))
	if lower == "" {
		return nil
	}
	for i := range verifiedBotRules {
		for _, tok := range verifiedBotRules[i].Tokens {
			if strings.Contains(lower, tok) {
				return &verifiedBotRules[i]
			}
		}
	}
	return nil
}

// verifyFCrDNS checks PTR -> official suffix -> forward A/AAAA contains ip.
// Returns (verified, inconclusiveTimeout).
func verifyFCrDNS(ctx context.Context, ipStr string, suffixes []string) (bool, bool) {
	if len(suffixes) == 0 {
		return false, false
	}
	cacheKey := ipStr + "|" + suffixes[0]
	fcrdnsMu.RLock()
	if item, ok := fcrdnsCache[cacheKey]; ok && time.Now().Before(item.expiresAt) {
		fcrdnsMu.RUnlock()
		return item.verified, false
	}
	fcrdnsMu.RUnlock()

	if rdb := config.GetRedis(); rdb != nil {
		rctx, rcancel := context.WithTimeout(ctx, 120*time.Millisecond)
		val, err := rdb.Get(rctx, shieldRedisFcrdnsPrefix+cacheKey).Result()
		rcancel()
		if err == nil && (val == "1" || val == "0") {
			v := val == "1"
			fcrdnsMu.Lock()
			fcrdnsCache[cacheKey] = fcrdnsCacheItem{verified: v, expiresAt: time.Now().Add(6 * time.Hour)}
			fcrdnsMu.Unlock()
			return v, false
		}
	}

	dctx, dcancel := context.WithTimeout(ctx, 1500*time.Millisecond)
	defer dcancel()
	names, err := net.DefaultResolver.LookupAddr(dctx, ipStr)
	if err != nil {
		var dnsErr *net.DNSError
		if errors.As(err, &dnsErr) && dnsErr.Timeout() {
			return false, true // Transient DNS timeout -> fail open
		}
		cacheFCrDNS(cacheKey, false)
		return false, false
	}

	parsedIP := net.ParseIP(ipStr)
	verified := false
	for _, rawHost := range names {
		host := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(rawHost), "."))
		suffixMatched := false
		for _, sfx := range suffixes {
			if strings.HasSuffix(host, sfx) {
				suffixMatched = true
				break
			}
		}
		if !suffixMatched {
			continue
		}
		fctx, fcancel := context.WithTimeout(ctx, 1500*time.Millisecond)
		ips, ferr := net.DefaultResolver.LookupIP(fctx, "ip", host)
		fcancel()
		if ferr != nil {
			// PTR already matched official suffix; treat forward lookup errors (common for China DNS from US VPS) as inconclusive/fail-open
			return false, true
		}
		for _, fwd := range ips {
			if parsedIP != nil && fwd.Equal(parsedIP) {
				verified = true
				break
			}
		}
		if verified {
			break
		}
	}

	cacheFCrDNS(cacheKey, verified)
	return verified, false
}

func cacheFCrDNS(cacheKey string, verified bool) {
	fcrdnsMu.Lock()
	if len(fcrdnsCache) > 20000 {
		now := time.Now()
		for k, v := range fcrdnsCache {
			if now.After(v.expiresAt) {
				delete(fcrdnsCache, k)
			}
		}
	}
	fcrdnsCache[cacheKey] = fcrdnsCacheItem{verified: verified, expiresAt: time.Now().Add(24 * time.Hour)}
	fcrdnsMu.Unlock()

	if rdb := config.GetRedis(); rdb != nil {
		val := "0"
		if verified {
			val = "1"
		}
		sctx, scancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		_ = rdb.Set(sctx, shieldRedisFcrdnsPrefix+cacheKey, val, 24*time.Hour).Err()
		scancel()
	}
}

// VerifyCrawlerIdentity determines whether a request claiming to be a search engine
// or AI/GEO crawler is genuinely from official IPs/DNS or a spoofed scraper.
func VerifyCrawlerIdentity(ctx context.Context, ipStr, ua string) (CrawlerVerdict, string) {
	rule := matchKnownBotRule(ua)
	if rule == nil {
		return VerdictNotClaimedBot, ""
	}
	ip := net.ParseIP(strings.TrimSpace(ipStr))
	if ip == nil {
		return VerdictFakeCrawler, rule.Name
	}

	cidrAvailable := false
	if rule.CIDRGroup != "" {
		matched, avail := ipMatchesCIDRGroup(ip, rule.CIDRGroup)
		cidrAvailable = avail
		if matched {
			return VerdictVerifiedBot, rule.Name
		}
	}

	if len(rule.DNSSuffixes) > 0 {
		verified, timedOut := verifyFCrDNS(ctx, ip.String(), rule.DNSSuffixes)
		if verified {
			return VerdictVerifiedBot, rule.Name
		}
		if timedOut {
			// Transient DNS timeout -> never falsely block a real crawler
			return VerdictSoftAllowAI, rule.Name
		}
	}

	// If a rule relies exclusively on CIDR feeds and feeds haven't loaded yet, fail open.
	if rule.CIDRGroup != "" && len(rule.DNSSuffixes) == 0 && !cidrAvailable {
		return VerdictSoftAllowAI, rule.Name
	}

	if !rule.Strict {
		return VerdictSoftAllowAI, rule.Name
	}
	return VerdictFakeCrawler, rule.Name
}

// ============================================================================
// Risk Evaluation, Honeypot Bans & Telemetry (Redis)
// ============================================================================

var reChromeVersion = regexp.MustCompile(`(?i)(?:Chrome|CriOS)/(\d+)\.`)

// DetectSuspiciousClientSignals inspects UA and modern browser fetch headers
// (works identically regardless of how many proxy IPs the scraper rotates).
func DetectSuspiciousClientSignals(ua, secFetchMode, secFetchSite, secChUA, acceptLang string, isDocumentNav bool) (suspicious bool, reason string) {
	trimmedUA := strings.TrimSpace(ua)
	lower := strings.ToLower(trimmedUA)
	if trimmedUA == "" || len(trimmedUA) < 12 {
		return true, "empty_or_short_ua"
	}

	// Explicit automation / headless / bulk SEO-scraper libraries (never includes search or China/Global AI GEO bots)
	for _, tok := range []string{
		"python-requests", "python-urllib", "aiohttp", "httpx", "scrapy",
		"curl/", "wget/", "go-http-client", "axios/", "node-fetch", "undici",
		"java/", "okhttp", "libwww-perl", "guzzlehttp", "php/",
		"headlesschrome", "phantomjs", "selenium", "puppeteer", "playwright",
		"zgrab", "masscan", "nuclei", "nikto", "sqlmap", "ahrefsbot", "semrushbot",
		"mj12bot", "dotbot", "blexbot", "serankingbacklinksbot",
		"barkrowler", "dataforseobot", "megaindex", "rogerbot", "seokicks",
	} {
		if strings.Contains(lower, tok) {
			return true, "automation_ua:" + tok
		}
	}

	// Only flag truly antique Chrome (< 80, pre-2020) so Win7/factory Chrome 109 users are never harassed.
	if m := reChromeVersion.FindStringSubmatch(trimmedUA); len(m) == 2 {
		ver, err := strconv.Atoi(m[1])
		if err == nil && ver > 0 && ver < 80 {
			return true, fmt.Sprintf("spoofed_old_chrome_%d", ver)
		}
		// Only flag modern Chrome 115+ when ALL browser fetch & language headers are simultaneously absent
		// (avoids false positives on privacy browsers, corporate proxies, or mobile webviews).
		if isDocumentNav && err == nil && ver >= 115 {
			if strings.TrimSpace(secFetchMode) == "" &&
				strings.TrimSpace(secFetchSite) == "" &&
				strings.TrimSpace(secChUA) == "" &&
				strings.TrimSpace(acceptLang) == "" {
				return true, "missing_all_browser_headers"
			}
		}
	}

	return false, ""
}

func IsIPBanned(ctx context.Context, ip string) (bool, string) {
	rdb := config.GetRedis()
	if rdb == nil || strings.TrimSpace(ip) == "" {
		return false, ""
	}
	rctx, cancel := context.WithTimeout(ctx, 120*time.Millisecond)
	reason, err := rdb.Get(rctx, shieldRedisBanPrefix+strings.TrimSpace(ip)).Result()
	cancel()
	if err == nil && reason != "" {
		return true, reason
	}
	return false, ""
}

func BanIP(ctx context.Context, ip, reason string, duration time.Duration) error {
	rdb := config.GetRedis()
	if rdb == nil {
		return errors.New("redis unavailable")
	}
	ip = strings.TrimSpace(ip)
	if ip == "" || !IsPublicIP(ip) {
		return nil
	}
	if duration <= 0 {
		duration = 24 * time.Hour
	}
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := rdb.Set(rctx, shieldRedisBanPrefix+ip, reason, duration).Err(); err != nil {
		return err
	}
	_ = rdb.SAdd(rctx, shieldRedisBanSetKey, ip).Err()
	MarkIPFlaggedAsBot(ctx, ip, reason)
	MarkRecentAnalyticsBotByIP(ip)
	return nil
}

func UnbanIP(ctx context.Context, ip string) error {
	rdb := config.GetRedis()
	if rdb == nil {
		return errors.New("redis unavailable")
	}
	ip = strings.TrimSpace(ip)
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	_ = rdb.Del(rctx, shieldRedisBanPrefix+ip).Err()
	_ = rdb.SRem(rctx, shieldRedisBanSetKey, ip).Err()
	ClearIPFlaggedAsBot(ctx, ip)
	return nil
}

// CheckUnverifiedVelocity tracks unverified (cookie-less) catalog/detail page
// views per IP and per /24 subnet in 5-minute Redis buckets to defeat proxy pools.
func CheckUnverifiedVelocity(ctx context.Context, ip string, cfg BotShieldConfig) (exceeded bool, reason string) {
	rdb := config.GetRedis()
	if rdb == nil {
		return false, ""
	}
	rctx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()

	ipKey := "vibocnc:shield:vel:ip:" + ip
	subnetKey := "vibocnc:shield:vel:sub:" + NormalizeIPSubnet(ip)

	pipe := rdb.Pipeline()
	ipCmd := pipe.Incr(rctx, ipKey)
	pipe.Expire(rctx, ipKey, 5*time.Minute)
	subCmd := pipe.Incr(rctx, subnetKey)
	pipe.Expire(rctx, subnetKey, 5*time.Minute)
	_, err := pipe.Exec(rctx)
	if err != nil {
		return false, ""
	}

	if ipCmd.Val() > int64(cfg.IPLimitPer5Min) {
		return true, fmt.Sprintf("ip_burst_%d", ipCmd.Val())
	}
	if subCmd.Val() > 400 {
		// Extreme /24 flood (e.g. 222.141.5.* sending 3,800+ req/5m) -> auto hard-ban subnet for 2 hours
		sub := NormalizeIPSubnet(ip)
		if sub != "unknown" {
			_ = rdb.Set(rctx, shieldRedisBurstBanPrefix+sub, fmt.Sprintf("extreme_subnet_burst_%d", subCmd.Val()), 2*time.Hour).Err()
		}
		return true, fmt.Sprintf("extreme_subnet_burst_%d", subCmd.Val())
	}
	if subCmd.Val() > int64(cfg.SubnetLimitPer5Min) {
		return true, fmt.Sprintf("subnet_burst_%d", subCmd.Val())
	}
	return false, ""
}

type ShieldEvent struct {
	Timestamp string `json:"timestamp"`
	Action    string `json:"action"`
	IP        string `json:"ip"`
	Path      string `json:"path"`
	Reason    string `json:"reason"`
	UA        string `json:"ua"`
}

func RecordShieldStat(metric string, botName string, event *ShieldEvent) {
	rdb := config.GetRedis()
	if rdb == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		defer cancel()
		pipe := rdb.Pipeline()
		if metric != "" {
			pipe.HIncrBy(ctx, shieldRedisStatsKey, metric, 1)
		}
		if botName != "" {
			pipe.HIncrBy(ctx, shieldRedisBotsKey, botName, 1)
		}
		if event != nil {
			ev := *event
			if len(ev.UA) > 140 {
				ev.UA = ev.UA[:140]
			}
			if raw, err := json.Marshal(ev); err == nil {
				pipe.LPush(ctx, shieldRedisEventsKey, raw)
				pipe.LTrim(ctx, shieldRedisEventsKey, 0, 59)
			}
		}
		_, _ = pipe.Exec(ctx)
	}()
}

type ShieldDecision struct {
	Action     string `json:"action"` // allow | verified_bot | challenge_pow | block_fake_bot | block_banned
	Reason     string `json:"reason,omitempty"`
	BotName    string `json:"bot_name,omitempty"`
	Difficulty int    `json:"difficulty,omitempty"`
}

// IsCoreSEOCrawler reports whether a CIDR-verified crawler belongs to core global
// search/AI engines (Google, Bing, Apple, OpenAI, Perplexity) that stay HTTP 200
// even under mandatory full-site PoW mode. All other crawlers (Baidu, Bytespider,
// Meta-webindexer, Amazonbot, Yandex, China/bulk crawlers, SoftAllowAI) are forced
// onto the SHA-256 PoW challenge page when require_pow_all=true.
func IsCoreSEOCrawler(botName string) bool {
	switch botName {
	case "Googlebot", "Bingbot", "Applebot", "OpenAI-GEO", "Perplexity-GEO":
		return true
	}
	return false
}

// EvaluatePageRequest evaluates an incoming Next.js page/RSC request without
// relying on Cloudflare WAF.
func EvaluatePageRequest(ctx context.Context, ip, ua, path, query, referer, secFetchMode, secFetchSite, secChUA, acceptLang, shieldCookie string, isRSC bool) ShieldDecision {
	cfg := GetBotShieldConfig()
	if !cfg.Enabled || !IsPublicIP(ip) {
		return ShieldDecision{Action: "allow", Reason: "bypass"}
	}

	// 0. Trusted admin-whitelisted IPs -> immediate 0ms allow
	if IsIPWhitelisted(ip) {
		return ShieldDecision{Action: "allow", Reason: "whitelisted"}
	}

	// 1. Banned IPs (honeypot traps or manual bans) -> immediate 403
	if banned, reason := IsIPBanned(ctx, ip); banned {
		RecordShieldStat("blocked_banned", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "block_banned",
			IP:        ip,
			Path:      path,
			Reason:    reason,
			UA:        ua,
		})
		return ShieldDecision{Action: "block_banned", Reason: reason}
	}

	// 2a. Built-in China crawler CIDRs (Baidu 113.24.225.*/116.179.*/220.181.*, ByteDance 111.225.*):
	//     Under mandatory full-site PoW mode, force them onto the PoW challenge page so neither
	//     their HTTP fetcher nor their Stage-2 Chrome/99 JS renderer (222.141.5.*) ever sees page
	//     HTML or fires Microsoft Clarity! When require_pow_all=false, allow them normally.
	if cfg.VerifyCrawlers {
		if parsedIP := net.ParseIP(strings.TrimSpace(ip)); parsedIP != nil {
			for group, nets := range builtinChinaCrawlerCIDRs {
				for _, n := range nets {
					if n.Contains(parsedIP) {
						botLabel := "China-AI-" + group
						if cfg.PowEnabled && cfg.RequirePowAll {
							MarkIPFlaggedAsBot(ctx, ip, "china_crawler_pow_gate_"+group)
							RecordShieldStat("pow_challenged", "", &ShieldEvent{
								Timestamp: time.Now().UTC().Format(time.RFC3339),
								Action:    "challenge_pow",
								IP:        ip,
								Path:      path,
								Reason:    "china_crawler_pow_gate_" + group,
								UA:        ua,
							})
							return ShieldDecision{Action: "challenge_pow", BotName: botLabel, Reason: "china_crawler_pow_gate_" + group, Difficulty: cfg.PowDifficulty}
						}
						RecordShieldStat("verified_bots_allowed", botLabel, nil)
						return ShieldDecision{Action: "verified_bot", BotName: botLabel, Reason: "china_ai_cidr"}
					}
				}
			}
		}
	}

	// 2b. Known SEO & LLM/GEO Crawler Identity Verification (ALWAYS checked before PoW & CIDR blocks!)
	if cfg.VerifyCrawlers {
		verdict, botName := VerifyCrawlerIdentity(ctx, ip, ua)
		switch verdict {
		case VerdictVerifiedBot:
			if cfg.PowEnabled && cfg.RequirePowAll && !IsCoreSEOCrawler(botName) {
				MarkIPFlaggedAsBot(ctx, ip, "crawler_pow_gate_"+botName)
				RecordShieldStat("pow_challenged", "", &ShieldEvent{
					Timestamp: time.Now().UTC().Format(time.RFC3339),
					Action:    "challenge_pow",
					IP:        ip,
					Path:      path,
					Reason:    "crawler_pow_gate_" + botName,
					UA:        ua,
				})
				return ShieldDecision{Action: "challenge_pow", BotName: botName, Reason: "crawler_pow_gate_" + botName, Difficulty: cfg.PowDifficulty}
			}
			RecordShieldStat("verified_bots_allowed", botName, nil)
			return ShieldDecision{Action: "verified_bot", BotName: botName, Reason: "official_verified"}
		case VerdictSoftAllowAI:
			if cfg.PowEnabled && cfg.RequirePowAll {
				MarkIPFlaggedAsBot(ctx, ip, "soft_bot_pow_gate_"+botName)
				RecordShieldStat("pow_challenged", "", &ShieldEvent{
					Timestamp: time.Now().UTC().Format(time.RFC3339),
					Action:    "challenge_pow",
					IP:        ip,
					Path:      path,
					Reason:    "soft_bot_pow_gate_" + botName,
					UA:        ua,
				})
				return ShieldDecision{Action: "challenge_pow", BotName: botName, Reason: "soft_bot_pow_gate_" + botName, Difficulty: cfg.PowDifficulty}
			}
			if exceeded, sReason := CheckSoftBotVelocity(ctx, ip, botName); exceeded {
				MarkIPFlaggedAsBot(ctx, ip, sReason)
				RecordShieldStat("pow_challenged", "", &ShieldEvent{
					Timestamp: time.Now().UTC().Format(time.RFC3339),
					Action:    "challenge_pow",
					IP:        ip,
					Path:      path,
					Reason:    sReason,
					UA:        ua,
				})
				return ShieldDecision{Action: "challenge_pow", BotName: botName, Reason: sReason, Difficulty: cfg.PowDifficulty}
			}
			RecordShieldStat("verified_bots_allowed", botName, nil)
			return ShieldDecision{Action: "verified_bot", BotName: botName, Reason: "soft_allow_geo"}
		case VerdictFakeCrawler:
			RecordShieldStat("blocked_fake_bots", "", &ShieldEvent{
				Timestamp: time.Now().UTC().Format(time.RFC3339),
				Action:    "block_fake_bot",
				IP:        ip,
				Path:      path,
				Reason:    "spoofed_" + botName,
				UA:        ua,
			})
			MarkIPFlaggedAsBot(ctx, ip, "spoofed_"+botName)
			MarkRecentAnalyticsBotByIP(ip)
			return ShieldDecision{Action: "block_fake_bot", BotName: botName, Reason: "spoofed_" + botName}
		}
	}

	// 2c. Known junk SEO scrapers & pinned scraper-pool UAs -> immediate 403 (zero PoW/SSR waste)
	if hardBlock, hbReason := IsHardBlockScraperUA(ua); hardBlock {
		MarkIPFlaggedAsBot(ctx, ip, hbReason)
		RecordShieldStat("blocked_banned", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "block_scraper_ua",
			IP:        ip,
			Path:      path,
			Reason:    hbReason,
			UA:        ua,
		})
		return ShieldDecision{Action: "block_banned", Reason: hbReason}
	}

	// 3a. Auto burst-banned /24 subnets (>400 unverified reqs in 5m) -> immediate 403
	if burstBanned, bReason := IsSubnetBurstBanned(ctx, ip); burstBanned {
		RecordShieldStat("blocked_banned", "", nil)
		return ShieldDecision{Action: "block_banned", Reason: bReason}
	}

	// 3b. Custom admin-blocked /24 CIDR subnets -> immediate 403 (checked AFTER verified SEO/AI crawlers!)
	if blocked, cidr, reason := IsIPInCustomBlockedCIDR(ip); blocked {
		RecordShieldStat("blocked_banned", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "block_subnet",
			IP:        ip,
			Path:      path,
			Reason:    cidr + ":" + reason,
			UA:        ua,
		})
		return ShieldDecision{Action: "block_banned", Reason: "blocked_subnet:" + cidr}
	}

	// 3c. Deep pagination guard (?page>=25):
	//     - Any unverified (cookie-less) request to ?page>=25 gets immediate 403 EVEN IF it forges
	//       Referer: https://vibocnc.com/... (a real human browsing 25+ pages already earned vibocnc_shield on page 1).
	//     - Even with a cookie, a cold direct jump (no internal referer) to ?page>=25 gets immediate 403.
	//     - Verified SEO/GEO bots already passed at Step 3, so Googlebot/Bingbot/Doubao/DeepSeek stay HTTP 200.
	pgNum := ParsePageQueryParam(query)
	lowRef := strings.ToLower(strings.TrimSpace(referer))
	isInternalRef := strings.Contains(lowRef, "vibocnc.com")
	hasValidCookie := VerifyShieldCookie(shieldCookie, ip, ua, cfg.PowCookieTTLMin)
	if pgNum >= 25 && (!hasValidCookie || !isInternalRef) {
		blockReason := fmt.Sprintf("direct_deep_page_%d", pgNum)
		if isInternalRef && !hasValidCookie {
			blockReason = fmt.Sprintf("forged_ref_deep_page_%d", pgNum)
		}
		MarkIPFlaggedAsBot(ctx, ip, blockReason)
		RecordShieldStat("blocked_banned", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "block_deep_page",
			IP:        ip,
			Path:      path + "?page=" + strconv.Itoa(pgNum),
			Reason:    blockReason,
			UA:        ua,
		})
		return ShieldDecision{Action: "block_banned", Reason: blockReason}
	}

	// 2. Valid HMAC-SHA256 PoW pass cookie -> 0ms allow
	//    (Placed after bans, verified bots, custom CIDR blocks, and ?page>=25 blocks,
	//     and headless browsers with SwiftShader/odd-width/missing hardware proof are rejected at /shield/verify!)
	if hasValidCookie {
		RecordVerifiedHumanIP(ip)
		return ShieldDecision{Action: "allow", Reason: "valid_cookie"}
	}

	if !cfg.PowEnabled {
		return ShieldDecision{Action: "allow", Reason: "pow_disabled"}
	}

	// 3d. Confirmed cloud headless scraper farm IP blocks -> require high-difficulty PoW (and excluded from UV)
	if IsConfirmedHeadlessFarmIP(ip) {
		MarkIPFlaggedAsBot(ctx, ip, "cloud_headless_farm")
		RecordShieldStat("pow_challenged", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "challenge_pow",
			IP:        ip,
			Path:      path,
			Reason:    "cloud_headless_farm",
			UA:        ua,
		})
		return ShieldDecision{Action: "challenge_pow", Reason: "cloud_headless_farm", Difficulty: 5}
	}

	// 3e. Auto-flagged /24 subnets (detected by Analytics UV-flood watcher) -> require SHA-256 PoW
	if autoFlagged, autoReason := IsSubnetAutoFlagged(ctx, ip); autoFlagged {
		RecordShieldStat("pow_challenged", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "challenge_pow",
			IP:        ip,
			Path:      path,
			Reason:    autoReason,
			UA:        ua,
		})
		return ShieldDecision{Action: "challenge_pow", Reason: autoReason, Difficulty: cfg.PowDifficulty}
	}

	// 4. Suspicious UA / ancient Chrome / missing browser fetch headers -> PoW challenge
	if suspicious, reason := DetectSuspiciousClientSignals(ua, secFetchMode, secFetchSite, secChUA, acceptLang, !isRSC); suspicious {
		RecordShieldStat("pow_challenged", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "challenge_pow",
			IP:        ip,
			Path:      path,
			Reason:    reason,
			UA:        ua,
		})
		MarkIPFlaggedAsBot(ctx, ip, reason)
		return ShieldDecision{Action: "challenge_pow", Reason: reason, Difficulty: cfg.PowDifficulty}
	}

	// 5. Deep catalog scraping (page >= 4 without shield cookie) -> high-difficulty PoW
	if pgNum >= 4 {
		MarkIPFlaggedAsBot(ctx, ip, fmt.Sprintf("deep_page_%d", pgNum))
		RecordShieldStat("pow_challenged", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "challenge_pow",
			IP:        ip,
			Path:      path + "?page=" + strconv.Itoa(pgNum),
			Reason:    fmt.Sprintf("deep_pagination_%d", pgNum),
			UA:        ua,
		})
		return ShieldDecision{Action: "challenge_pow", Reason: "deep_pagination", Difficulty: 5}
	}

	// 5b. Direct cookie-less RSC scrape bypass attempt (e.g. curl /products/SKU?_rsc=1 with no internal referer)
	if isRSC && !isInternalRef {
		MarkIPFlaggedAsBot(ctx, ip, "direct_rsc_no_cookie")
		RecordShieldStat("pow_challenged", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "challenge_pow",
			IP:        ip,
			Path:      path,
			Reason:    "direct_rsc_no_cookie",
			UA:        ua,
		})
		return ShieldDecision{Action: "challenge_pow", Reason: "direct_rsc_no_cookie", Difficulty: cfg.PowDifficulty}
	}

	// 6. Proxy-pool /24 subnet & IP burst detection on unverified catalog/product/search/article crawls.
	//    Document navigations use tight human-friendly thresholds (real humans only make 1 unverified
	//    doc nav before ShieldBeacon sets vibocnc_shield in ~80ms); RSC prefetches use a separate cap.
	if path == "/" || strings.HasPrefix(path, "/products") || strings.HasPrefix(path, "/categories") ||
		strings.HasPrefix(path, "/search") || strings.HasPrefix(path, "/blog") || strings.HasPrefix(path, "/news") ||
		strings.Contains(path, "/products/") || strings.Contains(path, "/categories/") {
		if isRSC {
			if exceeded, reason := CheckUnverifiedRSCVelocity(ctx, ip); exceeded {
				RecordShieldStat("pow_challenged", "", &ShieldEvent{
					Timestamp: time.Now().UTC().Format(time.RFC3339),
					Action:    "challenge_pow",
					IP:        ip,
					Path:      path,
					Reason:    reason,
					UA:        ua,
				})
				MarkIPFlaggedAsBot(ctx, ip, reason)
				return ShieldDecision{Action: "challenge_pow", Reason: reason, Difficulty: cfg.PowDifficulty}
			}
		} else {
			if exceeded, reason := CheckUnverifiedVelocity(ctx, ip, cfg); exceeded {
				RecordShieldStat("pow_challenged", "", &ShieldEvent{
					Timestamp: time.Now().UTC().Format(time.RFC3339),
					Action:    "challenge_pow",
					IP:        ip,
					Path:      path,
					Reason:    reason,
					UA:        ua,
				})
				MarkIPFlaggedAsBot(ctx, ip, reason)
				return ShieldDecision{Action: "challenge_pow", Reason: reason, Difficulty: cfg.PowDifficulty}
			}
		}
	}

	// 7. Mandatory PoW Gate (require_pow_all=true):
	//    Every non-verified-bot, non-whitelisted visitor without a valid vibocnc_shield cookie
	//    must complete SHA-256 PoW + browser hardware integrity check before loading any page.
	//    Eliminates 100% of rotating-IP proxy pools and cloud scraper first-visit bypasses!
	if cfg.RequirePowAll {
		RecordShieldStat("pow_challenged", "", &ShieldEvent{
			Timestamp: time.Now().UTC().Format(time.RFC3339),
			Action:    "challenge_pow",
			IP:        ip,
			Path:      path,
			Reason:    "mandatory_pow_gate",
			UA:        ua,
		})
		return ShieldDecision{Action: "challenge_pow", Reason: "mandatory_pow_gate", Difficulty: cfg.PowDifficulty}
	}

	return ShieldDecision{Action: "allow", Reason: "clean_first_visit"}
}

type BotShieldStatusResponse struct {
	Config             BotShieldConfig      `json:"config"`
	Stats              map[string]int64     `json:"stats"`
	VerifiedBots       map[string]int64     `json:"verified_bots"`
	CIDRCounts         map[string]int       `json:"cidr_counts"`
	CIDRUpdatedAt      string               `json:"cidr_updated_at"`
	BannedIPs          []BannedIPEntry      `json:"banned_ips"`
	CustomBlockedCIDRs []CustomCIDREntry    `json:"custom_blocked_cidrs"`
	WhitelistedIPs     []WhitelistedIPEntry `json:"whitelisted_ips"`
	AutoFlaggedSubnets []BannedIPEntry      `json:"auto_flagged_subnets"`
	RecentEvents       []ShieldEvent        `json:"recent_events"`
}

type BannedIPEntry struct {
	IP         string `json:"ip"`
	Reason     string `json:"reason"`
	TTLSeconds int64  `json:"ttl_seconds"`
}

func GetBotShieldStatus(ctx context.Context) BotShieldStatusResponse {
	resp := BotShieldStatusResponse{
		Config:             GetBotShieldConfig(),
		Stats:              map[string]int64{},
		VerifiedBots:       map[string]int64{},
		CIDRCounts:         map[string]int{},
		BannedIPs:          []BannedIPEntry{},
		CustomBlockedCIDRs: ListCustomBlockedCIDRs(ctx),
		WhitelistedIPs:     ListWhitelistedIPs(ctx),
		AutoFlaggedSubnets: ListAutoFlaggedSubnets(ctx),
		RecentEvents:       []ShieldEvent{},
	}

	verifiedCIDRs.RLock()
	for g, nets := range verifiedCIDRs.groups {
		resp.CIDRCounts[g] = len(nets)
	}
	if !verifiedCIDRs.updatedAt.IsZero() {
		resp.CIDRUpdatedAt = verifiedCIDRs.updatedAt.UTC().Format(time.RFC3339)
	}
	verifiedCIDRs.RUnlock()

	rdb := config.GetRedis()
	if rdb == nil {
		return resp
	}
	rctx, cancel := context.WithTimeout(ctx, 500*time.Millisecond)
	defer cancel()

	if statsMap, err := rdb.HGetAll(rctx, shieldRedisStatsKey).Result(); err == nil {
		for k, v := range statsMap {
			if n, perr := strconv.ParseInt(v, 10, 64); perr == nil {
				resp.Stats[k] = n
			}
		}
	}
	if botsMap, err := rdb.HGetAll(rctx, shieldRedisBotsKey).Result(); err == nil {
		for k, v := range botsMap {
			if n, perr := strconv.ParseInt(v, 10, 64); perr == nil {
				resp.VerifiedBots[k] = n
			}
		}
	}
	if rawEvents, err := rdb.LRange(rctx, shieldRedisEventsKey, 0, 29).Result(); err == nil {
		for _, item := range rawEvents {
			var ev ShieldEvent
			if json.Unmarshal([]byte(item), &ev) == nil {
				resp.RecentEvents = append(resp.RecentEvents, ev)
			}
		}
	}
	if bannedSet, err := rdb.SMembers(rctx, shieldRedisBanSetKey).Result(); err == nil {
		for _, ip := range bannedSet {
			reason, gerr := rdb.Get(rctx, shieldRedisBanPrefix+ip).Result()
			if gerr != nil || reason == "" {
				_ = rdb.SRem(rctx, shieldRedisBanSetKey, ip).Err()
				continue
			}
			ttl, _ := rdb.TTL(rctx, shieldRedisBanPrefix+ip).Result()
			resp.BannedIPs = append(resp.BannedIPs, BannedIPEntry{
				IP:         ip,
				Reason:     reason,
				TTLSeconds: int64(ttl.Seconds()),
			})
		}
	}
	return resp
}


// ============================================================================
// BotShield <-> Analytics Linkage (Prevents Crawlers From Inflating UV)
// ============================================================================

// MarkIPFlaggedAsBot remembers an IP that failed bot verification, triggered PoW
// without solving it, or was blocked as an API scraper (TTL 6h).
// Cleared immediately if a real human subsequently solves SHA-256 PoW.
func MarkIPFlaggedAsBot(ctx context.Context, ip, reason string) {
	rdb := config.GetRedis()
	ip = strings.TrimSpace(ip)
	if rdb == nil || ip == "" || !IsPublicIP(ip) {
		return
	}
	if reason == "" {
		reason = "flagged"
	}
	go func() {
		rctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		defer cancel()
		_ = rdb.Set(rctx, shieldRedisBotIPPrefix+ip, reason, 6*time.Hour).Err()
	}()
}

// ClearIPFlaggedAsBot clears the temporary bot flag once a real browser proves itself via SHA-256 PoW.
func ClearIPFlaggedAsBot(ctx context.Context, ip string) {
	rdb := config.GetRedis()
	ip = strings.TrimSpace(ip)
	if rdb == nil || ip == "" {
		return
	}
	rctx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
	defer cancel()
	_ = rdb.Del(rctx, shieldRedisBotIPPrefix+ip).Err()
}

// IsIPFlaggedAsBot reports whether BotShield recently flagged this IP as a bot/scraper.
func IsIPFlaggedAsBot(ctx context.Context, ip string) (bool, string) {
	rdb := config.GetRedis()
	ip = strings.TrimSpace(ip)
	if rdb == nil || ip == "" {
		return false, ""
	}
	rctx, cancel := context.WithTimeout(ctx, 120*time.Millisecond)
	val, err := rdb.Get(rctx, shieldRedisBotIPPrefix+ip).Result()
	cancel()
	if err == nil && val != "" {
		return true, val
	}
	return false, ""
}

// CheckVisitorIDFlood detects cookie-clearing headless scrapers trying to inflate
// unique visitors (UV) by generating many distinct random visitor_ids from one IP
// without ever earning a valid vibocnc_shield PoW cookie.
func CheckVisitorIDFlood(ctx context.Context, ip, visitorID string) bool {
	rdb := config.GetRedis()
	ip = strings.TrimSpace(ip)
	visitorID = strings.TrimSpace(visitorID)
	if rdb == nil || ip == "" || visitorID == "" || !IsPublicIP(ip) {
		return false
	}
	rctx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()
	key := shieldRedisVidPrefix + ip
	pipe := rdb.Pipeline()
	pipe.SAdd(rctx, key, visitorID)
	cardCmd := pipe.SCard(rctx, key)
	pipe.Expire(rctx, key, time.Hour)
	if _, err := pipe.Exec(rctx); err != nil {
		return false
	}
	return cardCmd.Val() > 6
}

// MarkRecentAnalyticsBotByIP retroactively flags recent sessions/events/visitor_logs
// from a confirmed honeypot or fake-crawler IP as is_bot = 1 so earlier hits in the
// last 24h cannot inflate Unique Visitors (UV).
func MarkRecentAnalyticsBotByIP(ip string) {
	ip = strings.TrimSpace(ip)
	if ip == "" || !IsPublicIP(ip) {
		return
	}
	go func() {
		db := config.GetDB()
		if db == nil {
			return
		}
		cutoff := time.Now().UTC().Add(-24 * time.Hour)
		_ = db.Exec("UPDATE analytics_sessions SET is_bot = 1 WHERE ip_address = ? AND last_seen_at >= ? AND is_bot = 0", ip, cutoff).Error
		_ = db.Exec("UPDATE analytics_events SET is_bot = 1 WHERE session_id IN (SELECT session_id FROM analytics_sessions WHERE ip_address = ? AND last_seen_at >= ?) AND is_bot = 0", ip, cutoff).Error
		_ = db.Exec("UPDATE visitor_logs SET is_bot = 1, bot_name = IF(bot_name = '', 'shield_retro_bot', bot_name) WHERE ip_address = ? AND created_at >= ? AND is_bot = 0", ip, cutoff).Error
	}()
}

// ClassifyBotWithShield is the unified bot classifier shared by AnalyticsMiddleware
// and Analytics V2 Collect. Any traffic identified as a crawler (verified SEO/AI bot,
// spoofed crawler, honeypot-banned IP, unsolved PoW scraper, ancient Chrome/missing
// browser headers, or visitor_id flooder) returns isBot=true so it is strictly
// excluded from Unique Visitors (UV).
func ClassifyBotWithShield(
	ctx context.Context,
	ip, ua, secFetchMode, secFetchSite, secChUA, acceptLang, shieldCookie, visitorID string,
	isBeacon bool,
) (isBot bool, botName string, dropSilently bool) {
	// 1. Standard UA bot detection always applies (even if a bot solves JS)
	if uaBot, uaName := DetectBot(ua); uaBot {
		// If also spoofed or banned, drop noisy beacon writes completely
		cfg := GetBotShieldConfig()
		if cfg.Enabled {
			if banned, bReason := IsIPBanned(ctx, ip); banned {
				return true, "shield_banned:" + bReason, true
			}
			if cfg.VerifyCrawlers {
				verdict, vName := VerifyCrawlerIdentity(ctx, ip, ua)
				if verdict == VerdictFakeCrawler {
					return true, "spoofed_" + vName, true
				}
				if verdict == VerdictVerifiedBot || verdict == VerdictSoftAllowAI {
					return true, vName, false
				}
			}
		}
		return true, uaName, false
	}

	cfg := GetBotShieldConfig()
	if !cfg.Enabled || !IsPublicIP(ip) {
		return false, "", false
	}

	// 1b. Trusted admin-whitelisted IP -> always count as real human
	if IsIPWhitelisted(ip) {
		return false, "", false
	}

	// 2. Honeypot / manual ban -> drop completely and exclude from UV
	if banned, reason := IsIPBanned(ctx, ip); banned {
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_banned:" + reason, true
	}

	// 2a. Custom admin-blocked /24 CIDR -> drop completely and exclude from UV
	if blocked, cidr, _ := IsIPInCustomBlockedCIDR(ip); blocked {
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_blocked_subnet:" + cidr, true
	}

	// 2b. Confirmed cloud headless Chromium farm IPs -> drop from UV even if they solved JS
	if IsConfirmedHeadlessFarmIP(ip) {
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_cloud_headless_farm", true
	}
	// 2c. Hard-blocked scraper UAs (Chrome/99.0.4844.51, Chrome/48, Chrome/101.0.4951.64, junk SEO bots) -> never count as human UV
	if hardBlock, hbReason := IsHardBlockScraperUA(ua); hardBlock {
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_" + hbReason, true
	}

	// 2d. Extreme burst-banned /24 subnets -> drop from UV immediately
	if burstBanned, bReason := IsSubnetBurstBanned(ctx, ip); burstBanned {
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_" + bReason, true
	}

	// 3. Valid vibocnc_shield HMAC PoW cookie -> verified real human browser!
	if VerifyShieldCookie(shieldCookie, ip, ua, cfg.PowCookieTTLMin) {
		RecordVerifiedHumanIP(ip)
		return false, "", false
	}

	// 3b. Built-in China AI live-browsing IP ranges (allowed for GEO, excluded from human UV!)
	if parsedIP := net.ParseIP(strings.TrimSpace(ip)); parsedIP != nil {
		for group, nets := range builtinChinaCrawlerCIDRs {
			for _, n := range nets {
				if n.Contains(parsedIP) {
					return true, "china_ai_" + group, false
				}
			}
		}
	}

	// 4. Official/Spoofed crawler check (catches crawlers not in DetectBot list)
	if cfg.VerifyCrawlers {
		verdict, vName := VerifyCrawlerIdentity(ctx, ip, ua)
		if verdict == VerdictFakeCrawler {
			RecordShieldStat("analytics_bots_excluded", "", nil)
			return true, "spoofed_" + vName, true
		}
		if verdict == VerdictVerifiedBot || verdict == VerdictSoftAllowAI {
			return true, vName, false
		}
	}

	// 5. Previously flagged by BotShield (unsolved PoW challenge or blocked API scraper)
	if flagged, reason := IsIPFlaggedAsBot(ctx, ip); flagged {
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_" + reason, false
	}

	// 5b. Auto-flagged /24 subnet (only applies to unverified cookie-less traffic; verified humans passed at step 3)
	if autoSub, reason := IsSubnetAutoFlagged(ctx, ip); autoSub {
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_" + reason, false
	}

	// 6. Spoofed old Chrome (<115), automation libraries, or missing modern browser headers
	if suspicious, reason := DetectSuspiciousClientSignals(ua, secFetchMode, secFetchSite, secChUA, acceptLang, !isBeacon); suspicious {
		MarkIPFlaggedAsBot(ctx, ip, reason)
		RecordShieldStat("analytics_bots_excluded", "", nil)
		return true, "shield_" + reason, false
	}

	// 7. Beacon-specific anti-UV-inflation checks (when no shield cookie yet)
	if isBeacon {
		// Under mandatory PoW mode, every genuine human already earned vibocnc_shield before
		// the page loaded. Any beacon arriving without a valid cookie is a direct/headless bot!
		if cfg.PowEnabled && cfg.RequirePowAll {
			RecordShieldStat("analytics_bots_excluded", "", nil)
			return true, "shield_no_mandatory_pow_cookie", true
		}
		sf := strings.ToLower(strings.TrimSpace(secFetchSite))
		if sf != "" && sf != "same-origin" && sf != "same-site" {
			RecordShieldStat("analytics_bots_excluded", "", nil)
			return true, "shield_cross_site_beacon", true
		}
		if sf == "" && strings.TrimSpace(acceptLang) == "" {
			RecordShieldStat("analytics_bots_excluded", "", nil)
			return true, "shield_headless_beacon", false
		}
		if CheckVisitorIDFlood(ctx, ip, visitorID) {
			MarkIPFlaggedAsBot(ctx, ip, "visitor_id_flood")
			RecordShieldStat("analytics_bots_excluded", "", nil)
			return true, "shield_visitor_id_flood", true
		}
	}

	return false, "", false
}
