package services

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"sort"
	"strings"
	"sync"
	"time"

	"fanuc-backend/config"
)

const (
	shieldRedisBlockedCIDRsKey   = "vibocnc:shield:blocked_cidrs"
	shieldRedisWhitelistKey      = "vibocnc:shield:whitelist_ips"
	shieldRedisVerifiedIPPrefix  = "vibocnc:shield:verified_ip:"
	shieldRedisAutoFlagSubPrefix = "vibocnc:shield:autoflag_sub:"
	shieldRedisAutoFlagSubSetKey = "vibocnc:shield:autoflag_subs"
	shieldRedisSubVidPrefix      = "vibocnc:shield:subvid:"
)

// CustomCIDREntry represents an admin-blocked /24 (or /16../32) subnet persisted in Redis.
type CustomCIDREntry struct {
	CIDR      string `json:"cidr"`
	Reason    string `json:"reason"`
	CreatedAt string `json:"created_at"`
}

// WhitelistedIPEntry represents a trusted IP that bypasses BotShield challenges and auto-bot flags.
type WhitelistedIPEntry struct {
	IP        string `json:"ip"`
	Note      string `json:"note"`
	CreatedAt string `json:"created_at"`
}

// IPShieldStatus summarizes live BotShield state for an IP shown in Analytics.
type IPShieldStatus struct {
	Status string `json:"status"` // whitelisted | banned | subnet_blocked | flagged | verified_human | normal
	Reason string `json:"reason,omitempty"`
}

type customCIDRCompiled struct {
	net   *net.IPNet
	entry CustomCIDREntry
}

var (
	customListMu       sync.RWMutex
	customBlockedCache []customCIDRCompiled
	whitelistCache     = map[string]WhitelistedIPEntry{}
	customListLoadedAt time.Time

	verifiedIPThrottleMu sync.Mutex
	verifiedIPThrottle   = map[string]time.Time{}
)

func ensureCustomListsLoaded() {
	customListMu.RLock()
	if time.Since(customListLoadedAt) < 10*time.Second && !customListLoadedAt.IsZero() {
		customListMu.RUnlock()
		return
	}
	customListMu.RUnlock()
	refreshCustomListsNow()
}

func refreshCustomListsNow() {
	rdb := config.GetRedis()
	if rdb == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()

	var compiled []customCIDRCompiled
	if rawCIDRs, err := rdb.HGetAll(ctx, shieldRedisBlockedCIDRsKey).Result(); err == nil {
		for cidrStr, val := range rawCIDRs {
			_, ipNet, perr := net.ParseCIDR(cidrStr)
			if perr != nil || ipNet == nil {
				continue
			}
			var entry CustomCIDREntry
			if json.Unmarshal([]byte(val), &entry) != nil {
				entry = CustomCIDREntry{CIDR: cidrStr, Reason: val}
			}
			if entry.CIDR == "" {
				entry.CIDR = cidrStr
			}
			compiled = append(compiled, customCIDRCompiled{net: ipNet, entry: entry})
		}
	}

	wl := make(map[string]WhitelistedIPEntry)
	if rawWL, err := rdb.HGetAll(ctx, shieldRedisWhitelistKey).Result(); err == nil {
		for ipStr, val := range rawWL {
			var entry WhitelistedIPEntry
			if json.Unmarshal([]byte(val), &entry) != nil {
				entry = WhitelistedIPEntry{IP: ipStr, Note: val}
			}
			if entry.IP == "" {
				entry.IP = ipStr
			}
			wl[ipStr] = entry
		}
	}

	customListMu.Lock()
	customBlockedCache = compiled
	whitelistCache = wl
	customListLoadedAt = time.Now()
	customListMu.Unlock()
}

// IsIPWhitelisted reports whether an IP is explicitly trusted by the admin.
func IsIPWhitelisted(rawIP string) bool {
	ip := strings.TrimSpace(rawIP)
	if ip == "" {
		return false
	}
	ensureCustomListsLoaded()
	customListMu.RLock()
	_, ok := whitelistCache[ip]
	customListMu.RUnlock()
	return ok
}

// IsIPInCustomBlockedCIDR reports whether an IP matches an admin-blocked subnet.
func IsIPInCustomBlockedCIDR(rawIP string) (bool, string, string) {
	ip := net.ParseIP(strings.TrimSpace(rawIP))
	if ip == nil {
		return false, "", ""
	}
	ensureCustomListsLoaded()
	customListMu.RLock()
	defer customListMu.RUnlock()
	for _, item := range customBlockedCache {
		if item.net.Contains(ip) {
			return true, item.entry.CIDR, item.entry.Reason
		}
	}
	return false, "", ""
}

// NormalizeAdminCIDR accepts either a CIDR (e.g. 43.173.160.0/24, prefix >= 16 for IPv4)
// or a single public IPv4 address (which is converted to its /24 subnet).
func NormalizeAdminCIDR(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", errors.New("CIDR or IP is required")
	}
	if !strings.Contains(s, "/") {
		ip := net.ParseIP(s)
		if ip == nil || !IsPublicIP(ip.String()) {
			return "", errors.New("valid public IPv4/IPv6 or CIDR required")
		}
		if v4 := ip.To4(); v4 != nil {
			return fmt.Sprintf("%d.%d.%d.0/24", v4[0], v4[1], v4[2]), nil
		}
		mask := net.CIDRMask(48, 128)
		return ip.Mask(mask).String() + "/48", nil
	}
	ip, ipNet, err := net.ParseCIDR(s)
	if err != nil || ipNet == nil || !IsPublicIP(ip.String()) {
		return "", errors.New("invalid public CIDR")
	}
	ones, bits := ipNet.Mask.Size()
	if bits == 32 && ones < 16 {
		return "", errors.New("IPv4 CIDR too broad (minimum /16)")
	}
	if bits == 128 && ones < 32 {
		return "", errors.New("IPv6 CIDR too broad (minimum /32)")
	}
	return ipNet.String(), nil
}

