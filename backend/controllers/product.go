package controllers

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/services"
	"fanuc-backend/utils"
	"fmt"
	"io"
	"math"
	"net/http"
	neturl "net/url"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"sync"
)

type ProductController struct{}

var imagesTableOnce sync.Once
var imagesTableExists bool
var faqsTableOnce sync.Once
var faqsTableExists bool
var skuSanitizedColOnce sync.Once
var skuSanitizedColExists bool

func hasSKUSanitizedColumn(db *gorm.DB) bool {
	skuSanitizedColOnce.Do(func() {
		if db != nil && db.Dialector.Name() == "mysql" {
			var count int64
			if err := db.Raw(
				"SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products' AND COLUMN_NAME = 'sku_sanitized'",
			).Scan(&count).Error; err == nil && count > 0 {
				skuSanitizedColExists = true
			}
		}
	})
	return skuSanitizedColExists
}

func hasImagesTable() bool {
	imagesTableOnce.Do(func() {
		if config.DB != nil {
			imagesTableExists = config.DB.Migrator().HasTable(&models.ProductImage{})
		}
	})
	return imagesTableExists
}

func hasProductFAQsTable() bool {
	faqsTableOnce.Do(func() {
		if config.DB != nil {
			faqsTableExists = config.DB.Migrator().HasTable(&models.ProductFAQ{})
		}
	})
	return faqsTableExists
}

// helper: apply common preloads; conditionally include Images only when table exists
func withProductPreloads(db *gorm.DB) *gorm.DB {
	q := db.Preload("Category").
		Preload("Attributes").
		Preload("Translations").
		Preload("PurchaseLinks", "is_active = ?", true)
	// Avoid 500 when product_images table is not present yet
	if hasImagesTable() {
		q = q.Preload("Images")
	}
	return q
}

// lighter preloads for public product endpoints (reduce extra queries)
func withPublicProductPreloads(db *gorm.DB) *gorm.DB {
	q := db.Preload("Category").
		Preload("Category.Translations").
		Preload("Translations").
		Preload("PurchaseLinks", "is_active = ?", true).
		Preload("Reviews", func(db *gorm.DB) *gorm.DB {
			// Public payload: never expose reviewer email, IP or account links.
			return db.Select("id", "product_id", "customer_name", "rating", "review_title", "review_content",
				"status", "source", "is_verified", "is_approved", "helpful_count", "approved_at", "created_at", "updated_at").
				Where("is_approved = ?", true).
				Order("created_at DESC")
		})
	if hasProductFAQsTable() {
		q = q.Preload("FAQs", "is_active = ?", true)
	}
	if hasImagesTable() {
		q = q.Preload("Images")
	}
	return q
}

// pickPreferredSKUMatch returns the row whose SKU matches the earliest
// candidate, so an exact hit on the requested spelling wins over a padded or
// brand-prefixed alias. The newest match is used as a fallback.
func pickPreferredSKUMatch(matches []models.Product, candidates []string) models.Product {
	for _, want := range candidates {
		for i := range matches {
			if matches[i].SKU == want {
				return matches[i]
			}
		}
	}
	return matches[0]
}

// Shared finder for SKU-based retrieval with tolerant matching
func findProductBySKUInternal(sku string) (models.Product, error) {
	var product models.Product
	db := config.GetDB()

	normalized := strings.TrimSpace(sku)
	upper := strings.ToUpper(normalized)
	candMap := map[string]bool{}
	candidates := []string{}
	add := func(s string) {
		s = strings.TrimSpace(s)
		if s == "" {
			return
		}
		if !candMap[s] {
			candMap[s] = true
			candidates = append(candidates, s)
		}
	}
	add(normalized)
	// A legacy catalogue stores some SKUs with the brand name in the SKU. Accept
	// both the stripped and the prefixed form for every known brand instead of
	// special-casing FANUC.
	if stripped, ok := services.StripKnownBrandPrefix(normalized); ok {
		add(stripped)
	}
	add(upper)
	for _, brand := range services.KnownBrandDisplayNames() {
		add(brand + "-" + normalized)
		add(brand + " " + normalized)
	}


	if len(candidates) == 0 {
		return product, gorm.ErrRecordNotFound
	}

	// Step 1: exact SKU match. Candidate priority is resolved in Go: GORM does
	// not expand a slice into placeholders inside Order(gorm.Expr(...)), so the
	// previous FIELD(sku, ?) ordering inlined the slice as raw SQL, and FIELD()
	// is MySQL-only, which also broke the finder under the SQLite test harness.
	var matches []models.Product
	if err := withPublicProductPreloads(db).
		Where("sku IN ?", candidates).
		Order("updated_at DESC").
		Limit(len(candidates) * 2).
		Find(&matches).Error; err != nil {
		return product, err
	}
	if len(matches) > 0 {
		return pickPreferredSKUMatch(matches, candidates), nil
	}

	// Step 2: exact model/part_number
	if err := withPublicProductPreloads(db).
		Where("model = ? OR part_number = ?", normalized, normalized).
		Order("updated_at DESC").
		First(&product).Error; err == nil {
		return product, nil
	} else if err != gorm.ErrRecordNotFound {
		return product, err
	}

	// Step 3: prefix fallback
	likePrefix := normalized + "%"
	if err := withPublicProductPreloads(db).
		Where("sku LIKE ? OR model LIKE ? OR part_number LIKE ?", likePrefix, likePrefix, likePrefix).
		Order("updated_at DESC").
		First(&product).Error; err == nil {
		return product, nil
	} else if err != gorm.ErrRecordNotFound {
		return product, err
	}

	// Step 3.5: sanitized compare - strips '-', '/', and whitespace
	// (incl. NBSP), so slug-derived candidates like "FP0-E16RS-A-(B)"
	// resolve stored SKUs like "FP0-E16RS-A -(B)" (sanitizeSKUForCompare).
	sanitized := sanitizeSKUForCompare(normalized)
	if sanitized == "" {
		return product, gorm.ErrRecordNotFound
	}
	q4 := withPublicProductPreloads(db)
	if hasSKUSanitizedColumn(db) {
		q4 = q4.Where("sku_sanitized = ?", sanitized)
	} else {
		q4 = q4.Where("REGEXP_REPLACE(sku, '[-/[:space:]]+', '') = ?", sanitized)
	}
	if err := q4.Order("updated_at DESC").First(&product).Error; err != nil {
		return product, err
	}
	return product, nil
}

// sanitizeSKUForCompare strips separator characters ('-', '/', and any
// whitespace such as ASCII spaces or NBSP) so slug-derived candidates like
// "FP0-E16RS-A-(B)" match stored SKUs such as "FP0-E16RS-A -(B)".
// Product URLs are built by the frontend's toProductPathId(), which maps
// those separators to '-'.
func sanitizeSKUForCompare(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '-' || r == '/' || unicode.IsSpace(r) {
			return -1
		}
		return r
	}, s)
}

// Helper function to deserialize image URLs from JSON
func deserializeImageURLs(imageURLsJSON string) []string {
	if imageURLsJSON == "" {
		return []string{}
	}

	var urls []string
	if err := json.Unmarshal([]byte(imageURLsJSON), &urls); err != nil {
		return []string{}
	}

	return urls
}

// ProductResponse represents a product with deserialized image URLs
type ProductResponse struct {
	models.Product
	CostPrice *float64 `json:"cost_price,omitempty"`
	ImageURLs []string `json:"image_urls"`
}

// LiteProductResponse is a compact listing projection returned for public
// catalogue queries with ?lite=1 (~85% smaller JSON payloads while preserving
// every card, cart, search and translation field).
type LiteCategorySummary struct {
	ID           uint                               `json:"id"`
	Name         string                             `json:"name"`
	Slug         string                             `json:"slug"`
	ParentID     *uint                              `json:"parent_id,omitempty"`
	Translations []services.LiteCategoryTranslation `json:"translations,omitempty"`
}

type LiteProductTranslation struct {
	LanguageCode     string `json:"language_code"`
	Name             string `json:"name"`
	ShortDescription string `json:"short_description,omitempty"`
}

type LiteProductImage struct {
	ID        uint   `json:"id"`
	ProductID uint   `json:"product_id"`
	URL       string `json:"url"`
	IsPrimary bool   `json:"is_primary"`
	SortOrder int    `json:"sort_order"`
}

