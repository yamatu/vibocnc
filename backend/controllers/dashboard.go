package controllers

import (
	"net/http"
	"strconv"
	"sync"
	"time"

	"fanuc-backend/config"
	"fanuc-backend/models"

	"github.com/gin-gonic/gin"
)

const (
	dashboardStatsCacheTTL   = 20 * time.Second
	dashboardRevenueCacheTTL = 30 * time.Second
)

type cachedDashboardStats struct {
	data      DashboardStats
	expiresAt time.Time
}

type cachedRevenueSeries struct {
	data      []RevenueData
	expiresAt time.Time
}

type DashboardController struct {
	statsMu       sync.RWMutex
	statsCache    *cachedDashboardStats
	revenueMu     sync.RWMutex
	revenueCaches map[string]cachedRevenueSeries
}

func NewDashboardController() *DashboardController {
	return &DashboardController{
		revenueCaches: make(map[string]cachedRevenueSeries),
	}
}

type DashboardStats struct {
	TotalProducts      int64   `json:"total_products"`
	ActiveProducts     int64   `json:"active_products"`
	FeaturedProducts   int64   `json:"featured_products"`
	TotalCategories    int64   `json:"total_categories"`
	TotalOrders        int64   `json:"total_orders"`
	PendingOrders      int64   `json:"pending_orders"`
	CompletedOrders    int64   `json:"completed_orders"`
	MonthlyOrders      int64   `json:"monthly_orders"`
	TotalRevenue       float64 `json:"total_revenue"`
	MonthlyRevenue     float64 `json:"monthly_revenue"`
	TotalUsers         int64   `json:"total_users"`
	ActiveUsers        int64   `json:"active_users"`
	TotalBanners       int64   `json:"total_banners"`
	TotalPurchaseLinks int64   `json:"total_purchase_links"`
}

type RecentOrder struct {
	ID            uint      `json:"id"`
	OrderNumber   string    `json:"order_number"`
	CustomerName  string    `json:"customer_name"`
	CustomerEmail string    `json:"customer_email"`
	TotalAmount   float64   `json:"total_amount"`
	Status        string    `json:"status"`
	CreatedAt     time.Time `json:"created_at"`
}

type TopProduct struct {
	ID        uint    `json:"id"`
	Name      string  `json:"name"`
	SKU       string  `json:"sku"`
	Price     float64 `json:"price"`
	TotalSold int64   `json:"total_sold"`
	Revenue   float64 `json:"revenue"`
}

type RevenueData struct {
	Month   string  `json:"month"`
	Revenue float64 `json:"revenue"`
	Orders  int64   `json:"orders"`
}