func AddCustomBlockedCIDR(ctx context.Context, rawCIDR, reason string) (string, error) {
	cidr, err := NormalizeAdminCIDR(rawCIDR)
	if err != nil {
		return "", err
	}
	rdb := config.GetRedis()
	if rdb == nil {
		return "", errors.New("redis unavailable")
	}
	reason = strings.TrimSpace(reason)
	if reason == "" {
		reason = "admin_blocked_subnet"
	}
	entry := CustomCIDREntry{
		CIDR:      cidr,
		Reason:    reason,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	raw, _ := json.Marshal(entry)
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := rdb.HSet(rctx, shieldRedisBlockedCIDRsKey, cidr, raw).Err(); err != nil {
		return "", err
	}
	refreshCustomListsNow()
	return cidr, nil
}

func RemoveCustomBlockedCIDR(ctx context.Context, rawCIDR string) error {
	rdb := config.GetRedis()
	if rdb == nil {
		return errors.New("redis unavailable")
	}
	cidr := strings.TrimSpace(rawCIDR)
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := rdb.HDel(rctx, shieldRedisBlockedCIDRsKey, cidr).Err(); err != nil {
		return err
	}
	// Also clear auto-flag if it matches
	_ = rdb.Del(rctx, shieldRedisAutoFlagSubPrefix+cidr).Err()
	_ = rdb.SRem(rctx, shieldRedisAutoFlagSubSetKey, cidr).Err()
	refreshCustomListsNow()
	return nil
}

func AddWhitelistedIP(ctx context.Context, rawIP, note string) (string, error) {
	ip := net.ParseIP(strings.TrimSpace(rawIP))
	if ip == nil {
		return "", errors.New("invalid IP address")
	}
	ipStr := ip.String()
	rdb := config.GetRedis()
	if rdb == nil {
		return "", errors.New("redis unavailable")
	}
	note = strings.TrimSpace(note)
	if note == "" {
		note = "trusted_human"
	}
	entry := WhitelistedIPEntry{
		IP:        ipStr,
		Note:      note,
		CreatedAt: time.Now().UTC().Format(time.RFC3339),
	}
	raw, _ := json.Marshal(entry)
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := rdb.HSet(rctx, shieldRedisWhitelistKey, ipStr, raw).Err(); err != nil {
		return "", err
	}
	_ = UnbanIP(ctx, ipStr)
	ClearIPFlaggedAsBot(ctx, ipStr)
	refreshCustomListsNow()
	return ipStr, nil
}

func RemoveWhitelistedIP(ctx context.Context, rawIP string) error {
	rdb := config.GetRedis()
	if rdb == nil {
		return errors.New("redis unavailable")
	}
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	if err := rdb.HDel(rctx, shieldRedisWhitelistKey, strings.TrimSpace(rawIP)).Err(); err != nil {
		return err
	}
	refreshCustomListsNow()
	return nil
}

func ListCustomBlockedCIDRs(ctx context.Context) []CustomCIDREntry {
	refreshCustomListsNow()
	customListMu.RLock()
	out := make([]CustomCIDREntry, 0, len(customBlockedCache))
	for _, item := range customBlockedCache {
		out = append(out, item.entry)
	}
	customListMu.RUnlock()
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out
}

func ListWhitelistedIPs(ctx context.Context) []WhitelistedIPEntry {
	refreshCustomListsNow()
	customListMu.RLock()
	out := make([]WhitelistedIPEntry, 0, len(whitelistCache))
	for _, entry := range whitelistCache {
		out = append(out, entry)
	}
	customListMu.RUnlock()
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt > out[j].CreatedAt })
	return out
}

// RecordVerifiedHumanIP marks an IP as having solved SHA-256 PoW (TTL 24h)
// so Visitor Log & Session Detail can display live cryptographic verification badges.
func RecordVerifiedHumanIP(rawIP string) {
	ip := strings.TrimSpace(rawIP)
	if ip == "" || !IsPublicIP(ip) {
		return
	}
	now := time.Now()
	verifiedIPThrottleMu.Lock()
	if exp, ok := verifiedIPThrottle[ip]; ok && now.Before(exp) {
		verifiedIPThrottleMu.Unlock()
		return
	}
	if len(verifiedIPThrottle) > 8000 {
		for k, v := range verifiedIPThrottle {
			if now.After(v) {
				delete(verifiedIPThrottle, k)
			}
		}
	}
	verifiedIPThrottle[ip] = now.Add(10 * time.Minute)
	verifiedIPThrottleMu.Unlock()

	rdb := config.GetRedis()
	if rdb == nil {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
		defer cancel()
		pipe := rdb.Pipeline()
		pipe.Set(ctx, shieldRedisVerifiedIPPrefix+ip, "1", 24*time.Hour)
		pipe.Del(ctx, shieldRedisBotIPPrefix+ip)
		_, _ = pipe.Exec(ctx)
	}()
}