type LiteProductResponse struct {
	ID               uint                     `json:"id"`
	SKU              string                   `json:"sku"`
	Name             string                   `json:"name"`
	Slug             string                   `json:"slug"`
	ShortDescription string                   `json:"short_description,omitempty"`
	Description      string                   `json:"description,omitempty"`
	Price            float64                  `json:"price"`
	ComparePrice     *float64                 `json:"compare_price,omitempty"`
	StockQuantity    int                      `json:"stock_quantity"`
	Weight           *float64                 `json:"weight,omitempty"`
	Brand            string                   `json:"brand,omitempty"`
	Model            string                   `json:"model,omitempty"`
	PartNumber       string                   `json:"part_number,omitempty"`
	CategoryID       uint                     `json:"category_id"`
	Category         *LiteCategorySummary     `json:"category,omitempty"`
	IsActive         bool                     `json:"is_active"`
	IsFeatured       bool                     `json:"is_featured"`
	ImageURLs        []string                 `json:"image_urls"`
	Images           []LiteProductImage       `json:"images,omitempty"`
	Translations     []LiteProductTranslation `json:"translations,omitempty"`
	CreatedAt        time.Time                `json:"created_at"`
	UpdatedAt        time.Time                `json:"updated_at"`
}

func convertToLiteProductResponse(product models.Product) LiteProductResponse {
	jsonImageURLs := deserializeImageURLs(product.ImageURLs)
	var relationImageURLs []string
	var liteImages []LiteProductImage
	for _, img := range product.Images {
		if img.URL != "" {
			relationImageURLs = append(relationImageURLs, img.URL)
			liteImages = append(liteImages, LiteProductImage{
				ID:        img.ID,
				ProductID: img.ProductID,
				URL:       img.URL,
				IsPrimary: img.IsPrimary,
				SortOrder: img.SortOrder,
			})
		}
	}
	var finalImageURLs []string
	if len(relationImageURLs) > 0 {
		finalImageURLs = relationImageURLs
	} else if len(jsonImageURLs) > 0 {
		finalImageURLs = jsonImageURLs
	}

	var catSummary *LiteCategorySummary
	if product.Category.ID > 0 {
		var catTrs []services.LiteCategoryTranslation
		for _, t := range product.Category.Translations {
			if strings.TrimSpace(t.Name) == "" {
				continue
			}
			catTrs = append(catTrs, services.LiteCategoryTranslation{
				LanguageCode: t.LanguageCode,
				Name:         t.Name,
			})
		}
		catSummary = &LiteCategorySummary{
			ID:           product.Category.ID,
			Name:         product.Category.Name,
			Slug:         product.Category.Slug,
			ParentID:     product.Category.ParentID,
			Translations: catTrs,
		}
	}

	var trs []LiteProductTranslation
	if len(product.Translations) > 0 {
		trs = make([]LiteProductTranslation, 0, len(product.Translations))
		for _, t := range product.Translations {
			if strings.TrimSpace(t.Name) == "" && strings.TrimSpace(t.ShortDescription) == "" {
				continue
			}
			trs = append(trs, LiteProductTranslation{
				LanguageCode:     t.LanguageCode,
				Name:             t.Name,
				ShortDescription: t.ShortDescription,
			})
		}
	}

	return LiteProductResponse{
		ID:               product.ID,
		SKU:              product.SKU,
		Name:             product.Name,
		Slug:             product.Slug,
		ShortDescription: product.ShortDescription,
		Description:      product.Description,
		Price:            product.Price,
		ComparePrice:     product.ComparePrice,
		StockQuantity:    product.StockQuantity,
		Weight:           product.Weight,
		Brand:            product.Brand,
		Model:            product.Model,
		PartNumber:       product.PartNumber,
		CategoryID:       product.CategoryID,
		Category:         catSummary,
		IsActive:         product.IsActive,
		IsFeatured:       product.IsFeatured,
		ImageURLs:        finalImageURLs,
		Images:           liteImages,
		Translations:     trs,
		CreatedAt:        product.CreatedAt,
		UpdatedAt:        product.UpdatedAt,
	}
}

// Helper function to convert Product to ProductResponse
func convertToProductResponse(product models.Product, public bool) ProductResponse {
	// Deserialize JSON ImageURLs field
	jsonImageURLs := deserializeImageURLs(product.ImageURLs)

	// Collect URLs from Images relationship
	var relationImageURLs []string
	for _, img := range product.Images {
		if img.URL != "" {
			relationImageURLs = append(relationImageURLs, img.URL)
		}
	}

	// Merge both sources, prioritizing Images relationship (more structured)
	var finalImageURLs []string
	if len(relationImageURLs) > 0 {
		finalImageURLs = relationImageURLs
	} else if len(jsonImageURLs) > 0 {
		finalImageURLs = jsonImageURLs
	}

	response := ProductResponse{Product: product, ImageURLs: finalImageURLs}
	if !public {
		response.CostPrice = product.CostPrice
	}
	return response
}

