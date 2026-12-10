package middleware

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fanuc-backend/config"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

type adminCacheWriter struct {
	gin.ResponseWriter
	body bytes.Buffer
}

func (w *adminCacheWriter) Write(b []byte) (int, error) {
	w.body.Write(b)
	return w.ResponseWriter.Write(b)
}

type adminInflight struct {
	wg   sync.WaitGroup
	body []byte
	ok   bool
}

var (
	adminInflightMu sync.Mutex
	adminInflights  = make(map[string]*adminInflight)
)

// SecurityHeadersMiddleware adds defensive HTTP headers on API JSON responses.
func SecurityHeadersMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "DENY")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Next()
	}
}

func adminCacheKey(prefix, rawURL string) string {
	sum := sha256.Sum256([]byte(rawURL))
	return prefix + hex.EncodeToString(sum[:12])
}

// CacheAdminGET caches expensive authenticated admin GET endpoints in Redis
// with singleflight deduplication. Pass ?refresh=1 to bypass cache.
func CacheAdminGET(ttl time.Duration, keyPrefix string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Method != http.MethodGet || c.Query("refresh") == "1" {
			c.Next()
			return
		}
		rdb := config.GetRedis()
		if rdb == nil {
			c.Next()
			return
		}

		key := adminCacheKey(keyPrefix, c.Request.URL.RequestURI())
		ctx, cancel := context.WithTimeout(c.Request.Context(), 150*time.Millisecond)
		cached, err := rdb.Get(ctx, key).Bytes()
		cancel()
		if err == nil && len(cached) > 0 {
			c.Header("X-Admin-Cache", "HIT")
			c.Data(http.StatusOK, "application/json; charset=utf-8", cached)
			c.Abort()
			return
		}

		// Coalesce concurrent identical cache misses
		adminInflightMu.Lock()
		if call, ok := adminInflights[key]; ok {
			adminInflightMu.Unlock()
			call.wg.Wait()
			if call.ok && len(call.body) > 0 {
				c.Header("X-Admin-Cache", "COALESCED")
				c.Data(http.StatusOK, "application/json; charset=utf-8", call.body)
				c.Abort()
				return
			}
			c.Next()
			return
		}
		call := &adminInflight{}
		call.wg.Add(1)
		adminInflights[key] = call
		adminInflightMu.Unlock()

		bw := &adminCacheWriter{ResponseWriter: c.Writer}
		c.Writer = bw
		c.Header("X-Admin-Cache", "MISS")
		c.Next()

		status := bw.Status()
		if status == http.StatusOK && bw.body.Len() > 0 && bw.body.Len() <= 4*1024*1024 {
			payload := append([]byte(nil), bw.body.Bytes()...)
			call.body = payload
			call.ok = true
			go func(k string, data []byte, d time.Duration) {
				sctx, scancel := context.WithTimeout(context.Background(), 500*time.Millisecond)
				defer scancel()
				_ = rdb.Set(sctx, k, data, d).Err()
			}(key, payload, ttl)
		}
		call.wg.Done()

		adminInflightMu.Lock()
		delete(adminInflights, key)
		adminInflightMu.Unlock()
	}
}

// InvalidateAdminCachePrefixes removes Redis keys matching prefixes via non-blocking SCAN + UNLINK.
func InvalidateAdminCachePrefixes(prefixes ...string) {
	rdb := config.GetRedis()
	if rdb == nil || len(prefixes) == 0 {
		return
	}
	go func(list []string) {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		for _, prefix := range list {
			if strings.TrimSpace(prefix) == "" {
				continue
			}
			var cursor uint64
			for {
				keys, next, err := rdb.Scan(ctx, cursor, prefix+"*", 200).Result()
				if err != nil {
					break
				}
				if len(keys) > 0 {
					_ = rdb.Unlink(ctx, keys...).Err()
				}
				cursor = next
				if cursor == 0 {
					break
				}
			}
		}
	}(prefixes)
}

// AutoInvalidateAdminCache flushes related Redis prefixes after any successful admin mutation.
func AutoInvalidateAdminCache(prefixes ...string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		m := c.Request.Method
		if m == http.MethodPost || m == http.MethodPut || m == http.MethodPatch || m == http.MethodDelete {
			st := c.Writer.Status()
			if st >= 200 && st < 300 {
				InvalidateAdminCachePrefixes(prefixes...)
			}
		}
	}
}
