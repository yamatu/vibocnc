package services

import (
	"encoding/json"
	"errors"
	"strings"

	"fanuc-backend/models"
	"gorm.io/gorm"
)

type RuleReclassifyRequest struct {
	Apply          bool   `json:"apply"`
	Brand          string `json:"brand"`
	OnlyOtherParts bool   `json:"only_other_parts"`
	Limit          int    `json:"limit"`
	AfterID        uint   `json:"after_id"`
}

type RuleReclassifyBreakdown struct {
	TargetPath string `json:"target_path"`
	Count      int    `json:"count"`
}

type RuleReclassifySample struct {
	ProductID      uint   `json:"product_id"`
	SKU            string `json:"sku"`
	Brand          string `json:"brand"`
	CurrentCatName string `json:"current_category"`
	TargetPath     string `json:"target_path"`
	OriginCountry  string `json:"origin_country"`
	MatchRule      string `json:"match_rule"`
}

type RuleReclassifyResult struct {
	Apply       bool                      `json:"apply"`
	Processed   int                       `json:"processed"`
	Matched     int                       `json:"matched"`
	Moved       int                       `json:"moved"`
	OriginFixed int                       `json:"origin_fixed"`
	SpecsFilled int                       `json:"specs_filled"`
	NextAfterID uint                      `json:"next_after_id"`
	HasMore     bool                      `json:"has_more"`
	Breakdown   []RuleReclassifyBreakdown `json:"breakdown"`
	Samples     []RuleReclassifySample    `json:"samples"`
}

// ReclassifyProductsByCatalogRules scans products (by default inside noisy
// "Other Parts" / root categories), runs the deterministic OEM Catalog Number
// Decoder, and either previews or applies clean Brand > Product Type moves,
// authentic origin countries, and deterministic decoded specifications.
func ReclassifyProductsByCatalogRules(db *gorm.DB, req RuleReclassifyRequest) (*RuleReclassifyResult, error) {
	if db == nil {
		return nil, errors.New("database is nil")
	}
	limit := req.Limit
	if limit <= 0 || limit > 5000 {
		limit = 2000
	}

	type row struct {
		ID             uint
		SKU            string
		Brand          string
		Model          string
		PartNumber     string
		CategoryID     uint
		OriginCountry  string
		TechnicalSpecs string
		CatName        string
	}

	q := db.Table("products").
		Select("products.id, products.sku, products.brand, products.model, products.part_number, products.category_id, products.origin_country, products.technical_specs, COALESCE(categories.name, '') AS cat_name").
		Joins("LEFT JOIN categories ON categories.id = products.category_id").
		Where("products.id > ?", req.AfterID)

	if brand := CanonicalBrandName(req.Brand); brand != "" {
		q = q.Where("LOWER(products.brand) = LOWER(?)", brand)
	}
	if req.OnlyOtherParts {
		q = q.Where("(products.category_id = 0 OR categories.name LIKE ? OR categories.parent_id IS NULL OR categories.parent_id = 0)", "%Other Parts%")
	}

	var rows []row
	if err := q.Order("products.id ASC").Limit(limit + 1).Scan(&rows).Error; err != nil {
		return nil, err
	}

	hasMore := len(rows) > limit
	if hasMore {
		rows = rows[:limit]
	}

	res := &RuleReclassifyResult{
		Apply:     req.Apply,
		HasMore:   hasMore,
		Breakdown: []RuleReclassifyBreakdown{},
		Samples:   []RuleReclassifySample{},
	}

	breakdownCounts := map[string]int{}
	categoryIDCache := map[string]uint{}
	movesByTarget := map[uint][]uint{}

	for _, r := range rows {
		res.Processed++
		res.NextAfterID = r.ID

		code := firstNonEmpty(r.PartNumber, r.Model, r.SKU)
		decoded := DecodeCatalogNumber(r.Brand, code)
		if !decoded.Confirmed || len(decoded.CategoryPath) < 2 {
			continue
		}
		res.Matched++
		targetKey := strings.Join(decoded.CategoryPath, " > ")
		breakdownCounts[targetKey]++

		if len(res.Samples) < 40 {
			res.Samples = append(res.Samples, RuleReclassifySample{
				ProductID:      r.ID,
				SKU:            r.SKU,
				Brand:          decoded.BrandName,
				CurrentCatName: r.CatName,
				TargetPath:     targetKey,
				OriginCountry:  decoded.OriginCountry,
				MatchRule:      decoded.MatchRule,
			})
		}

		if !req.Apply {
			continue
		}

		targetCatID, ok := categoryIDCache[targetKey]
		if !ok {
			resolution, err := ResolveOrCreateCategoryPath(db, decoded.CategoryPath)
			if err != nil || resolution.CategoryID == 0 {
				continue
			}
			targetCatID = resolution.CategoryID
			categoryIDCache[targetKey] = targetCatID
		}

		if r.CategoryID != targetCatID {
			movesByTarget[targetCatID] = append(movesByTarget[targetCatID], r.ID)
		}

		// Update origin_country / empty technical_specs if deterministically decoded.
		updates := map[string]any{}
		resolvedOrigin := ResolveProductOriginCountry(r.OriginCountry, decoded.BrandName)
		if resolvedOrigin != "" && resolvedOrigin != strings.TrimSpace(r.OriginCountry) {
			updates["origin_country"] = resolvedOrigin
			res.OriginFixed++
		}
		if len(decoded.Specs) > 0 && (strings.TrimSpace(r.TechnicalSpecs) == "" || strings.TrimSpace(r.TechnicalSpecs) == "{}") {
			if rawSpecs, err := json.Marshal(decoded.Specs); err == nil {
				updates["technical_specs"] = string(rawSpecs)
				res.SpecsFilled++
			}
		}
		if len(updates) > 0 {
			_ = db.Model(&models.Product{}).Where("id = ?", r.ID).Updates(updates).Error
		}
	}

	// Execute category moves in bulk per target category ID for maximum speed.
	if req.Apply {
		for targetCatID, ids := range movesByTarget {
			for start := 0; start < len(ids); start += 500 {
				end := start + 500
				if end > len(ids) {
					end = len(ids)
				}
				tx := db.Model(&models.Product{}).Where("id IN ?", ids[start:end]).Update("category_id", targetCatID)
				if tx.Error == nil {
					res.Moved += int(tx.RowsAffected)
				}
			}
		}
	}

	for path, cnt := range breakdownCounts {
		res.Breakdown = append(res.Breakdown, RuleReclassifyBreakdown{TargetPath: path, Count: cnt})
	}
	return res, nil
}