// GetProducts returns paginated list of products
func (pc *ProductController) GetProducts(c *gin.Context) {
	db := config.GetDB()

	// Parse pagination parameters (cap external public catalogue requests to prevent bulk scraping)
	maxPageSize := 500
	if strings.Contains(c.FullPath(), "/public/") && !services.IsValidInternalSSRToken(c.GetHeader(services.ShieldInternalHeader)) {
		if scfg := services.GetBotShieldConfig(); scfg.Enabled && scfg.PublicAPIGuard && scfg.PublicMaxPageSize > 0 {
			maxPageSize = scfg.PublicMaxPageSize
		}
	}
	page, pageSize := utils.ParsePaginationWithMax(c.Query("page"), c.Query("page_size"), maxPageSize)
	offset := utils.CalculateOffset(page, pageSize)

	// Parse filters
	categoryID := c.Query("category_id")
	includeDesc := c.Query("include_descendants") == "true"
	brand := c.Query("brand")
	search := c.Query("search")
	isActive := c.Query("is_active")
	isFeatured := c.Query("is_featured")
	aiSEOStatus := strings.TrimSpace(c.Query("ai_seo_status"))
	seoNoIndex := strings.TrimSpace(c.Query("seo_noindex"))
	priceStatus := strings.TrimSpace(c.Query("price_status"))
	sortBy := strings.TrimSpace(strings.ToLower(c.Query("sort_by")))
	sortDir := strings.TrimSpace(strings.ToLower(c.Query("sort_dir")))
	if sortDir != "asc" {
		sortDir = "desc"
	}

	// Build query (leaner preloads for public route to reduce N+1)
	isPublic := strings.Contains(c.FullPath(), "/public/")
	lite := isPublic && (c.Query("lite") == "1" || c.Query("lite") == "true")
	var query *gorm.DB
	if lite {
		query = db.Model(&models.Product{}).
			Preload("Category", func(tx *gorm.DB) *gorm.DB {
				return tx.Select("id, name, slug, parent_id")
			}).
			Preload("Category.Translations", func(tx *gorm.DB) *gorm.DB {
				return tx.Select("id, category_id, language_code, name")
			}).
			Preload("Translations", func(tx *gorm.DB) *gorm.DB {
				return tx.Select("id, product_id, language_code, name, short_description")
			})
		if hasImagesTable() {
			query = query.Preload("Images", func(tx *gorm.DB) *gorm.DB {
				return tx.Select("id, product_id, url, is_primary, sort_order")
			})
		}
	} else if isPublic {
		query = db.Model(&models.Product{}).
			Preload("Category").
			Preload("Category.Translations").
			Preload("Translations")
		if hasImagesTable() {
			query = query.Preload("Images")
		}
	} else if c.Query("include_attributes") == "true" {
		query = withProductPreloads(db.Model(&models.Product{}))
	} else {
		// Admin list view skips preloading the 1.29M-row product_attributes table,
		// purchase_links, and unused translations; full preloads remain on single-product GET.
		query = db.Model(&models.Product{}).
			Preload("Category", func(tx *gorm.DB) *gorm.DB {
				return tx.Select("id, name, slug, parent_id")
			})
		if c.Query("include_translations") == "true" {
			query = query.Preload("Translations")
		}
		if hasImagesTable() {
			query = query.Preload("Images", func(tx *gorm.DB) *gorm.DB {
				return tx.Select("id, product_id, url, is_primary, sort_order")
			})
		}
	}

	// Apply filters
	var resolvedCategoryIDs []uint
	if categoryID != "" {
		if includeDesc {
			rootID, err := strconv.ParseUint(categoryID, 10, 32)
			if err == nil && rootID > 0 {
				ids, derr := getDescendantCategoryIDs(db, uint(rootID))
				if derr == nil && len(ids) > 0 {
					resolvedCategoryIDs = ids
					query = query.Where("category_id IN ?", ids)
				} else {
					resolvedCategoryIDs = []uint{uint(rootID)}
					query = query.Where("category_id = ?", categoryID)
				}
			} else {
				query = query.Where("category_id = ?", categoryID)
			}
		} else {
			if rootID, err := strconv.ParseUint(categoryID, 10, 32); err == nil && rootID > 0 {
				resolvedCategoryIDs = []uint{uint(rootID)}
			}
			query = query.Where("category_id = ?", categoryID)
		}
	}

	if brand != "" {
		// Compare directly instead of wrapping the column in LOWER(): the column
		// keeps its (case-insensitive) collation, so `brand` index is still used.
		// LOWER(brand) forced a full scan on every brand-filtered page.
		query = query.Where("brand = ?", strings.TrimSpace(brand))
	}

	for _, filter := range []struct{ key, condition string }{{"min_price", "price >= ?"}, {"max_price", "price <= ?"}} {
		if raw := c.Query(filter.key); raw != "" {
			price, err := strconv.ParseFloat(raw, 64)
			if err != nil || price < 0 || math.IsNaN(price) || math.IsInf(price, 0) {
				c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid price filter"})
				return
			}
			query = query.Where(filter.condition, price)
		}
	}
	if search != "" {
		query = applyProductSearchFilter(query, search)
	}

	if isPublic {
		// Storefront listings never expose inactive products; the filter also lets
		// category queries use idx_products_category_active_created.
		query = query.Where("is_active = ?", true)
	} else if isActive != "" {
		query = query.Where("is_active = ?", isActive == "true")
	}

	if isFeatured != "" {
		query = query.Where("is_featured = ?", isFeatured == "true")
	}

	switch aiSEOStatus {
	case "optimized", "failed", "running":
		query = query.Where("ai_seo_status = ?", aiSEOStatus)
	case "not_optimized":
		query = query.Where("ai_seo_status IS NULL OR ai_seo_status = ''")
	}

	query = applyIndexingAndPriceFilters(query, seoNoIndex, priceStatus)

	orderColumn := "id"
	if isPublic && categoryID != "" {
		// MySQL otherwise walks idx_products_active_id backwards looking for the
		// category (~1s for large, old categories); created_at follows id order.
		orderColumn = "created_at"
	}
	switch sortBy {
	case "created_at":
		orderColumn = "created_at"
	case "updated_at":
		orderColumn = "updated_at"
	case "price":
		orderColumn = "price"
	case "name":
		orderColumn = "name"
	case "stock_quantity":
		orderColumn = "stock_quantity"
	case "is_featured":
		orderColumn = "is_featured"
	}
	// The id tie-breaker follows sortDir so (is_active, <column>) indexes can serve
	// the ORDER BY; a mixed direction forced a filesort of the whole catalogue.
	query = query.Order(orderColumn + " " + sortDir).Order("id " + sortDir)

	// Get total count:
	// Fast path for pure public category listings: reuse cached per-category active counts (<0.1ms).
	var total int64
	countCacheKey := ""
	countHit := false
	minPrice := c.Query("min_price")
	maxPrice := c.Query("max_price")
	if isPublic && len(resolvedCategoryIDs) > 0 && search == "" && brand == "" &&
		minPrice == "" && maxPrice == "" && isFeatured == "" &&
		aiSEOStatus == "" && seoNoIndex == "" && priceStatus == "" {
		if directCounts, cerr := services.GetActiveCategoryProductCountsCached(db); cerr == nil {
			var sum int64
			for _, id := range resolvedCategoryIDs {
				sum += directCounts[id]
			}
			total = sum
			countHit = true
		}
	}
	if !countHit {
		if rdb := config.GetRedis(); rdb != nil {
			sig := fmt.Sprintf("pub=%v|cat=%s|desc=%v|q=%s|br=%s|min=%s|max=%s|act=%s|feat=%s|seo=%s|ni=%s|pr=%s",
				isPublic, categoryID, includeDesc, search, brand, minPrice, maxPrice, isActive, isFeatured, aiSEOStatus, seoNoIndex, priceStatus)
			h := sha256.Sum256([]byte(sig))
			if isPublic {
				countCacheKey = "cache:public:products:count:" + hex.EncodeToString(h[:10])
			} else {
				countCacheKey = "cache:admin:prod_count:" + hex.EncodeToString(h[:10])
			}
			cctx, ccancel := context.WithTimeout(c.Request.Context(), 120*time.Millisecond)
			val, rerr := rdb.Get(cctx, countCacheKey).Int64()
			ccancel()
			if rerr == nil && val >= 0 {
				total = val
				countHit = true
			}
		}
	}
	if !countHit {
		if err := query.Count(&total).Error; err != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to count products"})
			return
		}
		if countCacheKey != "" {
			if rdb := config.GetRedis(); rdb != nil {
				ttl := 30 * time.Second
				if isPublic {
					ttl = 180 * time.Second
				}
				go func(k string, v int64, d time.Duration) {
					sctx, scancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
					defer scancel()
					_ = rdb.Set(sctx, k, v, d).Err()
				}(countCacheKey, total, ttl)
			}
		}
	}

	// Get products
	findQuery := query
	if lite {
		findQuery = findQuery.Select(
			"id, sku, name, slug, short_description, " +
				"CASE WHEN COALESCE(short_description, '') <> '' THEN '' ELSE LEFT(description, 260) END AS description, " +
				"price, compare_price, stock_quantity, weight, brand, model, part_number, " +
				"category_id, is_active, is_featured, image_urls, created_at, updated_at",
		)
	}
	if isPublic && categoryID != "" && search == "" && brand == "" && isFeatured == "" &&
		aiSEOStatus == "" && seoNoIndex == "" && priceStatus == "" && orderColumn == "created_at" &&
		db.Dialector.Name() == "mysql" {
		findQuery = findQuery.Session(&gorm.Session{}).Table("products FORCE INDEX (idx_products_category_active_created)")
	}
	var products []models.Product
	if offset >= 200 && db.Dialector.Name() == "mysql" {
		var pageIDs []uint
		if err := findQuery.Session(&gorm.Session{}).Select("id").Offset(offset).Limit(pageSize).Pluck("id", &pageIDs).Error; err != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to fetch product IDs",
				Error:   err.Error(),
			})
			return
		}
		if len(pageIDs) > 0 {
			var fetched []models.Product
			var preloadDB *gorm.DB
			if lite {
				preloadDB = db.Model(&models.Product{}).
					Select(
						"id, sku, name, slug, short_description, " +
							"CASE WHEN COALESCE(short_description, '') <> '' THEN '' ELSE LEFT(description, 260) END AS description, " +
							"price, compare_price, stock_quantity, weight, brand, model, part_number, " +
							"category_id, is_active, is_featured, image_urls, created_at, updated_at",
					).
					Preload("Category", func(tx *gorm.DB) *gorm.DB {
						return tx.Select("id, name, slug, parent_id")
					}).
					Preload("Category.Translations", func(tx *gorm.DB) *gorm.DB {
						return tx.Select("id, category_id, language_code, name")
					}).
					Preload("Translations", func(tx *gorm.DB) *gorm.DB {
						return tx.Select("id, product_id, language_code, name, short_description")
					})
				if hasImagesTable() {
					preloadDB = preloadDB.Preload("Images", func(tx *gorm.DB) *gorm.DB {
						return tx.Select("id, product_id, url, is_primary, sort_order")
					})
				}
			} else if isPublic {
				preloadDB = db.Model(&models.Product{}).
					Preload("Category").
					Preload("Category.Translations").
					Preload("Translations")
				if hasImagesTable() {
					preloadDB = preloadDB.Preload("Images")
				}
			} else if c.Query("include_attributes") == "true" {
				preloadDB = withProductPreloads(db.Model(&models.Product{}))
			} else {
				preloadDB = db.Model(&models.Product{}).
					Preload("Category", func(tx *gorm.DB) *gorm.DB {
						return tx.Select("id, name, slug, parent_id")
					})
				if c.Query("include_translations") == "true" {
					preloadDB = preloadDB.Preload("Translations")
				}
				if hasImagesTable() {
					preloadDB = preloadDB.Preload("Images", func(tx *gorm.DB) *gorm.DB {
						return tx.Select("id, product_id, url, is_primary, sort_order")
					})
				}
			}
			if err := preloadDB.Where("id IN ?", pageIDs).Find(&fetched).Error; err != nil {
				c.JSON(http.StatusInternalServerError, models.APIResponse{
					Success: false,
					Message: "Failed to fetch products",
					Error:   err.Error(),
				})
				return
			}
			byID := make(map[uint]models.Product, len(fetched))
			for _, item := range fetched {
				byID[item.ID] = item
			}
			products = make([]models.Product, 0, len(pageIDs))
			for _, id := range pageIDs {
				if item, ok := byID[id]; ok {
					products = append(products, item)
				}
			}
		}
	} else {
		if err := findQuery.Offset(offset).Limit(pageSize).Find(&products).Error; err != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to fetch products",
				Error:   err.Error(),
			})
			return
		}
	}

	totalPages := utils.CalculateTotalPages(total, pageSize)

	var dataPayload interface{}
	if lite {
		liteResponses := make([]LiteProductResponse, 0, len(products))
		for _, product := range products {
			liteResponses = append(liteResponses, convertToLiteProductResponse(product))
		}
		dataPayload = liteResponses
	} else {
		productResponses := make([]ProductResponse, 0, len(products))
		for _, product := range products {
			productResponses = append(productResponses, convertToProductResponse(product, isPublic))
		}
		dataPayload = productResponses
	}

	response := models.PaginationResponse{
		Data:       dataPayload,
		Page:       page,
		PageSize:   pageSize,
		Total:      total,
		TotalPages: totalPages,
	}

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Products retrieved successfully",
		Data:    response,
	})
}

