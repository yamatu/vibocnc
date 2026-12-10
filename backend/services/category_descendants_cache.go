package services

import (
	"sync"
	"time"

	"fanuc-backend/models"

	"gorm.io/gorm"
)

const (
	categoryDescendantsCacheTTL = 60 * time.Second
	categoryCountsCacheTTL      = 180 * time.Second
	categoryIndexCacheTTL       = 120 * time.Second
)

type categoryDescendantsSnapshot struct {
	children  map[uint][]uint
	fetchedAt time.Time
}

type categoryCountsSnapshot struct {
	counts    map[uint]int64
	fetchedAt time.Time
}

type activeCategoryIndexSnapshot struct {
	tree      []CategoryNode
	flat      []CategoryNode
	byID      map[uint]CategoryNode
	fetchedAt time.Time
}

var (
	categoryDescMu       sync.RWMutex
	categoryDescSnapshot *categoryDescendantsSnapshot
	categoryCountsMu     sync.RWMutex
	categoryCountsSnap   *categoryCountsSnapshot
	activeCatIndexMu     sync.RWMutex
	activeCatIndexSnap   *activeCategoryIndexSnapshot
)

func InvalidateCategoryDescendantsCache() {
	categoryDescMu.Lock()
	categoryDescSnapshot = nil
	categoryDescMu.Unlock()

	categoryCountsMu.Lock()
	categoryCountsSnap = nil
	categoryCountsMu.Unlock()

	activeCatIndexMu.Lock()
	activeCatIndexSnap = nil
	activeCatIndexMu.Unlock()
}

func GetDescendantCategoryIDsCached(db *gorm.DB, rootID uint) ([]uint, error) {
	if db == nil {
		return []uint{rootID}, nil
	}

	now := time.Now()
	categoryDescMu.RLock()
	snap := categoryDescSnapshot
	categoryDescMu.RUnlock()

	if snap == nil || now.Sub(snap.fetchedAt) > categoryDescendantsCacheTTL {
		type row struct {
			ID       uint  `gorm:"column:id"`
			ParentID *uint `gorm:"column:parent_id"`
		}
		var rows []row
		if err := db.Model(&models.Category{}).Select("id,parent_id").Find(&rows).Error; err != nil {
			return nil, err
		}
		children := make(map[uint][]uint, len(rows)/2+1)
		for _, r := range rows {
			if r.ParentID == nil {
				continue
			}
			children[*r.ParentID] = append(children[*r.ParentID], r.ID)
		}
		snap = &categoryDescendantsSnapshot{
			children:  children,
			fetchedAt: time.Now(),
		}
		categoryDescMu.Lock()
		categoryDescSnapshot = snap
		categoryDescMu.Unlock()
	}

	visited := make(map[uint]bool, 8)
	out := make([]uint, 0, 8)
	var walk func(id uint)
	walk = func(id uint) {
		if visited[id] {
			return
		}
		visited[id] = true
		out = append(out, id)
		for _, child := range snap.children[id] {
			walk(child)
		}
	}
	walk(rootID)
	return out, nil
}

func GetActiveCategoryProductCountsCached(db *gorm.DB) (map[uint]int64, error) {
	if db == nil {
		return map[uint]int64{}, nil
	}

	now := time.Now()
	categoryCountsMu.RLock()
	snap := categoryCountsSnap
	categoryCountsMu.RUnlock()
	if snap != nil && now.Sub(snap.fetchedAt) <= categoryCountsCacheTTL {
		return snap.counts, nil
	}

	categoryCountsMu.Lock()
	defer categoryCountsMu.Unlock()
	if categoryCountsSnap != nil && time.Since(categoryCountsSnap.fetchedAt) <= categoryCountsCacheTTL {
		return categoryCountsSnap.counts, nil
	}

	type countRow struct {
		CategoryID uint  `gorm:"column:category_id"`
		Count      int64 `gorm:"column:count"`
	}
	var rows []countRow
	if err := db.Model(&models.Product{}).
		Select("category_id AS category_id, COUNT(*) AS count").
		Where("is_active = ?", true).
		Group("category_id").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	counts := make(map[uint]int64, len(rows))
	for _, r := range rows {
		counts[r.CategoryID] = r.Count
	}
	categoryCountsSnap = &categoryCountsSnapshot{
		counts:    counts,
		fetchedAt: time.Now(),
	}
	return counts, nil
}

func GetActiveCategoryIndexCached(db *gorm.DB) ([]CategoryNode, []CategoryNode, map[uint]CategoryNode, error) {
	if db == nil {
		return nil, nil, map[uint]CategoryNode{}, nil
	}

	now := time.Now()
	activeCatIndexMu.RLock()
	snap := activeCatIndexSnap
	activeCatIndexMu.RUnlock()
	if snap != nil && now.Sub(snap.fetchedAt) <= categoryIndexCacheTTL {
		return snap.tree, snap.flat, snap.byID, nil
	}

	activeCatIndexMu.Lock()
	defer activeCatIndexMu.Unlock()
	if activeCatIndexSnap != nil && time.Since(activeCatIndexSnap.fetchedAt) <= categoryIndexCacheTTL {
		return activeCatIndexSnap.tree, activeCatIndexSnap.flat, activeCatIndexSnap.byID, nil
	}

	var all []models.Category
	if err := db.Model(&models.Category{}).
		Preload("Translations").
		Where("is_active = ?", true).
		Order("sort_order ASC, name ASC").
		Find(&all).Error; err != nil {
		return nil, nil, nil, err
	}
	tree := BuildCategoryTree(all)
	if directCounts, err := GetActiveCategoryProductCountsCached(db); err == nil {
		AttachCategoryProductCounts(tree, directCounts)
	}
	flat := FlattenCategoryTree(tree)
	byID := make(map[uint]CategoryNode, len(flat))
	for _, n := range flat {
		byID[n.ID] = n
	}
	activeCatIndexSnap = &activeCategoryIndexSnapshot{
		tree:      tree,
		flat:      flat,
		byID:      byID,
		fetchedAt: time.Now(),
	}
	return tree, flat, byID, nil
}
