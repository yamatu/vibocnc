package controllers

import (
	"encoding/json"
	"fanuc-backend/models"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

type anCacheEntry struct {
	payload   []byte
	expiresAt time.Time
}

type anInflight struct {
	wg  sync.WaitGroup
	val []byte
	err error
}

const anCacheMaxEntries = 256

var (
	anCacheMu       sync.RWMutex
	anCacheStore    = make(map[string]anCacheEntry, 64)
	anInflightMu    sync.Mutex
	anInflightCalls = make(map[string]*anInflight)

	anMetaMu           sync.RWMutex
	anMetaExpires      time.Time
	anMetaFirstEvent   *time.Time
	anMetaLegacyCount  int64
)

// InvalidateAnalyticsV2Cache drops all cached V2 query responses (e.g. after cleanup or settings update).
func InvalidateAnalyticsV2Cache() {
	anCacheMu.Lock()
	anCacheStore = make(map[string]anCacheEntry, 64)
	anCacheMu.Unlock()

	anMetaMu.Lock()
	anMetaExpires = time.Time{}
	anMetaMu.Unlock()
}

func anQueryTTL(q anQuery, liveTTL, histTTL time.Duration) time.Duration {
	if q.To.Before(time.Now().UTC().Add(-5 * time.Minute)) {
		return histTTL
	}
	return liveTTL
}

// serveAnalyticsCached caches JSON APIResponse payloads with singleflight deduplication.
func serveAnalyticsCached(c *gin.Context, key string, ttl time.Duration, compute func() (interface{}, error)) {
	now := time.Now()
	anCacheMu.RLock()
	if entry, ok := anCacheStore[key]; ok && now.Before(entry.expiresAt) {
		anCacheMu.RUnlock()
		c.Header("X-Analytics-Cache", "HIT")
		c.Data(http.StatusOK, "application/json; charset=utf-8", entry.payload)
		return
	}
	anCacheMu.RUnlock()

	anInflightMu.Lock()
	if call, ok := anInflightCalls[key]; ok {
		anInflightMu.Unlock()
		call.wg.Wait()
		if call.err != nil {
			anServerError(c, call.err)
			return
		}
		c.Header("X-Analytics-Cache", "COALESCED")
		c.Data(http.StatusOK, "application/json; charset=utf-8", call.val)
		return
	}
	call := &anInflight{}
	call.wg.Add(1)
	anInflightCalls[key] = call
	anInflightMu.Unlock()

	data, err := compute()
	if err == nil {
		raw, merr := json.Marshal(models.APIResponse{Success: true, Message: "OK", Data: data})
		if merr != nil {
			err = merr
		} else {
			call.val = raw
			anCacheMu.Lock()
			if len(anCacheStore) >= anCacheMaxEntries {
				t := time.Now()
				for k, v := range anCacheStore {
					if t.After(v.expiresAt) {
						delete(anCacheStore, k)
					}
				}
				if len(anCacheStore) >= anCacheMaxEntries {
					anCacheStore = make(map[string]anCacheEntry, 64)
				}
			}
			anCacheStore[key] = anCacheEntry{payload: raw, expiresAt: time.Now().Add(ttl)}
			anCacheMu.Unlock()
		}
	}
	call.err = err
	call.wg.Done()

	anInflightMu.Lock()
	delete(anInflightCalls, key)
	anInflightMu.Unlock()

	if err != nil {
		anServerError(c, err)
		return
	}
	c.Header("X-Analytics-Cache", "MISS")
	c.Data(http.StatusOK, "application/json; charset=utf-8", call.val)
}

// getAnalyticsMetaCached avoids scanning 1M+ rows in visitor_logs on every dashboard refresh.
func getAnalyticsMetaCached(db *gorm.DB) (*time.Time, int64) {
	now := time.Now()
	anMetaMu.RLock()
	if now.Before(anMetaExpires) {
		fe, lc := anMetaFirstEvent, anMetaLegacyCount
		anMetaMu.RUnlock()
		return fe, lc
	}
	anMetaMu.RUnlock()

	var first struct{ T *time.Time }
	_ = db.Raw("SELECT MIN(created_at) AS t FROM analytics_events").Scan(&first).Error

	// O(1) metadata estimate instead of full InnoDB COUNT(*) scan on 1M+ visitor_logs.
	var legacyCount int64
	_ = db.Raw("SELECT COALESCE(table_rows, 0) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'visitor_logs'").Scan(&legacyCount).Error

	anMetaMu.Lock()
	anMetaFirstEvent = first.T
	anMetaLegacyCount = legacyCount
	anMetaExpires = time.Now().Add(5 * time.Minute)
	anMetaMu.Unlock()
	return first.T, legacyCount
}