// GetDashboardStats godoc
// @Summary Get dashboard statistics
// @Description Get dashboard statistics for admin
// @Tags admin
// @Accept json
// @Produce json
// @Security BearerAuth
// @Success 200 {object} models.APIResponse{data=DashboardStats}
// @Failure 401 {object} models.APIResponse
// @Failure 500 {object} models.APIResponse
// @Router /api/v1/admin/dashboard/stats [get]
func (c *DashboardController) GetDashboardStats(ctx *gin.Context) {
	forceRefresh := ctx.Query("refresh") == "1"
	now := time.Now()

	if !forceRefresh {
		c.statsMu.RLock()
		if c.statsCache != nil && now.Before(c.statsCache.expiresAt) {
			cached := c.statsCache.data
			c.statsMu.RUnlock()
			ctx.JSON(http.StatusOK, models.APIResponse{
				Success: true,
				Message: "Dashboard statistics retrieved successfully",
				Data:    cached,
			})
			return
		}
		c.statsMu.RUnlock()
	}

	db := config.GetDB()
	startOfMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location())
	thirtyDaysAgo := now.AddDate(0, 0, -30)

	type productAgg struct {
		TotalProducts    int64 `gorm:"column:total_products"`
		ActiveProducts   int64 `gorm:"column:active_products"`
		FeaturedProducts int64 `gorm:"column:featured_products"`
	}
	type orderAgg struct {
		TotalOrders    int64   `gorm:"column:total_orders"`
		PendingOrders  int64   `gorm:"column:pending_orders"`
		MonthlyOrders  int64   `gorm:"column:monthly_orders"`
		TotalRevenue   float64 `gorm:"column:total_revenue"`
		MonthlyRevenue float64 `gorm:"column:monthly_revenue"`
	}
	type userAgg struct {
		TotalUsers  int64 `gorm:"column:total_users"`
		ActiveUsers int64 `gorm:"column:active_users"`
	}

	var (
		prodRes            productAgg
		orderRes           orderAgg
		userRes            userAgg
		totalCategories    int64
		totalBanners       int64
		totalPurchaseLinks int64

		errProd     error
		errOrder    error
		errUser     error
		errCat      error
		errBanner   error
		errPurchase error
		wg          sync.WaitGroup
	)

	wg.Add(6)

	go func() {
		defer wg.Done()
		errProd = db.Model(&models.Product{}).
			Select(
				"COUNT(*) AS total_products, " +
					"COALESCE(SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END), 0) AS active_products, " +
					"COALESCE(SUM(CASE WHEN is_featured = 1 THEN 1 ELSE 0 END), 0) AS featured_products",
			).
			Scan(&prodRes).Error
	}()

	go func() {
		defer wg.Done()
		errOrder = db.Model(&models.Order{}).
			Select(
				"COALESCE(SUM(CASE WHEN payment_status = 'paid' AND status <> 'cancelled' THEN 1 ELSE 0 END), 0) AS total_orders, "+
					"COALESCE(SUM(CASE WHEN payment_status <> 'paid' AND status <> 'cancelled' THEN 1 ELSE 0 END), 0) AS pending_orders, "+
					"COALESCE(SUM(CASE WHEN payment_status = 'paid' AND status <> 'cancelled' AND created_at >= ? AND created_at <= ? THEN 1 ELSE 0 END), 0) AS monthly_orders, "+
					"COALESCE(SUM(CASE WHEN payment_status = 'paid' AND status <> 'cancelled' THEN total_amount ELSE 0 END), 0) AS total_revenue, "+
					"COALESCE(SUM(CASE WHEN payment_status = 'paid' AND status <> 'cancelled' AND created_at >= ? AND created_at <= ? THEN total_amount ELSE 0 END), 0) AS monthly_revenue",
				startOfMonth, now, startOfMonth, now,
			).
			Scan(&orderRes).Error
	}()

	go func() {
		defer wg.Done()
		errUser = db.Model(&models.AdminUser{}).
			Select(
				"COUNT(*) AS total_users, "+
					"COALESCE(SUM(CASE WHEN last_login >= ? THEN 1 ELSE 0 END), 0) AS active_users",
				thirtyDaysAgo,
			).
			Scan(&userRes).Error
	}()

	go func() {
		defer wg.Done()
		errCat = db.Model(&models.Category{}).Count(&totalCategories).Error
	}()

	go func() {
		defer wg.Done()
		errBanner = db.Model(&models.Banner{}).Count(&totalBanners).Error
	}()

	go func() {
		defer wg.Done()
		errPurchase = db.Model(&models.PurchaseLink{}).Count(&totalPurchaseLinks).Error
	}()

	wg.Wait()

	for _, pair := range []struct {
		msg string
		err error
	}{
		{"Failed to get products count", errProd},
		{"Failed to get orders statistics", errOrder},
		{"Failed to get users count", errUser},
		{"Failed to get categories count", errCat},
		{"Failed to get banners count", errBanner},
		{"Failed to get purchase links count", errPurchase},
	} {
		if pair.err != nil {
			ctx.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: pair.msg,
				Error:   pair.err.Error(),
			})
			return
		}
	}

	stats := DashboardStats{
		TotalProducts:      prodRes.TotalProducts,
		ActiveProducts:     prodRes.ActiveProducts,
		FeaturedProducts:   prodRes.FeaturedProducts,
		TotalCategories:    totalCategories,
		TotalOrders:        orderRes.TotalOrders,
		PendingOrders:      orderRes.PendingOrders,
		CompletedOrders:    orderRes.TotalOrders,
		MonthlyOrders:      orderRes.MonthlyOrders,
		TotalRevenue:       orderRes.TotalRevenue,
		MonthlyRevenue:     orderRes.MonthlyRevenue,
		TotalUsers:         userRes.TotalUsers,
		ActiveUsers:        userRes.ActiveUsers,
		TotalBanners:       totalBanners,
		TotalPurchaseLinks: totalPurchaseLinks,
	}

	c.statsMu.Lock()
	c.statsCache = &cachedDashboardStats{
		data:      stats,
		expiresAt: time.Now().Add(dashboardStatsCacheTTL),
	}
	c.statsMu.Unlock()

	ctx.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Dashboard statistics retrieved successfully",
		Data:    stats,
	})
}