// IsSubnetAutoFlagged checks if a /24 subnet was auto-flagged due to a burst of
// unverified zero-engagement direct visitor_ids (cloud/proxy headless farm pattern).
func IsSubnetAutoFlagged(ctx context.Context, ip string) (bool, string) {
	rdb := config.GetRedis()
	if rdb == nil || !IsPublicIP(ip) {
		return false, ""
	}
	subnet := NormalizeIPSubnet(ip)
	if subnet == "unknown" {
		return false, ""
	}
	rctx, cancel := context.WithTimeout(ctx, 120*time.Millisecond)
	val, err := rdb.Get(rctx, shieldRedisAutoFlagSubPrefix+subnet).Result()
	cancel()
	if err == nil && val != "" {
		return true, val
	}
	return false, ""
}

// TrackDirectUnverifiedSubnet watches for emerging headless farms rotating IPs
// inside a /24 subnet without ever solving the 80ms background ShieldBeacon PoW.
// When a /24 produces >= 12 distinct unverified Direct visitor_ids within 1 hour,
// it auto-flags that /24 for 6 hours (requiring PoW on pages & excluding unverified
// beacons from UV, while genuine humans who solve PoW still pass cleanly).
func TrackDirectUnverifiedSubnet(ctx context.Context, ip, visitorID string) bool {
	if !IsPublicIP(ip) || visitorID == "" || IsIPWhitelisted(ip) {
		return false
	}
	cfg := GetBotShieldConfig()
	if !cfg.Enabled {
		return false
	}
	rdb := config.GetRedis()
	if rdb == nil {
		return false
	}
	subnet := NormalizeIPSubnet(ip)
	if subnet == "unknown" {
		return false
	}
	rctx, cancel := context.WithTimeout(ctx, 150*time.Millisecond)
	defer cancel()

	key := shieldRedisSubVidPrefix + subnet
	pipe := rdb.Pipeline()
	pipe.SAdd(rctx, key, visitorID)
	cardCmd := pipe.SCard(rctx, key)
	pipe.Expire(rctx, key, time.Hour)
	if _, err := pipe.Exec(rctx); err != nil {
		return false
	}
	if cardCmd.Val() >= 12 {
		reason := fmt.Sprintf("auto_subnet_uv_flood_%d", cardCmd.Val())
		wasSet, _ := rdb.SetNX(rctx, shieldRedisAutoFlagSubPrefix+subnet, reason, 6*time.Hour).Result()
		_ = rdb.SAdd(rctx, shieldRedisAutoFlagSubSetKey, subnet).Err()
		if wasSet {
			RecordShieldStat("auto_subnets_flagged", "", &ShieldEvent{
				Timestamp: time.Now().UTC().Format(time.RFC3339),
				Action:    "auto_subnet_flag",
				IP:        subnet,
				Path:      "/analytics/collect",
				Reason:    reason,
				UA:        "headless_subnet_detector",
			})
		}
		return true
	}
	return false
}

func ListAutoFlaggedSubnets(ctx context.Context) []BannedIPEntry {
	rdb := config.GetRedis()
	out := []BannedIPEntry{}
	if rdb == nil {
		return out
	}
	rctx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	members, err := rdb.SMembers(rctx, shieldRedisAutoFlagSubSetKey).Result()
	if err != nil {
		return out
	}
	for _, sub := range members {
		reason, gerr := rdb.Get(rctx, shieldRedisAutoFlagSubPrefix+sub).Result()
		if gerr != nil || reason == "" {
			_ = rdb.SRem(rctx, shieldRedisAutoFlagSubSetKey, sub).Err()
			continue
		}
		ttl, _ := rdb.TTL(rctx, shieldRedisAutoFlagSubPrefix+sub).Result()
		out = append(out, BannedIPEntry{
			IP:         sub,
			Reason:     reason,
			TTLSeconds: int64(ttl.Seconds()),
		})
	}
	return out
}

