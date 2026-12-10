package controllers

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"net/http"
	"strconv"
	"strings"
	"time"

	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/services"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

var trackingPixelGIF, _ = base64.StdEncoding.DecodeString("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7")

func (ec *EmailController) PublicUnsubscribe(c *gin.Context) {
	token := strings.TrimSpace(c.Query("token"))
	if token == "" {
		token = strings.TrimSpace(c.PostForm("token"))
	}
	email, campaignID, err := services.VerifyUnsubscribeToken(token)
	if err != nil {
		if c.Request.Method == http.MethodPost {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid unsubscribe link"})
			return
		}
		c.Data(http.StatusBadRequest, "text/html; charset=utf-8", []byte(`<!doctype html><html><body style="font-family:system-ui,sans-serif;padding:48px;text-align:center;color:#18181b;"><h2>Invalid Unsubscribe Link</h2><p style="color:#71717a;">This link is invalid or expired. Please contact sales@vibocnc.com.</p></body></html>`))
		return
	}

	db := config.GetDB()
	source := "link"
	if c.Request.Method == http.MethodPost {
		source = "one_click"
	}
	var existing models.EmailUnsubscribe
	if err := db.Where("email = ?", email).First(&existing).Error; err != nil {
		rec := models.EmailUnsubscribe{Email: email, Reason: "Recipient unsubscribed", Source: source}
		if campaignID > 0 {
			cid := campaignID
			rec.CampaignID = &cid
		}
		if db.Create(&rec).Error == nil && campaignID > 0 {
			_ = db.Model(&models.EmailCampaign{}).Where("id = ?", campaignID).UpdateColumn("unsubscribe_count", gorm.Expr("unsubscribe_count + 1")).Error
		}
	}

	if c.Request.Method == http.MethodPost {
		c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Unsubscribed"})
		return
	}

	page := fmt.Sprintf(`<!doctype html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Unsubscribed — Vibocnc</title></head>
<body style="margin:0;padding:48px 16px;background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#18181b;">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e4e4e7;border-radius:12px;padding:32px;text-align:center;">
<div style="font-size:18px;font-weight:700;margin-bottom:8px;">Vibocnc</div>
<h1 style="font-size:20px;font-weight:600;margin:12px 0;">You have been unsubscribed</h1>
<p style="font-size:14px;color:#52525b;line-height:1.6;"><strong>%s</strong> has been removed from Vibocnc marketing emails. Transactional notices (order updates &amp; verification codes) are unaffected.</p>
<a href="https://vibocnc.com" style="display:inline-block;margin-top:16px;padding:10px 20px;background:#09090b;color:#fff;border-radius:8px;text-decoration:none;font-size:13px;font-weight:500;">Return to Vibocnc</a>
</div></body></html>`, html.EscapeString(email))
	c.Data(http.StatusOK, "text/html; charset=utf-8", []byte(page))
}

func (ec *EmailController) PublicTrackOpen(c *gin.Context) {
	uid := strings.TrimSpace(c.Param("uid"))
	c.Header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
	c.Header("Pragma", "no-cache")
	if len(uid) >= 8 && len(uid) <= 48 {
		go func(trackingUID string) {
			db := config.GetDB()
			if db == nil {
				return
			}
			var rec models.EmailCampaignRecipient
			if err := db.Where("tracking_uid = ?", trackingUID).First(&rec).Error; err != nil {
				return
			}
			firstOpen := rec.OpenedAt == nil
			now := time.Now().UTC()
			updates := map[string]interface{}{"open_count": gorm.Expr("open_count + 1")}
			if firstOpen {
				updates["opened_at"] = &now
			}
			_ = db.Model(&models.EmailCampaignRecipient{}).Where("id = ?", rec.ID).Updates(updates).Error
			campUpdates := map[string]interface{}{"open_count": gorm.Expr("open_count + 1")}
			if firstOpen {
				campUpdates["unique_open_count"] = gorm.Expr("unique_open_count + 1")
			}
			_ = db.Model(&models.EmailCampaign{}).Where("id = ?", rec.CampaignID).Updates(campUpdates).Error
		}(uid)
	}
	c.Data(http.StatusOK, "image/gif", trackingPixelGIF)
}