// GetRecentOrders godoc
// @Summary Get recent orders for dashboard
// @Description Get recent orders for admin dashboard
// @Tags admin
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param limit query int false "Number of orders to return" default(5)
// @Param include_pending query int false "Include non-paid orders" default(0)
// @Success 200 {object} models.APIResponse{data=[]RecentOrder}
// @Failure 401 {object} models.APIResponse
// @Failure 500 {object} models.APIResponse
// @Router /api/v1/admin/dashboard/recent-orders [get]
func (c *DashboardController) GetRecentOrders(ctx *gin.Context) {
	db := config.GetDB()

	// Get limit from query parameter
	limit := 5
	if limitStr := ctx.Query("limit"); limitStr != "" {
		if parsedLimit, err := strconv.Atoi(limitStr); err == nil && parsedLimit > 0 {
			if parsedLimit > 50 {
				parsedLimit = 50
			}
			limit = parsedLimit
		}
	}

	// Only select columns needed for RecentOrder; avoid expensive unused Preloads.
	query := db.Model(&models.Order{}).
		Select("id, order_number, customer_name, customer_email, total_amount, status, created_at").
		Order("created_at DESC").
		Limit(limit)

	// Default: show paid orders on the dashboard.
	// You can override this by passing ?include_pending=1.
	includePending := ctx.Query("include_pending") == "1"
	if !includePending {
		query = query.Where("payment_status = ?", "paid").Where("status <> ?", "cancelled")
	}

	recentOrders := []RecentOrder{}
	if err := query.Scan(&recentOrders).Error; err != nil {
		ctx.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to get recent orders",
			Error:   err.Error(),
		})
		return
	}

	ctx.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Recent orders retrieved successfully",
		Data:    recentOrders,
	})
}

// GetTopProducts godoc
// @Summary Get top products for dashboard
// @Description Get top selling products for admin dashboard
// @Tags admin
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param limit query int false "Number of products to return" default(5)
// @Param days query int false "Time range in days (0=all time)" default(30)
// @Success 200 {object} models.APIResponse{data=[]TopProduct}
// @Failure 401 {object} models.APIResponse
// @Failure 500 {object} models.APIResponse
// @Router /api/v1/admin/dashboard/top-products [get]
func (c *DashboardController) GetTopProducts(ctx *gin.Context) {
	db := config.GetDB()

	// Get limit from query parameter
	limit := 5
	if limitStr := ctx.Query("limit"); limitStr != "" {
		if parsedLimit, err := strconv.Atoi(limitStr); err == nil && parsedLimit > 0 {
			if parsedLimit > 50 {
				parsedLimit = 50
			}
			limit = parsedLimit
		}
	}

	// Compute top products from real sales data.
	// Default range: last 30 days. Use ?days=0 for all-time.
	days := 30
	if daysStr := ctx.Query("days"); daysStr != "" {
		if parsedDays, err := strconv.Atoi(daysStr); err == nil && parsedDays >= 0 {
			days = parsedDays
		}
	}
	var since time.Time
	if days > 0 {
		since = time.Now().AddDate(0, 0, -days)
	}

	// We aggregate order_items by product and join product info.
	topProducts := []TopProduct{}
	query := db.Table("order_items").
		Select(
			"products.id AS id, products.name AS name, products.sku AS sku, products.price AS price, "+
				"COALESCE(SUM(order_items.quantity), 0) AS total_sold, "+
				"COALESCE(SUM(order_items.total_price), 0) AS revenue",
		).
		Joins("JOIN orders ON orders.id = order_items.order_id").
		Joins("JOIN products ON products.id = order_items.product_id").
		Where("orders.payment_status = ?", "paid").
		Where("orders.status <> ?", "cancelled")
	if days > 0 {
		query = query.Where("orders.created_at >= ?", since)
	}
	if err := query.
		Group("products.id, products.name, products.sku, products.price").
		Order("total_sold DESC, revenue DESC").
		Limit(limit).
		Scan(&topProducts).Error; err != nil {
		ctx.JSON(http.StatusInternalServerError, models.APIResponse{
			Success: false,
			Message: "Failed to get top products",
			Error:   err.Error(),
		})
		return
	}

	ctx.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Top products retrieved successfully",
		Data:    topProducts,
	})
}