// GetIPShieldStatuses batch-resolves live BotShield trust/block states for up to 100 IPs
// using a single Redis pipeline (<1ms) + in-memory CIDR/whitelist checks.
func GetIPShieldStatuses(ctx context.Context, rawIPs []string) map[string]IPShieldStatus {
	res := make(map[string]IPShieldStatus, len(rawIPs))
	unique := make([]string, 0, len(rawIPs))
	seen := make(map[string]struct{}, len(rawIPs))
	for _, raw := range rawIPs {
		ip := strings.TrimSpace(raw)
		if ip == "" {
			continue
		}
		if _, ok := seen[ip]; ok {
			continue
		}
		seen[ip] = struct{}{}
		unique = append(unique, ip)
		if len(unique) >= 100 {
			break
		}
	}
	if len(unique) == 0 {
		return res
	}

	ensureCustomListsLoaded()
	rdb := config.GetRedis()

	type pipeCmds struct {
		ban      string
		flagged  string
		verified string
		autoSub  string
	}
	redisResults := make(map[string]pipeCmds, len(unique))

	if rdb != nil {
		rctx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
		pipe := rdb.Pipeline()
		type handles struct {
			ban      interface{ Result() (string, error) }
			flagged  interface{ Result() (string, error) }
			verified interface{ Result() (string, error) }
			autoSub  interface{ Result() (string, error) }
		}
		hmap := make(map[string]handles, len(unique))
		for _, ip := range unique {
			sub := NormalizeIPSubnet(ip)
			hmap[ip] = handles{
				ban:      pipe.Get(rctx, shieldRedisBanPrefix+ip),
				flagged:  pipe.Get(rctx, shieldRedisBotIPPrefix+ip),
				verified: pipe.Get(rctx, shieldRedisVerifiedIPPrefix+ip),
				autoSub:  pipe.Get(rctx, shieldRedisAutoFlagSubPrefix+sub),
			}
		}
		_, _ = pipe.Exec(rctx)
		cancel()
		for ip, h := range hmap {
			var pc pipeCmds
			pc.ban, _ = h.ban.Result()
			pc.flagged, _ = h.flagged.Result()
			pc.verified, _ = h.verified.Result()
			pc.autoSub, _ = h.autoSub.Result()
			redisResults[ip] = pc
		}
	}

	for _, ip := range unique {
		if IsIPWhitelisted(ip) {
			res[ip] = IPShieldStatus{Status: "whitelisted", Reason: "trusted_whitelist"}
			continue
		}
		pc := redisResults[ip]
		if pc.ban != "" {
			res[ip] = IPShieldStatus{Status: "banned", Reason: pc.ban}
			continue
		}
		if blocked, cidr, reason := IsIPInCustomBlockedCIDR(ip); blocked {
			r := reason
			if r == "" {
				r = cidr
			}
			res[ip] = IPShieldStatus{Status: "subnet_blocked", Reason: cidr + " (" + r + ")"}
			continue
		}
		if IsConfirmedHeadlessFarmIP(ip) {
			res[ip] = IPShieldStatus{Status: "subnet_blocked", Reason: "cloud_headless_farm"}
			continue
		}
		if pc.flagged != "" {
			res[ip] = IPShieldStatus{Status: "flagged", Reason: pc.flagged}
			continue
		}
		if pc.autoSub != "" {
			res[ip] = IPShieldStatus{Status: "flagged", Reason: pc.autoSub}
			continue
		}
		if pc.verified == "1" {
			res[ip] = IPShieldStatus{Status: "verified_human", Reason: "sha256_pow_passed"}
			continue
		}
		res[ip] = IPShieldStatus{Status: "normal"}
	}
	return res
}

// ============================================================================
// Suspicious Cluster Scanner & Retroactive Hygiene Controls
// ============================================================================

type AnomalySubnetCluster struct {
	CIDR          string  `json:"cidr"`
	Sessions      int64   `json:"sessions"`
	Visitors      int64   `json:"visitors"`
	AvgPageviews  float64 `json:"avg_pageviews"`
	AvgDurationS  float64 `json:"avg_duration_s"`
	DirectRatio   float64 `json:"direct_ratio"`
	CountryCode   string  `json:"country_code"`
	Country       string  `json:"country"`
	TopOS         string  `json:"top_os"`
	TopScreen     int     `json:"top_screen"`
	SampleIP      string  `json:"sample_ip"`
	LastSeenAt    string  `json:"last_seen_at"`
	Risk          string  `json:"risk"` // high | medium
	AlreadyBanned bool    `json:"already_banned"`
}

type AnomalyFloodIP struct {
	IP          string `json:"ip"`
	CIDR        string `json:"cidr"`
	Sessions    int64  `json:"sessions"`
	Visitors    int64  `json:"visitors"`
	CountryCode string `json:"country_code"`
	Country     string `json:"country"`
	OS          string `json:"os"`
	Browser     string `json:"browser"`
	ScreenWidth int    `json:"screen_width"`
	LastSeenAt  string `json:"last_seen_at"`
}

type ShieldAnomaliesReport struct {
	ScannedDays               int                    `json:"scanned_days"`
	TotalSuspectSessions      int64                  `json:"total_suspect_sessions"`
	TotalSuspectVisitors      int64                  `json:"total_suspect_visitors"`
	SyntheticFingerprintCount int64                  `json:"synthetic_fingerprint_count"`
	Subnets                   []AnomalySubnetCluster `json:"subnets"`
	FloodIPs                  []AnomalyFloodIP       `json:"flood_ips"`
}