func (ec *EmailController) GetMarketingAudienceStats(c *gin.Context) {
	db := config.GetDB()
	var unsubCount int64
	_ = db.Model(&models.EmailUnsubscribe{}).Count(&unsubCount).Error

	allBoth, _, _ := services.ResolveMarketingAudience(db, "all_contacts_and_customers", services.AudienceFilter{})
	custAll, _, _ := services.ResolveMarketingAudience(db, "customers_all", services.AudienceFilter{})
	custOrdered, _, _ := services.ResolveMarketingAudience(db, "customers_ordered", services.AudienceFilter{})
	custNoOrder, _, _ := services.ResolveMarketingAudience(db, "customers_no_order", services.AudienceFilter{})
	leadsOnly, _, _ := services.ResolveMarketingAudience(db, "leads_contacts", services.AudienceFilter{})

	var customers []struct {
		ID       uint   `json:"id"`
		Email    string `json:"email"`
		FullName string `json:"full_name"`
		Company  string `json:"company"`
	}
	_ = db.Model(&models.Customer{}).Select("id, email, full_name, company").Where("is_active = ?", true).Order("id DESC").Limit(300).Scan(&customers).Error

	c.JSON(http.StatusOK, models.APIResponse{
		Success: true,
		Message: "OK",
		Data: gin.H{
			"segments": gin.H{
				"all_contacts_and_customers": len(allBoth),
				"customers_all":              len(custAll),
				"customers_ordered":          len(custOrdered),
				"customers_no_order":         len(custNoOrder),
				"leads_contacts":             len(leadsOnly),
			},
			"unsubscribed_count": unsubCount,
			"customers":          customers,
		},
	})
}

func (ec *EmailController) ListMarketingCampaigns(c *gin.Context) {
	db := config.GetDB()
	var list []models.EmailCampaign
	if err := db.Order("id DESC").Limit(100).Find(&list).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to load campaigns"})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: list})
}

type createCampaignRequest struct {
	Name          string   `json:"name"`
	Subject       string   `json:"subject" binding:"required"`
	Preheader     string   `json:"preheader"`
	HTMLContent   string   `json:"html_content" binding:"required"`
	TextContent   string   `json:"text_content"`
	AudienceType  string   `json:"audience_type"`
	CustomerIDs   []uint   `json:"customer_ids"`
	CustomEmails  []string `json:"custom_emails"`
	RatePerMinute int      `json:"rate_per_minute"`
	SendNow       bool     `json:"send_now"`
	TestTo        string   `json:"test_to"`
}

func (ec *EmailController) CreateMarketingCampaign(c *gin.Context) {
	var req createCampaignRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Subject and HTML content are required"})
		return
	}
	db := config.GetDB()

	if testTo := strings.TrimSpace(req.TestTo); testTo != "" {
		if !services.IsValidMarketingEmail(testTo) {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid test email address"})
			return
		}
		contact := services.AudienceContact{Email: testTo, FullName: "Test Recipient", Company: "Vibocnc Partner", Source: "custom"}
		subj, htmlBody, textBody, unsubURL := services.RenderMarketingEmail("[TEST] "+req.Subject, req.Preheader, req.HTMLContent, req.TextContent, contact, 0, "")
		headers := map[string]string{
			"X-Entity-Ref-ID":       "marketing:test",
			"List-Unsubscribe":      fmt.Sprintf("<%s>", unsubURL),
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
		}
		if err := services.SendEmail(db, services.EmailSendOptions{To: testTo, Subject: subj, Text: textBody, HTML: htmlBody, Headers: headers}); err != nil {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Test email failed", Error: err.Error()})
			return
		}
		c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Test email sent", Data: gin.H{"test_sent": true, "to": testTo}})
		return
	}

	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = strings.TrimSpace(req.Subject)
		if len(name) > 120 {
			name = name[:120]
		}
	}
	audType := strings.TrimSpace(req.AudienceType)
	if audType == "" {
		audType = "all_contacts_and_customers"
	}
	rpm := req.RatePerMinute
	if rpm <= 0 {
		rpm = 30
	}
	if rpm > 120 {
		rpm = 120
	}
	filterBytes, _ := json.Marshal(services.AudienceFilter{CustomerIDs: req.CustomerIDs, CustomEmails: req.CustomEmails})
	createdBy := ""
	if u, ok := c.Get("username"); ok {
		createdBy = fmt.Sprint(u)
	}

	camp := models.EmailCampaign{
		Name: name, Subject: strings.TrimSpace(req.Subject), Preheader: strings.TrimSpace(req.Preheader),
		HTMLContent: req.HTMLContent, TextContent: req.TextContent,
		AudienceType: audType, AudienceFilterJSON: string(filterBytes),
		Status: "draft", RatePerMinute: rpm, CreatedBy: createdBy,
	}
	if err := db.Create(&camp).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to save campaign"})
		return
	}
	if req.SendNow {
		if err := services.LaunchEmailCampaign(db, camp.ID); err != nil {
			c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error(), Data: camp})
			return
		}
		_ = db.First(&camp, camp.ID).Error
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Campaign saved", Data: camp})
}