// GetRevenueData godoc
// @Summary Get revenue data for dashboard charts
// @Description Get revenue data for admin dashboard charts
// @Tags admin
// @Accept json
// @Produce json
// @Security BearerAuth
// @Param period query string false "Period for revenue data" Enums(week,month,year) default(month)
// @Success 200 {object} models.APIResponse{data=[]RevenueData}
// @Failure 401 {object} models.APIResponse
// @Failure 500 {object} models.APIResponse
// @Router /api/v1/admin/dashboard/revenue [get]
func (c *DashboardController) GetRevenueData(ctx *gin.Context) {
	period := ctx.DefaultQuery("period", "month")
	if period != "week" && period != "year" {
		period = "month"
	}
	forceRefresh := ctx.Query("refresh") == "1"
	now := time.Now()

	if !forceRefresh {
		c.revenueMu.RLock()
		if entry, ok := c.revenueCaches[period]; ok && now.Before(entry.expiresAt) {
			cached := entry.data
			c.revenueMu.RUnlock()
			ctx.JSON(http.StatusOK, models.APIResponse{
				Success: true,
				Message: "Revenue data retrieved successfully",
				Data:    cached,
			})
			return
		}
		c.revenueMu.RUnlock()
	}

	db := config.GetDB()

	type bucketRow struct {
		Bucket  string  `gorm:"column:bucket"`
		Revenue float64 `gorm:"column:revenue"`
		Orders  int64   `gorm:"column:orders"`
	}

	var (
		rows        []bucketRow
		revenueData []RevenueData
	)

	switch period {
	case "week":
		startDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).AddDate(0, 0, -6)
		endDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).AddDate(0, 0, 1)

		if err := db.Model(&models.Order{}).
			Select("DATE_FORMAT(created_at, '%Y-%m-%d') AS bucket, COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS orders").
			Where("payment_status = ?", "paid").
			Where("status <> ?", "cancelled").
			Where("created_at >= ? AND created_at < ?", startDate, endDate).
			Group("bucket").
			Scan(&rows).Error; err != nil {
			ctx.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to get revenue data",
				Error:   err.Error(),
			})
			return
		}

		byBucket := make(map[string]bucketRow, len(rows))
		for _, r := range rows {
			byBucket[r.Bucket] = r
		}

		revenueData = make([]RevenueData, 0, 7)
		for i := 6; i >= 0; i-- {
			d := now.AddDate(0, 0, -i)
			key := d.Format("2006-01-02")
			r := byBucket[key]
			revenueData = append(revenueData, RevenueData{
				Month:   d.Format("Jan 02"),
				Revenue: r.Revenue,
				Orders:  r.Orders,
			})
		}

	case "year":
		startMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location()).AddDate(0, -11, 0)
		endMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location()).AddDate(0, 1, 0)

		if err := db.Model(&models.Order{}).
			Select("DATE_FORMAT(created_at, '%Y-%m') AS bucket, COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS orders").
			Where("payment_status = ?", "paid").
			Where("status <> ?", "cancelled").
			Where("created_at >= ? AND created_at < ?", startMonth, endMonth).
			Group("bucket").
			Scan(&rows).Error; err != nil {
			ctx.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to get revenue data",
				Error:   err.Error(),
			})
			return
		}

		byBucket := make(map[string]bucketRow, len(rows))
		for _, r := range rows {
			byBucket[r.Bucket] = r
		}

		revenueData = make([]RevenueData, 0, 12)
		for i := 11; i >= 0; i-- {
			d := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, now.Location()).AddDate(0, -i, 0)
			key := d.Format("2006-01")
			r := byBucket[key]
			revenueData = append(revenueData, RevenueData{
				Month:   d.Format("Jan 2006"),
				Revenue: r.Revenue,
				Orders:  r.Orders,
			})
		}

	default: // month (last 30 days)
		startDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).AddDate(0, 0, -29)
		endDate := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location()).AddDate(0, 0, 1)

		if err := db.Model(&models.Order{}).
			Select("DATE_FORMAT(created_at, '%Y-%m-%d') AS bucket, COALESCE(SUM(total_amount), 0) AS revenue, COUNT(*) AS orders").
			Where("payment_status = ?", "paid").
			Where("status <> ?", "cancelled").
			Where("created_at >= ? AND created_at < ?", startDate, endDate).
			Group("bucket").
			Scan(&rows).Error; err != nil {
			ctx.JSON(http.StatusInternalServerError, models.APIResponse{
				Success: false,
				Message: "Failed to get revenue data",
				Error:   err.Error(),
			})
			return
		}

		byBucket := make(map[string]bucketRow, len(rows))
		for _, r := range rows {
			byBucket[r.Bucket] = r
		}

		revenueData = make([]RevenueData, 0, 30)
		for i := 29; i >= 0; i-- {
			d := now.AddDate(0, 0, -i)
			key := d.Format("2006-01-02")
			r := byBucket[key]
			revenueData = append(revenueData, RevenueData{
				Month:   d.Format("Jan 02"),
				Revenue: r.Revenue,
				Orders:  r.Orders,
			})
		}
	}

	c.revenueMu.Lock()
	c.revenueCaches[period] = cachedRevenueSeries{
		data:      revenueData,
		expiresAt: time.Now().Add(dashboardRevenueCacheTTL),
	}
	c.revenueMu.Unlock()

	ctx.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "Revenue data retrieved successfully",
		Data:    revenueData,
	})
}