// ScanAnalyticsAnomalies inspects currently-counted human sessions (is_bot = 0) over the
// last N days to surface emerging headless farms, proxy /24 bursts, single-IP UV flooders,
// and synthetic viewports so the admin can 1-click block & scrub them.
func ScanAnalyticsAnomalies(ctx context.Context, days int) (*ShieldAnomaliesReport, error) {
	db := config.GetDB()
	if db == nil {
		return nil, errors.New("database unavailable")
	}
	if days < 1 || days > 90 {
		days = 7
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -days)

	report := &ShieldAnomaliesReport{
		ScannedDays: days,
		Subnets:     []AnomalySubnetCluster{},
		FloodIPs:    []AnomalyFloodIP{},
	}

	// 1. Suspicious IPv4 /24 clusters (multiple distinct UVs, low PV, 0 events, mostly Direct, short dwell)
	var subRows []struct {
		Prefix      string
		Sessions    int64
		Visitors    int64
		AvgPV       float64
		AvgDur      float64
		DirectRatio float64
		CountryCode string
		Country     string
		TopOS       string
		TopScreen   int
		SampleIP    string
		LastSeenAt  time.Time
	}
	err := db.Raw(`
		SELECT
			SUBSTRING_INDEX(ip_address, '.', 3) AS prefix,
			COUNT(*) AS sessions,
			COUNT(DISTINCT visitor_id) AS visitors,
			AVG(pageviews) AS avg_pv,
			AVG(LEAST(GREATEST(TIMESTAMPDIFF(SECOND, started_at, last_seen_at), 0), 3600)) AS avg_dur,
			AVG(CASE WHEN channel = 'Direct' THEN 1.0 ELSE 0.0 END) AS direct_ratio,
			MAX(country_code) AS country_code,
			MAX(country) AS country,
			MAX(os) AS top_os,
			MAX(screen_width) AS top_screen,
			MAX(ip_address) AS sample_ip,
			MAX(last_seen_at) AS last_seen_at
		FROM analytics_sessions
		WHERE is_bot = 0
		  AND started_at >= ?
		  AND ip_address LIKE '%.%.%.%'
		GROUP BY prefix
		HAVING COUNT(*) >= 3
		   AND COUNT(DISTINCT visitor_id) >= 3
		   AND SUM(events) = 0
		   AND AVG(pageviews) <= 1.35
		   AND AVG(CASE WHEN channel = 'Direct' THEN 1.0 ELSE 0.0 END) >= 0.65
		   AND AVG(LEAST(GREATEST(TIMESTAMPDIFF(SECOND, started_at, last_seen_at), 0), 3600)) <= 20
		ORDER BY sessions DESC
		LIMIT 20
	`, cutoff).Scan(&subRows).Error
	if err != nil {
		return nil, err
	}

	for _, r := range subRows {
		if IsIPWhitelisted(r.SampleIP) {
			continue
		}
		cidr := r.Prefix + ".0/24"
		alreadyBlocked, _, _ := IsIPInCustomBlockedCIDR(r.SampleIP)
		risk := "medium"
		if r.Sessions >= 6 || r.AvgDur <= 2 || r.TopScreen == 0 || r.TopScreen == 800 || (r.TopOS == "Android" && r.TopScreen == 430) {
			risk = "high"
		}
		report.Subnets = append(report.Subnets, AnomalySubnetCluster{
			CIDR:          cidr,
			Sessions:      r.Sessions,
			Visitors:      r.Visitors,
			AvgPageviews:  r.AvgPV,
			AvgDurationS:  r.AvgDur,
			DirectRatio:   r.DirectRatio,
			CountryCode:   r.CountryCode,
			Country:       r.Country,
			TopOS:         r.TopOS,
			TopScreen:     r.TopScreen,
			SampleIP:      r.SampleIP,
			LastSeenAt:    r.LastSeenAt.UTC().Format(time.RFC3339),
			Risk:          risk,
			AlreadyBanned: alreadyBlocked,
		})
		report.TotalSuspectSessions += r.Sessions
		report.TotalSuspectVisitors += r.Visitors
	}

	// 2. Single-IP multi-UV cookie-clearing flooders
	var ipRows []struct {
		IPAddress   string
		Sessions    int64
		Visitors    int64
		CountryCode string
		Country     string
		OS          string
		Browser     string
		ScreenWidth int
		LastSeenAt  time.Time
	}
	_ = db.Raw(`
		SELECT
			ip_address,
			COUNT(*) AS sessions,
			COUNT(DISTINCT visitor_id) AS visitors,
			MAX(country_code) AS country_code,
			MAX(country) AS country,
			MAX(os) AS os,
			MAX(browser) AS browser,
			MAX(screen_width) AS screen_width,
			MAX(last_seen_at) AS last_seen_at
		FROM analytics_sessions
		WHERE is_bot = 0
		  AND started_at >= ?
		  AND ip_address <> ''
		GROUP BY ip_address
		HAVING COUNT(DISTINCT visitor_id) >= 3
		   AND SUM(events) = 0
		   AND AVG(pageviews) <= 1.5
		ORDER BY visitors DESC, sessions DESC
		LIMIT 20
	`, cutoff).Scan(&ipRows).Error

	for _, r := range ipRows {
		if IsIPWhitelisted(r.IPAddress) {
			continue
		}
		report.FloodIPs = append(report.FloodIPs, AnomalyFloodIP{
			IP:          r.IPAddress,
			CIDR:        NormalizeIPSubnet(r.IPAddress),
			Sessions:    r.Sessions,
			Visitors:    r.Visitors,
			CountryCode: r.CountryCode,
			Country:     r.Country,
			OS:          r.OS,
			Browser:     r.Browser,
			ScreenWidth: r.ScreenWidth,
			LastSeenAt:  r.LastSeenAt.UTC().Format(time.RFC3339),
		})
	}

	// 3. Remaining synthetic headless fingerprints in is_bot = 0
	var synthCount int64
	_ = db.Raw(`
		SELECT COUNT(*) FROM analytics_sessions
		WHERE is_bot = 0
		  AND started_at >= ?
		  AND (
			screen_width IN (0, 800)
			OR (os = 'Android' AND screen_width = 430)
			OR (device = 'desktop' AND channel = 'Direct' AND screen_width BETWEEN 1201 AND 1399 AND screen_width NOT IN (1280, 1344, 1360, 1366))
			OR (os = 'macOS' AND browser = 'Chrome' AND screen_width = 1366 AND channel = 'Direct' AND pageviews = 1 AND events = 0)
			OR (os = 'Linux' AND device = 'desktop' AND screen_width IN (1280, 1920) AND channel = 'Direct' AND pageviews = 1 AND events = 0)
		  )
	`, cutoff).Scan(&synthCount).Error
	report.SyntheticFingerprintCount = synthCount
	if report.TotalSuspectSessions == 0 && synthCount > 0 {
		report.TotalSuspectSessions = synthCount
		report.TotalSuspectVisitors = synthCount
	}

	return report, nil
}