// getDescendantCategoryIDs returns a slice containing rootID and all its descendants' IDs.
// It uses an in-memory walk to avoid DB-specific recursion requirements.
func getDescendantCategoryIDs(db *gorm.DB, rootID uint) ([]uint, error) {
	return services.GetDescendantCategoryIDsCached(db, rootID)
}

// LookupSEO fetches SEO/content suggestion by SKU without requiring an existing product
// POST /api/v1/admin/seo/lookup  Body: { sku: "A16B-...", source_base_url?: "https://fanucworld.com" }
func (pc *ProductController) LookupSEO(c *gin.Context) {
	var req struct {
		SKU           string `json:"sku" binding:"required"`
		SourceBaseURL string `json:"source_base_url"`
		Provider      string `json:"provider"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid request", Error: err.Error()})
		return
	}
	if req.SourceBaseURL == "" {
		req.SourceBaseURL = "https://fanucworld.com"
	}
	sku := strings.TrimSpace(req.SKU)
	var extracted *services.ImportedSEO
	var candidate string
	attempted := []string{}

	// Provider-specific path
	if strings.ToLower(strings.TrimSpace(req.Provider)) == "ebay" {
		tmp, src, eerr := services.ImportFromEbay(sku)
		if eerr == nil && tmp != nil {
			extracted = tmp
			candidate = src
		}
		if candidate != "" {
			attempted = append(attempted, candidate)
		}
	} else {
		candidates, _ := buildCandidates(req.SourceBaseURL, sku)
		attempted = append(attempted, candidates...)
		for _, cand := range candidates {
			candidate = cand
			tmp, err := services.ExtractFromURL(cand)
			if err != nil {
				continue
			}
			// Ignore generic error pages
			if strings.Contains(strings.ToLower(tmp.Title), "tie industrial - fanucworld.com") {
				continue
			}
			if strings.Contains(strings.ToLower(tmp.MetaDescription), "warning: target url returned error") {
				continue
			}
			extracted = tmp
			break
		}
	}
	if extracted == nil {
		c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "No matching source page found", Data: map[string]interface{}{"tried_urls": attempted}, Error: "not_found"})
		return
	}
	// Nothing else
	suggestion := map[string]interface{}{
		"source_url":               candidate,
		"suggest_meta_title":       extracted.Title,
		"suggest_meta_description": extracted.MetaDescription,
		"suggest_meta_keywords":    extracted.MetaKeywords,
		"suggest_description_html": extracted.DescriptionHTML,
		"suggest_category":         extracted.CategoryGuess,
		"product_jsonld":           extracted.ProductJSONLD,
		"tried_urls":               attempted,
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Imported SEO suggestions", Data: suggestion})
}

// preferExistingDescription returns the administrator-authored description when
// one is present. Imported copy is offered as a suggestion instead of being
// appended, which used to publish the same text twice side by side.
func preferExistingDescription(current, imported string) string {
	if strings.TrimSpace(imported) == "" {
		return current
	}
	if strings.TrimSpace(current) == "" {
		return imported
	}
	return current
}

// AutoImportSEO fetches SEO/content info from a competitor site for the given product (by ID or SKU)
// POST /api/v1/admin/products/:id/auto-seo
// Body (JSON): { "source_base_url": "https://fanucworld.com", "apply": false }
// If apply=true, it will update meta_title, meta_description, meta_keywords, description; category is suggested only.
func (pc *ProductController) AutoImportSEO(c *gin.Context) {
	productID, parseErr := strconv.ParseUint(c.Param("id"), 10, 32)
	if parseErr != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid product ID",
			Error:   "invalid_id",
		})
		return
	}
	var req struct {
		SourceBaseURL string `json:"source_base_url"`
		Apply         bool   `json:"apply"`
		AutoCategory  bool   `json:"auto_category"`
		Provider      string `json:"provider"`
	}
	if err := c.ShouldBindJSON(&req); err != nil && err != io.EOF {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid JSON", Error: err.Error()})
		return
	}
	if req.SourceBaseURL == "" {
		req.SourceBaseURL = "https://fanucworld.com"
	}
	// default auto category
	autoCategory := true
	if !req.AutoCategory { // only false if explicitly provided
		autoCategory = false
	}

	db := config.GetDB()
	var product models.Product
	if err := db.Preload("Category").First(&product, "id = ?", productID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "Product not found", Error: "product_not_found"})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Database error", Error: err.Error()})
		return
	}

	var extracted *services.ImportedSEO
	var candidate string
	attempted := []string{}
	if strings.ToLower(strings.TrimSpace(req.Provider)) == "ebay" {
		tmp, src, eerr := services.ImportFromEbay(product.SKU)
		if eerr == nil && tmp != nil {
			extracted = tmp
			candidate = src
		}
		if candidate != "" {
			attempted = append(attempted, candidate)
		}
	} else {
		// Build candidates from provided base or full URL + SKU variants
		candidates, _ := buildCandidates(req.SourceBaseURL, product.SKU)
		attempted = append(attempted, candidates...)
		for _, cand := range candidates {
			candidate = cand
			tmp, err := services.ExtractFromURL(cand)
			if err != nil {
				continue
			}
			if strings.Contains(strings.ToLower(tmp.Title), "tie industrial - fanucworld.com") {
				continue
			}
			if strings.Contains(strings.ToLower(tmp.MetaDescription), "warning: target url returned error") {
				continue
			}
			extracted = tmp
			break
		}
	}
	if extracted == nil {
		c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "No matching source page found", Data: map[string]interface{}{"tried_urls": attempted}, Error: "not_found"})
		return
	}
	// Build suggestion
	suggestion := map[string]interface{}{
		"source_url":               candidate,
		"suggest_meta_title":       extracted.Title,
		"suggest_meta_description": extracted.MetaDescription,
		"suggest_meta_keywords":    extracted.MetaKeywords,
		"suggest_description_html": extracted.DescriptionHTML,
		"suggest_category":         extracted.CategoryGuess,
		"product_jsonld":           extracted.ProductJSONLD,
		"tried_urls":               attempted,
	}

	if !req.Apply {
		c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Imported SEO suggestions", Data: suggestion})
		return
	}

	// Apply minimal safe fields
	product.MetaTitle = extracted.Title
	if extracted.MetaDescription != "" {
		product.MetaDescription = extracted.MetaDescription
	}
	if extracted.MetaKeywords != "" {
		product.MetaKeywords = extracted.MetaKeywords
	}
	if extracted.DescriptionHTML != "" {
		// The administrator's description wins. The imported copy stays available
		// in the suggestion payload, but it is never appended next to existing
		// text: doing so published the same description twice on the page.
		product.Description = preferExistingDescription(product.Description, extracted.DescriptionHTML)
	}
	// Auto category is read-only and database-authoritative. A web source may
	// suggest a label, but it cannot create a taxonomy node or publish an
	// unverified product.
	if autoCategory {
		model := services.NormalizeProductModel(product.Model)
		if model == "" {
			model = services.NormalizeProductModel(product.PartNumber)
		}
		if model == "" {
			model = services.NormalizeProductModel(product.SKU)
		}
		classification, _, _ := services.ResolveProductCategoryWithWebEvidence(c.Request.Context(), product.Brand, model)
		if services.NormalizeBrandKey(product.Brand) == "" && classification.BrandKey != "" {
			product.Brand = services.CanonicalBrandName(classification.BrandKey)
		}
		categoryID, categoryErr := services.ResolveExistingCategoryForInference(db, classification, extracted.CategoryGuess)
		if categoryErr != nil {
			product.IsActive = false
			suggestion["classification_status"] = "unresolved"
			suggestion["classification_message"] = categoryErr.Error()
		} else {
			product.CategoryID = categoryID
			suggestion["classification_status"] = "verified_existing_category"
		}
	}
	if err := db.Save(&product).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to apply imported SEO", Error: err.Error()})
		return
	}
	suggestion["applied"] = true
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "SEO imported and applied", Data: suggestion})
}

// buildCandidates accepts either a base domain or a direct product URL and produces a ranked candidate list
func buildCandidates(source string, sku string) ([]string, []string) {
	s := strings.TrimSpace(source)
	// if user provided a direct product URL, normalize and expand
	if strings.Contains(s, "/product/") || strings.Contains(s, "/products/") {
		if !strings.HasPrefix(s, "http://") && !strings.HasPrefix(s, "https://") {
			s = "https://" + s
		}
		list := []string{s}
		if u, err := neturl.Parse(s); err == nil {
			segs := strings.Split(strings.Trim(u.Path, "/"), "/")
			if len(segs) >= 2 {
				last := segs[len(segs)-1]
				base := u.Scheme + "://" + u.Host
				// toggle www
				hostNoWWW := strings.TrimPrefix(u.Host, "www.")
				hostWWW := u.Host
				if !strings.HasPrefix(u.Host, "www.") {
					hostWWW = "www." + u.Host
				}
				// alt fanuc- prefix
				alt := last
				if strings.HasPrefix(last, "fanuc-") {
					alt = strings.TrimPrefix(last, "fanuc-")
				} else {
					alt = "fanuc-" + last
				}
				list = append(list,
					base+"/products/"+strings.ToLower(last)+"/",
					base+"/products/"+strings.ToLower(alt)+"/",
					u.Scheme+"://"+hostWWW+"/products/"+strings.ToLower(last)+"/",
					u.Scheme+"://"+hostWWW+"/products/"+strings.ToLower(alt)+"/",
					u.Scheme+"://"+hostNoWWW+"/products/"+strings.ToLower(last)+"/",
					u.Scheme+"://"+hostNoWWW+"/products/"+strings.ToLower(alt)+"/",
				)
			}
		}
		// de-dup
		uniq := map[string]bool{}
		out := []string{}
		for _, it := range list {
			it = strings.TrimSpace(it)
			if it == "" {
				continue
			}
			if !uniq[it] {
				uniq[it] = true
				out = append(out, it)
			}
		}
		return out, out
	}
	// else treat as base domain
	candidate, tried2, _ := services.FindCandidateURL(s, sku)
	if candidate != "" {
		return append([]string{candidate}, tried2...), tried2
	}
	return tried2, tried2
}

// GetProduct returns a single product by ID
func (pc *ProductController) GetProduct(c *gin.Context) {
	raw := strings.TrimSpace(c.Param("id"))

	var product models.Product
	db := config.GetDB()

	// GORM renders the condition argument of First(&dest, cond) as raw SQL when
	// cond is a string. A non-numeric segment such as /products/SAP-10561 was
	// therefore sent as "WHERE id = SAP - 10561" and failed with "Unknown column
	// 'SAP'" (HTTP 500, plus a SQL-injection surface). Numeric segments keep the
	// primary-key lookup; anything else goes through the tolerant SKU finder so
	// links built from a SKU still resolve.
	var lookupErr error
	if id, parseErr := strconv.ParseUint(raw, 10, 64); parseErr == nil && id > 0 {
		lookupErr = withProductPreloads(db).Where("id = ?", id).First(&product).Error
	} else if raw != "" {
		product, lookupErr = findProductBySKUInternal(raw)
	} else {
		lookupErr = gorm.ErrRecordNotFound
	}

	if lookupErr != nil {
		if lookupErr == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{
				Success: false,
				Message: "Product not found",
				Error:   "product_not_found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Database error",
			Error:   lookupErr.Error(),
		})
		return
	}

	// Convert to response format with deserialized image URLs
	productResponse := convertToProductResponse(product, strings.Contains(c.FullPath(), "/public/"))

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Product retrieved successfully",
		Data:    productResponse,
	})
}

// GetProductBySKU returns a single product by SKU
func (pc *ProductController) GetProductBySKU(c *gin.Context) {
	sku := c.Param("sku")

	product, err := findProductBySKUInternal(sku)
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "Product not found", Error: "product_not_found"})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Database error", Error: err.Error()})
		return
	}

	// Convert to response format with deserialized image URLs
	productResponse := convertToProductResponse(product, strings.Contains(c.FullPath(), "/public/"))

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Product retrieved successfully",
		Data:    productResponse,
	})
}

// GetProductBySKUQuery supports query param (safe for SKUs containing '/')
func (pc *ProductController) GetProductBySKUQuery(c *gin.Context) {
	sku := c.Query("sku")
	if strings.TrimSpace(sku) == "" {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Missing sku parameter", Error: "invalid_request"})
		return
	}
	product, err := findProductBySKUInternal(sku)
	if err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "Product not found", Error: "product_not_found"})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Database error", Error: err.Error()})
		return
	}
	productResponse := convertToProductResponse(product, strings.Contains(c.FullPath(), "/public/"))
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Product retrieved successfully", Data: productResponse})
}

// BulkUpdateReq is the payload for the product bulk update endpoint. Flag
// updates and commerce-field fills share the same selection (explicit
// IDs/SKUs or filters) so an operator can select a category and apply the
// shipping/warranty promise in one action.
type BulkUpdateReq struct {
	IDs        []uint   `json:"ids"`
	SKUs       []string `json:"skus"`
	IsActive   *bool    `json:"is_active"`
	IsFeatured *bool    `json:"is_featured"`
	SEONoIndex *bool    `json:"seo_noindex"`
	// Optional filters to select all matching records
	Search             string `json:"search"`
	CategoryID         string `json:"category_id"`
	IncludeDescendants bool   `json:"include_descendants"`
	Status             string `json:"status"`     // "active" | "inactive" | "all" | ""
	Featured           string `json:"featured"`   // "true" | "false" | ""
	BatchSize          int    `json:"batch_size"` // optional, default 500

	// Optional commerce / commercial-promise columns. Nil means "leave as is".
	WarrantyPeriod       *string `json:"warranty_period"`
	LeadTime             *string `json:"lead_time"`
	ConditionType        *string `json:"condition_type"`
	OriginCountry        *string `json:"origin_country"`
	Manufacturer         *string `json:"manufacturer"`
	PackagingInfo        *string `json:"packaging_info"`
	Certifications       *string `json:"certifications"`
	Dimensions           *string `json:"dimensions"`
	MinimumOrderQuantity *int    `json:"minimum_order_quantity"`
	// FillFromCommercePolicy applies the admin-editable shipping / warranty
	// promise (for example lead time "4-5 DAYS") to the whole selection.
	FillFromCommercePolicy bool `json:"fill_from_commerce_policy"`
	// OnlyIfEmpty fills blank columns only, so published copy is never replaced
	// by a batch operation.
	OnlyIfEmpty bool `json:"only_if_empty"`
}

// commerceBulkField is a single column/value pair applied by a batch fill. The
// zero value carries no opinion, which is how "leave existing published copy
// alone" is expressed (see onlyIfEmpty).
type commerceBulkField struct {
	Column string
	Value  interface{}
	// EmptyPredicate overrides how a "blank" value is detected.
	EmptyPredicate string
}

// applyCommerceBulkFields writes each field as its own UPDATE so that, when
// onlyIfEmpty is set, a column that already carries published content is never
// overwritten. This keeps bulk SEO/commercial fills safe for indexed pages.
func applyCommerceBulkFields(scope func(ids []uint) *gorm.DB, batchIDs []uint, fields []commerceBulkField, onlyIfEmpty bool) (int64, error) {
	var total int64
	for _, field := range fields {
		query := scope(batchIDs)
		if onlyIfEmpty {
			predicate := field.EmptyPredicate
			if predicate == "" {
				predicate = field.Column + " IS NULL OR " + field.Column + " = ''"
			}
			query = query.Where(predicate)
		}
		res := query.Updates(map[string]interface{}{field.Column: field.Value})
		if res.Error != nil {
			return total, res.Error
		}
		total += res.RowsAffected
	}
	return total, nil
}

// commerceBulkFields collects the optional commerce/commercial-promise columns
// from the request. Shipping parameters such as "4-5 DAYS" are filled this way.
func (r *BulkUpdateReq) commerceBulkFields() []commerceBulkField {
	fields := make([]commerceBulkField, 0, 10)
	if r.WarrantyPeriod != nil {
		fields = append(fields, commerceBulkField{Column: "warranty_period", Value: strings.TrimSpace(*r.WarrantyPeriod)})
	}
	if r.LeadTime != nil {
		fields = append(fields, commerceBulkField{Column: "lead_time", Value: strings.TrimSpace(*r.LeadTime)})
	}
	if r.ConditionType != nil {
		fields = append(fields, commerceBulkField{Column: "condition_type", Value: normalizeBulkConditionType(*r.ConditionType)})
	}
	if r.OriginCountry != nil {
		fields = append(fields, commerceBulkField{Column: "origin_country", Value: strings.TrimSpace(*r.OriginCountry)})
	}
	if r.Manufacturer != nil {
		fields = append(fields, commerceBulkField{Column: "manufacturer", Value: strings.TrimSpace(*r.Manufacturer)})
	}
	if r.PackagingInfo != nil {
		fields = append(fields, commerceBulkField{Column: "packaging_info", Value: strings.TrimSpace(*r.PackagingInfo)})
	}
	if r.Certifications != nil {
		fields = append(fields, commerceBulkField{Column: "certifications", Value: strings.TrimSpace(*r.Certifications)})
	}
	if r.Dimensions != nil {
		fields = append(fields, commerceBulkField{Column: "dimensions", Value: strings.TrimSpace(*r.Dimensions)})
	}
	if r.MinimumOrderQuantity != nil && *r.MinimumOrderQuantity > 0 {
		fields = append(fields, commerceBulkField{
			Column:         "minimum_order_quantity",
			Value:          *r.MinimumOrderQuantity,
			EmptyPredicate: "minimum_order_quantity IS NULL OR minimum_order_quantity = 0",
		})
	}
	if r.FillFromCommercePolicy {
		policy := services.CurrentCommercePolicy()
		if !r.hasField("warranty_period") {
			fields = append(fields, commerceBulkField{Column: "warranty_period", Value: policy.DefaultWarrantyPeriod})
		}
		if !r.hasField("lead_time") {
			fields = append(fields, commerceBulkField{Column: "lead_time", Value: policy.DefaultLeadTime})
		}
	}
	return fields
}

func (r *BulkUpdateReq) hasField(column string) bool {
	switch column {
	case "warranty_period":
		return r.WarrantyPeriod != nil
	case "lead_time":
		return r.LeadTime != nil
	default:
		return false
	}
}

func normalizeBulkConditionType(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "refurbished":
		return "refurbished"
	case "used":
		return "used"
	default:
		return "new"
	}
}

// bulkUpdateCacheFlush coalesces cache invalidation: the admin UI sends a
// select-all update as hundreds of batches, and purging Redis/Cloudflare after
// every batch only thrashed the cache.
var bulkUpdateCacheFlush = newTrailingDebouncer(5*time.Second, func() {
	services.InvalidatePublicCaches(context.Background(), "product:bulk-update", nil)
})

type trailingDebouncer struct {
	mu    sync.Mutex
	timer *time.Timer
	delay time.Duration
	fn    func()
}

func newTrailingDebouncer(delay time.Duration, fn func()) *trailingDebouncer {
	return &trailingDebouncer{delay: delay, fn: fn}
}

// Trigger runs fn once, delay after the most recent call.
func (d *trailingDebouncer) Trigger() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.timer != nil {
		d.timer.Stop()
	}
	d.timer = time.AfterFunc(d.delay, d.fn)
}

// BulkUpdateProducts allows updating is_active / is_featured for multiple products
func (pc *ProductController) BulkUpdateProducts(c *gin.Context) {
	var req BulkUpdateReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid request data",
			Error:   err.Error(),
		})
		return
	}

	// Allow either explicit IDs/SKUs OR query filters (for select-all use case)

	// Build updates
	updates := map[string]interface{}{}
	if req.IsActive != nil {
		updates["is_active"] = *req.IsActive
	}
	if req.IsFeatured != nil {
		updates["is_featured"] = *req.IsFeatured
	}
	if req.SEONoIndex != nil {
		updates["seo_noindex"] = *req.SEONoIndex
	}
	commerceFields := req.commerceBulkFields()
	if len(updates) == 0 && len(commerceFields) == 0 {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "No fields to update",
			Error:   "invalid_request",
		})
		return
	}

	db := config.GetDB()
	hasExplicitSelection := len(req.IDs) > 0 || len(req.SKUs) > 0

	// scope rebuilds the selection for every UPDATE so conditions are never
	// leaked between statements.
	scope := func(batchIDs []uint) *gorm.DB {
		query := db.Model(&models.Product{})
		if len(batchIDs) > 0 {
			return query.Where("id IN ?", batchIDs)
		}
		if len(req.IDs) > 0 {
			query = query.Where("id IN ?", req.IDs)
		}
		if len(req.SKUs) > 0 {
			query = query.Or("sku IN ?", req.SKUs)
		}
		if hasExplicitSelection {
			return query
		}
		if req.CategoryID != "" {
			if req.IncludeDescendants {
				rootID, err := strconv.ParseUint(req.CategoryID, 10, 32)
				if err == nil && rootID > 0 {
					ids, derr := getDescendantCategoryIDs(db, uint(rootID))
					if derr == nil && len(ids) > 0 {
						query = query.Where("category_id IN ?", ids)
					} else {
						query = query.Where("category_id = ?", req.CategoryID)
					}
				} else {
					query = query.Where("category_id = ?", req.CategoryID)
				}
			} else {
				query = query.Where("category_id = ?", req.CategoryID)
			}
		}
		if req.Search != "" {
			query = applyProductSearchFilter(query, req.Search)
		}
		if req.Status == "active" {
			query = query.Where("is_active = ?", true)
		} else if req.Status == "inactive" {
			query = query.Where("is_active = ?", false)
		}
		if req.Featured == "true" {
			query = query.Where("is_featured = ?", true)
		} else if req.Featured == "false" {
			query = query.Where("is_featured = ?", false)
		}
		return query
	}

	// If explicit IDs/SKUs provided, run a single update
	if hasExplicitSelection {
		var updated int64
		if len(updates) > 0 {
			res := scope(nil).Updates(updates)
			if res.Error != nil {
				c.JSON(http.StatusInternalServerError, models.APIResponse{
					Success: false,
					Message: "Failed to update products",
					Error:   res.Error.Error(),
				})
				return
			}
			updated += res.RowsAffected
		}
		if len(commerceFields) > 0 {
			count, err := applyCommerceBulkFields(scope, nil, commerceFields, req.OnlyIfEmpty)
			if err != nil {
				c.JSON(http.StatusInternalServerError, models.APIResponse{
					Success: false,
					Message: "Failed to update product commerce fields",
					Error:   err.Error(),
				})
				return
			}
			updated += count
		}
		// Keep the user-facing request fast; cache invalidation is best-effort.
		bulkUpdateCacheFlush.Trigger()

		c.JSON(http.StatusOK, models.APIResponse{
			Success: true,
			Message: "Products updated successfully",
			Data:    map[string]int64{"updated": updated},
		})
		return
	}

	// Otherwise, apply filters in batches to avoid timeouts/locks
	batchSize := req.BatchSize
	if batchSize <= 0 {
		batchSize = 500
	}

	var totalUpdated int64 = 0
	var batch []models.Product

	if err := scope(nil).FindInBatches(&batch, batchSize, func(txBatch *gorm.DB, _ int) error {
		// collect IDs
		ids := make([]uint, 0, len(batch))
		for _, p := range batch {
			ids = append(ids, p.ID)
		}
		if len(ids) == 0 {
			return nil
		}
		if len(updates) > 0 {
			res := db.Model(&models.Product{}).Where("id IN ?", ids).Updates(updates)
			if res.Error != nil {
				return res.Error
			}
			totalUpdated += res.RowsAffected
		}
		if len(commerceFields) > 0 {
			count, err := applyCommerceBulkFields(scope, ids, commerceFields, req.OnlyIfEmpty)
			if err != nil {
				return err
			}
			totalUpdated += count
		}
		return nil
	}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to update products in batches",
			Error:   err.Error(),
		})
		return
	}

	// Keep the user-facing request fast; cache invalidation is best-effort.
	bulkUpdateCacheFlush.Trigger()

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Products updated successfully",
		Data:    map[string]int64{"updated": totalUpdated},
	})
}

// CreateProduct creates a new product
func (pc *ProductController) CreateProduct(c *gin.Context) {
	var req models.ProductCreateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid request data",
			Error:   err.Error(),
		})
		return
	}

	db := config.GetDB()
	result, upsertErr := services.CreateProductFromRequest(db, req)
	if upsertErr != nil {
		status := http.StatusInternalServerError
		switch upsertErr.Code {
		case "sku_exists":
			status = http.StatusConflict
		case "category_required", "category_not_found", "invalid_image_urls":
			status = http.StatusBadRequest
		}
		c.JSON(status, models.APIResponse{Success: false, Message: upsertErr.Message, Error: upsertErr.Code})
		return
	}

	product := result.Product
	// Manual admin saves are authoritative: an operator who enables a product
	// keeps it enabled even when the model-only classifier is unresolved.
	if _, err := optimizeProductAfterSaveWithCategoryMap(db, product.ID, nil, automaticProductOptimizationOptions{PreserveActivation: true}); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Product created but automatic SEO optimization failed",
			Error:   err.Error(),
		})
		return
	}

	productPath := result.NewPath
	services.InvalidatePublicCaches(c.Request.Context(), "product:create", []string{productPath})
	services.TriggerNextRevalidate([]string{product.SKU}, []string{productPath}, true)

	go func(sku string) {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		services.SubmitProductURLBestEffort(ctx, db, sku)
	}(product.SKU)

	if err := db.Select("id,sku,name,slug,short_description,description,price,compare_price,stock_quantity,weight,dimensions,brand,model,part_number,warranty_period,lead_time,origin_country,technical_specs,datasheet_url,category_id,is_active,is_featured,meta_title,meta_description,meta_keywords,disable_auto_seo,image_urls,created_at,updated_at").Preload("Category").First(&product, product.ID).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Product created but failed to load result", Error: err.Error()})
		return
	}

	c.JSON(http.StatusCreated, models.APIResponse{Success: true, Message: "Product created successfully", Data: product})

}

// UpdateProduct updates an existing product
func (pc *ProductController) UpdateProduct(c *gin.Context) {
	id, err := parseUintParam(c.Param("id"))
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid ID", Error: "invalid_id"})
		return
	}

	var req models.ProductCreateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid request data",
			Error:   err.Error(),
		})
		return
	}

	db := config.GetDB()
	result, upsertErr := services.UpdateProductFromRequest(db, id, req)
	if upsertErr != nil {
		status := http.StatusInternalServerError
		switch upsertErr.Code {
		case "product_not_found":
			status = http.StatusNotFound
		case "sku_exists":
			status = http.StatusConflict
		case "category_required", "category_not_found", "invalid_image_urls":
			status = http.StatusBadRequest
		}
		c.JSON(status, models.APIResponse{Success: false, Message: upsertErr.Message, Error: upsertErr.Code})
		return
	}

	product := result.Product
	if _, err := optimizeProductAfterSaveWithCategoryMap(db, product.ID, nil, automaticProductOptimizationOptions{PreserveActivation: true}); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Product updated but automatic SEO optimization failed",
			Error:   err.Error(),
		})
		return
	}

	paths := []string{result.NewPath}
	if strings.TrimSpace(result.OldPath) != "" && result.OldPath != result.NewPath {
		paths = append(paths, result.OldPath)
	}
	skus := []string{product.SKU}
	if strings.TrimSpace(result.OldSKU) != "" && result.OldSKU != product.SKU {
		skus = append(skus, result.OldSKU)
	}
	services.InvalidatePublicCaches(c.Request.Context(), "product:update", paths)
	services.TriggerNextRevalidate(skus, paths, true)

	go func(sku string) {
		ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
		defer cancel()
		services.SubmitProductURLBestEffort(ctx, db, sku)
	}(product.SKU)

	if err := db.Select("id,sku,name,slug,short_description,description,price,compare_price,stock_quantity,weight,dimensions,brand,model,part_number,warranty_period,lead_time,origin_country,technical_specs,datasheet_url,category_id,is_active,is_featured,meta_title,meta_description,meta_keywords,disable_auto_seo,image_urls,created_at,updated_at").Preload("Category").First(&product, product.ID).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Product updated but failed to load result", Error: err.Error()})
		return
	}

	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Product updated successfully", Data: product})

}

// DeleteProduct deletes a product
func (pc *ProductController) DeleteProduct(c *gin.Context) {
	id, parseErr := strconv.ParseUint(c.Param("id"), 10, 32)
	if parseErr != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid product ID",
			Error:   "invalid_id",
		})
		return
	}

	db := config.GetDB()

	// Check if product exists
	var product models.Product
	if err := db.First(&product, "id = ?", id).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{
				Success: false,
				Message: "Product not found",
				Error:   "product_not_found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Database error",
			Error:   err.Error(),
		})
		return
	}

	// Delete related records first to avoid foreign key constraints
	// Product images are primarily stored in the JSON field; legacy relations and
	// explicit external-image trust are cleaned separately where applicable.

	// Delete product attributes
	if err := db.Where("product_id = ?", id).Delete(&models.ProductAttribute{}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to delete product attributes",
			Error:   err.Error(),
		})
		return
	}

	// Delete product translations
	if err := db.Where("product_id = ?", id).Delete(&models.ProductTranslation{}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to delete product translations",
			Error:   err.Error(),
		})
		return
	}

	// Delete purchase links
	if err := db.Where("product_id = ?", id).Delete(&models.PurchaseLink{}).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to delete purchase links",
			Error:   err.Error(),
		})
		return
	}

	if err := services.ClearExplicitProductImageTrust(db, product.ID); err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to delete product image trust records", Error: err.Error()})
		return
	}

	// Finally delete the product
	if err := db.Delete(&product).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to delete product",
			Error:   err.Error(),
		})
		return
	}

	productPath := services.BuildProductPublicPath(product.SKU)

	// Invalidate caches (Redis + optional Cloudflare)
	services.InvalidatePublicCaches(c.Request.Context(), "product:delete", []string{productPath})

	// Trigger Next.js ISR revalidation
	services.TriggerNextRevalidate([]string{product.SKU}, []string{productPath}, true)

	// If this product came from the draft queue, make that exact draft usable
	// again after deletion. The AI proposal and source evidence stay intact; only
	// the publication linkage/state is cleared. This is relation/SKU based, never
	// fuzzy title matching.
	_ = db.Model(&models.EbayImportDraft{}).
		Where("imported_product_id = ?", product.ID).
		Updates(map[string]any{
			"status":              services.EbayDraftStatusPending,
			"imported_product_id": nil,
			"imported_at":         nil,
			"confirmed_at":        nil,
			"confirmed_by":        nil,
			"matched_product_id":  nil,
			"match_status":        services.EbayDraftMatchNewUnique,
			"match_score":         0,
			"match_reason":        "Product was deleted; draft reopened for manual import",
			"failure_reason":      "",
			"import_action":       "create_new",
			"ai_review_status":    gorm.Expr("CASE WHEN proposed_category_id IS NOT NULL AND proposed_category_id > 0 THEN ? ELSE '' END", services.EbayAIReviewReady),
			"taxonomy_status":     gorm.Expr("CASE WHEN proposed_category_id IS NOT NULL AND proposed_category_id > 0 THEN ? ELSE ? END", services.EbayDraftTaxonomyMatched, services.EbayDraftTaxonomyNeedsReview),
			"ai_review_error":     "",
			"updated_at":          time.Now().UTC(),
		})

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Product deleted successfully",
	})
}

// AddImage adds an image URL to a product
func (pc *ProductController) AddImage(c *gin.Context) {
	productID, parseErr := strconv.ParseUint(c.Param("id"), 10, 32)
	if parseErr != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid product ID",
			Error:   "invalid_id",
		})
		return
	}

	var req models.ImageReq
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid request data",
			Error:   err.Error(),
		})
		return
	}

	db := config.GetDB()

	// Check if product exists
	var product models.Product
	if err := db.First(&product, "id = ?", productID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{
				Success: false,
				Message: "Product not found",
				Error:   "product_not_found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Database error",
			Error:   err.Error(),
		})
		return
	}

	// Since we're now using JSON field for images, we need to update the image_urls field
	// Get current image URLs
	var currentURLs []string
	if product.ImageURLs != "" && product.ImageURLs != "[]" {
		if err := json.Unmarshal([]byte(product.ImageURLs), &currentURLs); err != nil {
			currentURLs = []string{}
		}
	}

	// Add new image URL
	if req.IsPrimary {
		// If this is primary, add it at the beginning
		currentURLs = append([]string{req.URL}, currentURLs...)
	} else {
		// Add at the end
		currentURLs = append(currentURLs, req.URL)
	}

	// Update the product with new image URLs
	imageURLsBytes, err := json.Marshal(currentURLs)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to serialize image URLs",
			Error:   err.Error(),
		})
		return
	}

	tx := db.Begin()
	if tx.Error != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to start product image update",
			Error:   tx.Error.Error(),
		})
		return
	}
	if err := tx.Model(&models.Product{}).Where("id = ?", product.ID).Update("image_urls", string(imageURLsBytes)).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to update product images",
			Error:   err.Error(),
		})
		return
	}
	if err := services.MarkExplicitProductImageTrusted(tx, product.ID, req.URL, req.Source, c.GetUint("user_id")); err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to record product image source", Error: err.Error()})
		return
	}
	if err := tx.Commit().Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to commit product image update", Error: err.Error()})
		return
	}

	c.JSON(http.StatusCreated, models.APIResponse{
		Success: true,
		Message: "Image added successfully",
		Data: map[string]interface{}{
			"url":        req.URL,
			"is_primary": req.IsPrimary,
			"alt_text":   req.AltText,
		},
	})
}

// GetProductImages returns all images for a product (from JSON field)
func (pc *ProductController) GetProductImages(c *gin.Context) {
	productID, parseErr := strconv.ParseUint(c.Param("id"), 10, 32)
	if parseErr != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid product ID",
			Error:   "invalid_id",
		})
		return
	}

	db := config.GetDB()

	// Get product
	var product models.Product
	if err := db.First(&product, "id = ?", productID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{
				Success: false,
				Message: "Product not found",
				Error:   "product_not_found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Database error",
			Error:   err.Error(),
		})
		return
	}

	// Parse image URLs from JSON
	var imageURLs []string
	if product.ImageURLs != "" && product.ImageURLs != "[]" {
		if err := json.Unmarshal([]byte(product.ImageURLs), &imageURLs); err != nil {
			imageURLs = []string{}
		}
	}

	// Convert to response format
	var images []map[string]interface{}
	for i, url := range imageURLs {
		images = append(images, map[string]interface{}{
			"id":         i + 1, // Fake ID for compatibility
			"url":        url,
			"is_primary": i == 0, // First image is primary
			"sort_order": i,
		})
	}

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Product images retrieved successfully",
		Data:    images,
	})
}

// DeleteImage deletes a specific image from a product (by URL or index)
func (pc *ProductController) DeleteImage(c *gin.Context) {
	productID, parseErr := strconv.ParseUint(c.Param("id"), 10, 32)
	if parseErr != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{
			Success: false,
			Message: "Invalid product ID",
			Error:   "invalid_id",
		})
		return
	}
	imageIndex := c.Param("imageIndex") // Changed from imageId to imageIndex

	db := config.GetDB()

	// Get product
	var product models.Product
	if err := db.First(&product, "id = ?", productID).Error; err != nil {
		if err == gorm.ErrRecordNotFound {
			c.JSON(http.StatusNotFound, models.APIResponse{
				Success: false,
				Message: "Product not found",
				Error:   "product_not_found",
			})
			return
		}
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Database error",
			Error:   err.Error(),
		})
		return
	}

	// Parse current image URLs
	var currentURLs []string
	if product.ImageURLs != "" && product.ImageURLs != "[]" {
		if err := json.Unmarshal([]byte(product.ImageURLs), &currentURLs); err != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to parse image URLs",
				Error:   err.Error(),
			})
			return
		}
	}

	// Convert imageIndex to int
	var index int
	if _, err := fmt.Sscanf(imageIndex, "%d", &index); err != nil || index < 0 || index >= len(currentURLs) {
		c.JSON(http.StatusNotFound, models.APIResponse{
			Success: false,
			Message: "Image not found",
			Error:   "image_not_found",
		})
		return
	}

	// Remove image at index
	removedURL := currentURLs[index]
	currentURLs = append(currentURLs[:index], currentURLs[index+1:]...)

	// Update product
	imageURLsBytes, err := json.Marshal(currentURLs)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to serialize image URLs",
			Error:   err.Error(),
		})
		return
	}

	tx := db.Begin()
	if tx.Error != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to start product image update", Error: tx.Error.Error()})
		return
	}
	if err := tx.Model(&models.Product{}).Where("id = ?", product.ID).Update("image_urls", string(imageURLsBytes)).Error; err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to update product",
			Error:   err.Error(),
		})
		return
	}
	if err := services.RemoveExplicitProductImageTrust(tx, product.ID, removedURL); err != nil {
		tx.Rollback()
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to update product image trust", Error: err.Error()})
		return
	}
	if err := tx.Commit().Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to commit product image update", Error: err.Error()})
		return
	}

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Image deleted successfully",
	})
}

// BulkAutoImportSEO runs auto-import for multiple products by IDs or SKUs
// POST /api/v1/admin/seo/bulk-import
// Body: { "product_ids": [1,2], "skus": ["A16B-..."], "source_base_url": "https://fanucworld.com/products/", "apply": true, "auto_category": true, "limit": 50 }
func (pc *ProductController) BulkAutoImportSEO(c *gin.Context) {
	var req struct {
		ProductIDs    []int    `json:"product_ids"`
		SKUs          []string `json:"skus"`
		SourceBaseURL string   `json:"source_base_url"`
		Apply         bool     `json:"apply"`
		AutoCategory  bool     `json:"auto_category"`
		Limit         int      `json:"limit"`
		Provider      string   `json:"provider"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid request", Error: err.Error()})
		return
	}
	if req.SourceBaseURL == "" {
		req.SourceBaseURL = "https://fanucworld.com/products/"
	}
	if req.Limit <= 0 || req.Limit > 500 {
		req.Limit = 50
	}

	db := config.GetDB()
	type target struct {
		ID  uint
		SKU string
	}
	targets := []target{}

	if len(req.ProductIDs) > 0 {
		var prods []models.Product
		if err := db.Where("id IN ?", req.ProductIDs).Find(&prods).Error; err == nil {
			for _, p := range prods {
				targets = append(targets, target{ID: p.ID, SKU: p.SKU})
			}
		}
	}
	if len(req.SKUs) > 0 {
		var prods []models.Product
		if err := db.Where("sku IN ?", req.SKUs).Find(&prods).Error; err == nil {
			for _, p := range prods {
				targets = append(targets, target{ID: p.ID, SKU: p.SKU})
			}
		}
	}
	if len(targets) > req.Limit {
		targets = targets[:req.Limit]
	}
	if len(targets) == 0 {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "No targets to import"})
		return
	}

	results := make([]map[string]interface{}, 0, len(targets))
	for _, t := range targets {
		var product models.Product
		if err := db.First(&product, t.ID).Error; err != nil {
			results = append(results, map[string]interface{}{"product_id": t.ID, "sku": t.SKU, "status": "error", "error": "product_not_found"})
			continue
		}
		var candidate string
		var extracted *services.ImportedSEO
		if strings.ToLower(strings.TrimSpace(req.Provider)) == "ebay" {
			tmp, src, err := services.ImportFromEbay(product.SKU)
			if err == nil && tmp != nil {
				extracted = tmp
				candidate = src
			}
		} else {
			candidates, _ := buildCandidates(req.SourceBaseURL, product.SKU)
			for _, cand := range candidates {
				candidate = cand
				tmp, err := services.ExtractFromURL(cand)
				if err != nil {
					continue
				}
				if strings.Contains(strings.ToLower(tmp.Title), "tie industrial - fanucworld.com") {
					continue
				}
				extracted = tmp
				break
			}
			if extracted == nil {
				results = append(results, map[string]interface{}{"product_id": t.ID, "sku": t.SKU, "status": "not_found", "tried": candidates})
				continue
			}
		}
		if req.Apply {
			product.MetaTitle = extracted.Title
			if extracted.MetaDescription != "" {
				product.MetaDescription = extracted.MetaDescription
			}
			if extracted.MetaKeywords != "" {
				product.MetaKeywords = extracted.MetaKeywords
			}
			if extracted.DescriptionHTML != "" {
				product.Description = preferExistingDescription(product.Description, extracted.DescriptionHTML)
			}
			if req.AutoCategory {
				model := services.NormalizeProductModel(product.Model)
				if model == "" {
					model = services.NormalizeProductModel(product.PartNumber)
				}
				if model == "" {
					model = services.NormalizeProductModel(product.SKU)
				}
				classification, _, _ := services.ResolveProductCategoryWithWebEvidence(c.Request.Context(), product.Brand, model)
				if services.NormalizeBrandKey(product.Brand) == "" && classification.BrandKey != "" {
					product.Brand = services.CanonicalBrandName(classification.BrandKey)
				}
				categoryID, categoryErr := services.ResolveExistingCategoryForInference(db, classification, extracted.CategoryGuess)
				if categoryErr != nil {
					product.IsActive = false
					_ = db.Save(&product).Error
					results = append(results, map[string]interface{}{"product_id": t.ID, "sku": t.SKU, "status": "unresolved", "classification_message": categoryErr.Error(), "source_url": candidate})
					continue
				}
				product.CategoryID = categoryID
			}
			_ = db.Save(&product).Error
		}
		status := "fetched"
		if req.Apply {
			status = "applied"
		}
		results = append(results, map[string]interface{}{"product_id": t.ID, "sku": t.SKU, "status": status, "source_url": candidate})
	}

	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Bulk import completed", Data: results})
}