func (ec *EmailController) GetMarketingCampaignDetail(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid campaign id"})
		return
	}
	db := config.GetDB()
	var camp models.EmailCampaign
	if err := db.First(&camp, id).Error; err != nil {
		c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "Campaign not found"})
		return
	}
	statusFilter := strings.TrimSpace(c.Query("status"))
	q := db.Model(&models.EmailCampaignRecipient{}).Where("campaign_id = ?", camp.ID)
	if statusFilter == "opened" {
		q = q.Where("open_count > 0")
	} else if statusFilter != "" {
		q = q.Where("status = ?", statusFilter)
	}
	var recipients []models.EmailCampaignRecipient
	_ = q.Order("id DESC").Limit(200).Find(&recipients).Error
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: gin.H{"campaign": camp, "recipients": recipients}})
}

func (ec *EmailController) SendMarketingCampaign(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid campaign id"})
		return
	}
	db := config.GetDB()
	if err := services.LaunchEmailCampaign(db, uint(id)); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: err.Error()})
		return
	}
	var camp models.EmailCampaign
	_ = db.First(&camp, id).Error
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Campaign sending started", Data: camp})
}

func (ec *EmailController) PauseMarketingCampaign(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid campaign id"})
		return
	}
	db := config.GetDB()
	_ = db.Model(&models.EmailCampaign{}).Where("id = ? AND status = ?", id, "sending").Update("status", "paused").Error
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Campaign paused"})
}

func (ec *EmailController) CancelMarketingCampaign(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid campaign id"})
		return
	}
	db := config.GetDB()
	now := time.Now().UTC()
	_ = db.Model(&models.EmailCampaign{}).Where("id = ?", id).Updates(map[string]interface{}{"status": "cancelled", "completed_at": &now}).Error
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Campaign cancelled"})
}

func (ec *EmailController) DeleteMarketingCampaign(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid campaign id"})
		return
	}
	db := config.GetDB()
	var camp models.EmailCampaign
	if err := db.First(&camp, id).Error; err != nil {
		c.JSON(http.StatusNotFound, models.APIResponse{Success: false, Message: "Campaign not found"})
		return
	}
	if camp.Status == "sending" {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Pause or cancel the campaign before deleting"})
		return
	}
	_ = db.Where("campaign_id = ?", camp.ID).Delete(&models.EmailCampaignRecipient{}).Error
	_ = db.Delete(&camp).Error
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Campaign deleted"})
}

func (ec *EmailController) ListEmailUnsubscribes(c *gin.Context) {
	db := config.GetDB()
	var list []models.EmailUnsubscribe
	_ = db.Order("id DESC").Limit(500).Find(&list).Error
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: list})
}

func (ec *EmailController) AddEmailUnsubscribe(c *gin.Context) {
	var req struct {
		Email  string `json:"email" binding:"required"`
		Reason string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Email is required"})
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !services.IsValidMarketingEmail(email) {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid email address"})
		return
	}
	db := config.GetDB()
	rec := models.EmailUnsubscribe{Email: email, Reason: strings.TrimSpace(req.Reason), Source: "admin"}
	if rec.Reason == "" {
		rec.Reason = "Added by admin"
	}
	if err := db.Where("email = ?", email).FirstOrCreate(&rec).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to add suppression"})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Added to suppression list", Data: rec})
}

func (ec *EmailController) DeleteEmailUnsubscribe(c *gin.Context) {
	id, err := strconv.ParseUint(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid id"})
		return
	}
	db := config.GetDB()
	_ = db.Delete(&models.EmailUnsubscribe{}, id).Error
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Removed from suppression list"})
}