// ipv4CIDRRange returns inclusive uint32 bounds for an IPv4 CIDR so MySQL can match
// with INET_ATON(ip_address) BETWEEN start AND end cleanly across any /16../32 mask.
func ipv4CIDRRange(cidr string) (uint32, uint32, bool) {
	_, ipNet, err := net.ParseCIDR(strings.TrimSpace(cidr))
	if err != nil || ipNet == nil {
		return 0, 0, false
	}
	v4 := ipNet.IP.To4()
	if v4 == nil || len(ipNet.Mask) != 4 {
		return 0, 0, false
	}
	start := binary.BigEndian.Uint32(v4)
	mask := binary.BigEndian.Uint32(ipNet.Mask)
	network := start & mask
	broadcast := network | ^mask
	return network, broadcast, true
}

type MarkBotRequest struct {
	SessionID string `json:"session_id"`
	IP        string `json:"ip"`
	CIDR      string `json:"cidr"`
	BanIP     bool   `json:"ban_ip"`
	BanSubnet bool   `json:"ban_subnet"`
	BanHours  int    `json:"ban_hours"`
	Reason    string `json:"reason"`
	Days      int    `json:"days"`
}

type MarkBotResult struct {
	SessionsMarked int64  `json:"sessions_marked"`
	EventsMarked   int64  `json:"events_marked"`
	LogsMarked     int64  `json:"logs_marked"`
	BannedIP       string `json:"banned_ip,omitempty"`
	BlockedCIDR    string `json:"blocked_cidr,omitempty"`
}

// MarkAnalyticsBotAction performs a closed-loop Admin action: marks matching sessions/events/logs
// as is_bot = 1, optionally bans the IP or blocks its /24 CIDR in BotShield, and returns exact counts.
func MarkAnalyticsBotAction(ctx context.Context, req MarkBotRequest) (*MarkBotResult, error) {
	db := config.GetDB()
	if db == nil {
		return nil, errors.New("database unavailable")
	}
	ip := strings.TrimSpace(req.IP)
	sid := strings.TrimSpace(req.SessionID)
	cidr := strings.TrimSpace(req.CIDR)
	if ip == "" && sid == "" && cidr == "" {
		return nil, errors.New("session_id, ip, or cidr is required")
	}

	// Resolve IP from session if only session_id was supplied
	if ip == "" && sid != "" {
		_ = db.Raw("SELECT ip_address FROM analytics_sessions WHERE session_id = ? LIMIT 1", sid).Scan(&ip).Error
		ip = strings.TrimSpace(ip)
	}

	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		reason = "admin_analytics_mark_bot"
	}
	days := req.Days
	if days <= 0 || days > 365 {
		days = 90
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -days)

	out := &MarkBotResult{}

	// 1. Retroactively scrub analytics_sessions, analytics_events, and visitor_logs first
	//    (runs before BanIP's async goroutine so affected row counts are exact and lock-free)
	targetCIDR := cidr
	if req.BanSubnet {
		if targetCIDR == "" {
			targetCIDR = ip
		}
		if normalized, err := NormalizeAdminCIDR(targetCIDR); err == nil {
			targetCIDR = normalized
		}
	}

	if targetCIDR != "" {
		if startIP, endIP, ok := ipv4CIDRRange(targetCIDR); ok {
			resS := db.Exec(`
				UPDATE analytics_sessions
				SET is_bot = 1
				WHERE is_bot = 0
				  AND started_at >= ?
				  AND ip_address LIKE '%.%.%.%'
				  AND INET_ATON(ip_address) BETWEEN ? AND ?
			`, cutoff, startIP, endIP)
			out.SessionsMarked += resS.RowsAffected

			resE := db.Exec(`
				UPDATE analytics_events e
				JOIN analytics_sessions s ON s.session_id = e.session_id
				SET e.is_bot = 1
				WHERE e.is_bot = 0
				  AND s.is_bot = 1
				  AND s.started_at >= ?
				  AND s.ip_address LIKE '%.%.%.%'
				  AND INET_ATON(s.ip_address) BETWEEN ? AND ?
			`, cutoff, startIP, endIP)
			out.EventsMarked += resE.RowsAffected

			resL := db.Exec(`
				UPDATE visitor_logs
				SET is_bot = 1, bot_name = IF(bot_name = '', 'shield_blocked_subnet', bot_name)
				WHERE is_bot = 0
				  AND created_at >= ?
				  AND ip_address LIKE '%.%.%.%'
				  AND INET_ATON(ip_address) BETWEEN ? AND ?
			`, time.Now().UTC().AddDate(0, 0, -14), startIP, endIP)
			out.LogsMarked += resL.RowsAffected
		}
	} else if ip != "" {
		resS := db.Exec("UPDATE analytics_sessions SET is_bot = 1 WHERE ip_address = ? AND started_at >= ? AND is_bot = 0", ip, cutoff)
		out.SessionsMarked += resS.RowsAffected

		resE := db.Exec(`
			UPDATE analytics_events e
			JOIN analytics_sessions s ON s.session_id = e.session_id
			SET e.is_bot = 1
			WHERE s.ip_address = ? AND s.started_at >= ? AND e.is_bot = 0
		`, ip, cutoff)
		out.EventsMarked += resE.RowsAffected

		resL := db.Exec("UPDATE visitor_logs SET is_bot = 1, bot_name = IF(bot_name = '', 'shield_admin_bot', bot_name) WHERE ip_address = ? AND created_at >= ? AND is_bot = 0", ip, time.Now().UTC().AddDate(0, 0, -14))
		out.LogsMarked += resL.RowsAffected
	} else if sid != "" {
		resS := db.Exec("UPDATE analytics_sessions SET is_bot = 1 WHERE session_id = ? AND is_bot = 0", sid)
		out.SessionsMarked += resS.RowsAffected
		resE := db.Exec("UPDATE analytics_events SET is_bot = 1 WHERE session_id = ? AND is_bot = 0", sid)
		out.EventsMarked += resE.RowsAffected
	}

	// 2. Apply BotShield enforcement (IP ban and/or /24 CIDR block)
	if req.BanSubnet {
		target := cidr
		if target == "" {
			target = ip
		}
		if normalized, err := AddCustomBlockedCIDR(ctx, target, reason); err == nil {
			out.BlockedCIDR = normalized
			RecordShieldStat("blocked_banned", "", &ShieldEvent{
				Timestamp: time.Now().UTC().Format(time.RFC3339),
				Action:    "block_subnet",
				IP:        normalized,
				Path:      "/admin/analytics",
				Reason:    reason,
				UA:        "admin_action",
			})
		}
	}
	if req.BanIP && ip != "" && IsPublicIP(ip) {
		hours := req.BanHours
		if hours <= 0 || hours > 168 {
			hours = 24
		}
		_ = RemoveWhitelistedIP(ctx, ip)
		if err := BanIP(ctx, ip, reason, time.Duration(hours)*time.Hour); err == nil {
			out.BannedIP = ip
		}
	}

	if out.SessionsMarked > 0 {
		RecordShieldStat("analytics_bots_excluded", "", nil)
	}
	return out, nil
}

type MarkHumanRequest struct {
	SessionID string `json:"session_id"`
	IP        string `json:"ip"`
	Unban     bool   `json:"unban"`
	Whitelist bool   `json:"whitelist"`
	Note      string `json:"note"`
}

type MarkHumanResult struct {
	SessionsRestored int64  `json:"sessions_restored"`
	EventsRestored   int64  `json:"events_restored"`
	WhitelistedIP    string `json:"whitelisted_ip,omitempty"`
}

// MarkAnalyticsHumanAction reverses a false positive: restores is_bot = 0 on the session/IP,
// unbans the IP, clears auto-flags, and optionally whitelists the IP permanently in Redis.
func MarkAnalyticsHumanAction(ctx context.Context, req MarkHumanRequest) (*MarkHumanResult, error) {
	db := config.GetDB()
	if db == nil {
		return nil, errors.New("database unavailable")
	}
	ip := strings.TrimSpace(req.IP)
	sid := strings.TrimSpace(req.SessionID)
	if ip == "" && sid == "" {
		return nil, errors.New("session_id or ip is required")
	}
	if ip == "" && sid != "" {
		_ = db.Raw("SELECT ip_address FROM analytics_sessions WHERE session_id = ? LIMIT 1", sid).Scan(&ip).Error
		ip = strings.TrimSpace(ip)
	}

	out := &MarkHumanResult{}
	if sid != "" {
		resS := db.Exec("UPDATE analytics_sessions SET is_bot = 0 WHERE session_id = ? AND is_bot = 1", sid)
		out.SessionsRestored += resS.RowsAffected
		resE := db.Exec("UPDATE analytics_events SET is_bot = 0 WHERE session_id = ? AND is_bot = 1", sid)
		out.EventsRestored += resE.RowsAffected
	}
	if ip != "" {
		cutoff := time.Now().UTC().AddDate(0, 0, -7)
		resS := db.Exec("UPDATE analytics_sessions SET is_bot = 0 WHERE ip_address = ? AND started_at >= ? AND is_bot = 1", ip, cutoff)
		out.SessionsRestored += resS.RowsAffected
		resE := db.Exec(`
			UPDATE analytics_events e
			JOIN analytics_sessions s ON s.session_id = e.session_id
			SET e.is_bot = 0
			WHERE s.ip_address = ? AND s.started_at >= ? AND e.is_bot = 1
		`, ip, cutoff)
		out.EventsRestored += resE.RowsAffected

		if req.Unban || req.Whitelist {
			_ = UnbanIP(ctx, ip)
			ClearIPFlaggedAsBot(ctx, ip)
			if rdb := config.GetRedis(); rdb != nil {
				sub := NormalizeIPSubnet(ip)
				rctx, cancel := context.WithTimeout(ctx, 200*time.Millisecond)
				_ = rdb.Del(rctx, shieldRedisAutoFlagSubPrefix+sub).Err()
				_ = rdb.SRem(rctx, shieldRedisAutoFlagSubSetKey, sub).Err()
				cancel()
			}
		}
		if req.Whitelist && IsPublicIP(ip) {
			if wl, err := AddWhitelistedIP(ctx, ip, req.Note); err == nil {
				out.WhitelistedIP = wl
			}
		}
	}
	return out, nil
}

type CleanHistoryResult struct {
	Days               int   `json:"days"`
	SessionsCleaned    int64 `json:"sessions_cleaned"`
	EventsCleaned      int64 `json:"events_cleaned"`
	VisitorLogsCleaned int64 `json:"visitor_logs_cleaned"`
}

// CleanHistoricalBotAnalytics performs an idempotent 1-click historical hygiene sweep:
// marks sessions from banned IPs, custom blocked CIDRs, SG headless farms, and synthetic
// headless fingerprints as is_bot = 1 while strictly honoring admin-whitelisted IPs.
func CleanHistoricalBotAnalytics(ctx context.Context, days int) (*CleanHistoryResult, error) {
	db := config.GetDB()
	if db == nil {
		return nil, errors.New("database unavailable")
	}
	if days <= 0 || days > 90 {
		days = 30
	}
	cutoff := time.Now().UTC().AddDate(0, 0, -days)
	out := &CleanHistoryResult{Days: days}

	// Build whitelist exclusion list
	wlEntries := ListWhitelistedIPs(ctx)
	wlIPs := make([]string, 0, len(wlEntries))
	for _, e := range wlEntries {
		wlIPs = append(wlIPs, e.IP)
	}
	wlClause := ""
	wlArgs := []interface{}{}
	if len(wlIPs) > 0 {
		wlClause = " AND ip_address NOT IN ?"
		wlArgs = append(wlArgs, wlIPs)
	}

	// 1. Clean synthetic headless fingerprints
	args1 := append([]interface{}{cutoff}, wlArgs...)
	res1 := db.Exec(`
		UPDATE analytics_sessions
		SET is_bot = 1
		WHERE is_bot = 0
		  AND started_at >= ?
		  AND (
			screen_width IN (0, 800)
			OR (os = 'Android' AND screen_width = 430)
			OR (device = 'desktop' AND channel = 'Direct' AND screen_width BETWEEN 1201 AND 1399 AND screen_width NOT IN (1280, 1344, 1360, 1366))
			OR (os = 'macOS' AND browser = 'Chrome' AND screen_width = 1366 AND channel = 'Direct' AND pageviews = 1 AND events = 0)
			OR (os = 'Linux' AND device = 'desktop' AND screen_width IN (1280, 1920) AND channel = 'Direct' AND pageviews = 1 AND events = 0)
		  )`+wlClause, args1...)
	out.SessionsCleaned += res1.RowsAffected

	// 2. Clean built-in SG headless farm CIDRs + custom admin-blocked CIDRs
	allCIDRs := make([]string, 0, len(confirmedHeadlessFarmCIDRs)+8)
	for _, n := range confirmedHeadlessFarmCIDRs {
		allCIDRs = append(allCIDRs, n.String())
	}
	for _, c := range ListCustomBlockedCIDRs(ctx) {
		allCIDRs = append(allCIDRs, c.CIDR)
	}
	for _, cidr := range allCIDRs {
		if startIP, endIP, ok := ipv4CIDRRange(cidr); ok {
			argsC := append([]interface{}{cutoff, startIP, endIP}, wlArgs...)
			resC := db.Exec(`
				UPDATE analytics_sessions
				SET is_bot = 1
				WHERE is_bot = 0
				  AND started_at >= ?
				  AND ip_address LIKE '%.%.%.%'
				  AND INET_ATON(ip_address) BETWEEN ? AND ?`+wlClause, argsC...)
			out.SessionsCleaned += resC.RowsAffected
		}
	}

	// 3. Clean currently banned IPs
	status := GetBotShieldStatus(ctx)
	if len(status.BannedIPs) > 0 {
		banned := make([]string, 0, len(status.BannedIPs))
		for _, b := range status.BannedIPs {
			if !IsIPWhitelisted(b.IP) {
				banned = append(banned, b.IP)
			}
		}
		if len(banned) > 0 {
			resB := db.Exec("UPDATE analytics_sessions SET is_bot = 1 WHERE is_bot = 0 AND started_at >= ? AND ip_address IN ?", cutoff, banned)
			out.SessionsCleaned += resB.RowsAffected
		}
	}

	// 4. Sync analytics_events where parent session is now marked bot
	resEv := db.Exec(`
		UPDATE analytics_events e
		JOIN analytics_sessions s ON s.session_id = e.session_id
		SET e.is_bot = 1
		WHERE e.is_bot = 0 AND s.is_bot = 1 AND e.created_at >= ?
	`, cutoff)
	out.EventsCleaned = resEv.RowsAffected

	// 5. Clean leaked AI/search/scraper bots in last 7 days of visitor_logs
	logCutoff := time.Now().UTC().AddDate(0, 0, -7)
	resLog := db.Exec(`
		UPDATE visitor_logs
		SET is_bot = 1, bot_name = IF(bot_name = '', 'shield_history_clean', bot_name)
		WHERE is_bot = 0
		  AND created_at >= ?
		  AND (
			user_agent LIKE '%Cloudflare-AI%'
			OR user_agent LIKE '%GPTBot%'
			OR user_agent LIKE '%OAI-SearchBot%'
			OR user_agent LIKE '%ChatGPT-User%'
			OR user_agent LIKE '%Perplexity%'
			OR user_agent LIKE '%ClaudeBot%'
			OR user_agent LIKE '%Bytespider%'
			OR user_agent LIKE '%DeepSeek%'
			OR user_agent LIKE '%Chrome/99.0.4844.51%'
			OR user_agent LIKE '%Chrome/48.0.2564.116%'
			OR user_agent LIKE '%Chrome/101.0.4951.64%'
			OR user_agent LIKE '%SERankingBacklinksBot%'
			OR user_agent LIKE '%HeadlessChrome%'
		  )
	`, logCutoff)
	out.VisitorLogsCleaned = resLog.RowsAffected

	return out, nil
}
