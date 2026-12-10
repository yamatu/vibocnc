package services

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log"
	"net/mail"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"fanuc-backend/config"
	"fanuc-backend/models"

	"gorm.io/gorm"
)

type AudienceContact struct {
	Email    string `json:"email"`
	FullName string `json:"full_name"`
	Company  string `json:"company"`
	Source   string `json:"source"`
}

type AudienceFilter struct {
	CustomerIDs  []uint   `json:"customer_ids,omitempty"`
	CustomEmails []string `json:"custom_emails,omitempty"`
}

func marketingSiteURL() string {
	u := strings.TrimRight(strings.TrimSpace(os.Getenv("SITE_URL")), "/")
	if u == "" {
		u = strings.TrimRight(strings.TrimSpace(os.Getenv("BASE_URL")), "/")
	}
	if u == "" {
		u = "https://vibocnc.com"
	}
	return u
}

func unsubscribeHMACSecret() []byte {
	sec := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	if sec == "" {
		sec = "vibocnc-email-unsub-default-key"
	}
	sum := sha256.Sum256([]byte("unsub:" + sec))
	return sum[:]
}

func GenerateUnsubscribeToken(email string, campaignID uint) string {
	norm := strings.ToLower(strings.TrimSpace(email))
	payload := fmt.Sprintf("%s|%d", norm, campaignID)
	mac := hmac.New(sha256.New, unsubscribeHMACSecret())
	_, _ = mac.Write([]byte(payload))
	sig := hex.EncodeToString(mac.Sum(nil))[:24]
	return base64.RawURLEncoding.EncodeToString([]byte(payload + "|" + sig))
}

func VerifyUnsubscribeToken(token string) (string, uint, error) {
	decoded, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(token))
	if err != nil {
		return "", 0, errors.New("invalid unsubscribe token")
	}
	parts := strings.Split(string(decoded), "|")
	if len(parts) != 3 {
		return "", 0, errors.New("malformed unsubscribe token")
	}
	email := strings.ToLower(strings.TrimSpace(parts[0]))
	cid64, err := strconv.ParseUint(parts[1], 10, 64)
	if err != nil || email == "" {
		return "", 0, errors.New("malformed unsubscribe token")
	}
	payload := fmt.Sprintf("%s|%d", email, cid64)
	mac := hmac.New(sha256.New, unsubscribeHMACSecret())
	_, _ = mac.Write([]byte(payload))
	expected := hex.EncodeToString(mac.Sum(nil))[:24]
	if !hmac.Equal([]byte(expected), []byte(parts[2])) {
		return "", 0, errors.New("invalid token signature")
	}
	return email, uint(cid64), nil
}

func IsValidMarketingEmail(email string) bool {
	e := strings.ToLower(strings.TrimSpace(email))
	if e == "" || len(e) > 254 || strings.ContainsAny(e, " \t\r\n") {
		return false
	}
	addr, err := mail.ParseAddress(e)
	if err != nil || !strings.EqualFold(addr.Address, e) {
		return false
	}
	at := strings.LastIndexByte(e, '@')
	if at <= 0 || at >= len(e)-3 {
		return false
	}
	domain := e[at+1:]
	if !strings.Contains(domain, ".") || strings.HasPrefix(domain, ".") || strings.HasSuffix(domain, ".") {
		return false
	}
	for _, bad := range []string{"example.com", "example.org", "test.com", "localhost", "invalid"} {
		if domain == bad || strings.HasSuffix(domain, "."+bad) {
			return false
		}
	}
	return true
}

func randomTrackingUID() string {
	b := make([]byte, 12)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("m%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func loadUnsubscribedSet(db *gorm.DB) map[string]struct{} {
	set := make(map[string]struct{})
	var emails []string
	_ = db.Model(&models.EmailUnsubscribe{}).Pluck("email", &emails).Error
	for _, e := range emails {
		set[strings.ToLower(strings.TrimSpace(e))] = struct{}{}
	}
	return set
}

func ResolveMarketingAudience(db *gorm.DB, audienceType string, filter AudienceFilter) ([]AudienceContact, int, error) {
	unsub := loadUnsubscribedSet(db)
	seen := make(map[string]struct{})
	out := make([]AudienceContact, 0, 64)
	skipped := 0

	addContact := func(email, fullName, company, source string) {
		e := strings.ToLower(strings.TrimSpace(email))
		if !IsValidMarketingEmail(e) {
			skipped++
			return
		}
		if _, blocked := unsub[e]; blocked {
			skipped++
			return
		}
		if _, dup := seen[e]; dup {
			return
		}
		seen[e] = struct{}{}
		out = append(out, AudienceContact{Email: e, FullName: strings.TrimSpace(fullName), Company: strings.TrimSpace(company), Source: source})
	}

	includeCustomers := func(mode string) error {
		var customers []models.Customer
		q := db.Model(&models.Customer{}).Where("is_active = ?", true).Order("id DESC")
		switch mode {
		case "selected":
			if len(filter.CustomerIDs) == 0 {
				return nil
			}
			q = q.Where("id IN ?", filter.CustomerIDs)
		case "ordered":
			q = q.Where("EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id OR LOWER(o.customer_email) = LOWER(customers.email))")
		case "no_order":
			q = q.Where("NOT EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = customers.id OR LOWER(o.customer_email) = LOWER(customers.email))")
		}
		if err := q.Find(&customers).Error; err != nil {
			return err
		}
		for _, c := range customers {
			addContact(c.Email, c.FullName, c.Company, "customer")
		}
		return nil
	}

	includeLeads := func() error {
		var leads []struct {
			Email   string
			Name    string
			Company string
		}
		if err := db.Raw(`SELECT email, MAX(name) AS name, MAX(company) AS company FROM contact_messages WHERE email <> '' GROUP BY email ORDER BY MAX(id) DESC`).Scan(&leads).Error; err != nil {
			return err
		}
		for _, l := range leads {
			addContact(l.Email, l.Name, l.Company, "lead")
		}
		return nil
	}

	includeCustom := func() {
		for _, raw := range filter.CustomEmails {
			raw = strings.TrimSpace(raw)
			if raw == "" {
				continue
			}
			if addr, err := mail.ParseAddress(raw); err == nil {
				addContact(addr.Address, addr.Name, "", "custom")
			} else {
				addContact(raw, "", "", "custom")
			}
		}
	}

	switch audienceType {
	case "customers_all":
		if err := includeCustomers("all"); err != nil {
			return nil, 0, err
		}
	case "customers_ordered":
		if err := includeCustomers("ordered"); err != nil {
			return nil, 0, err
		}
	case "customers_no_order":
		if err := includeCustomers("no_order"); err != nil {
			return nil, 0, err
		}
	case "selected_customers":
		if err := includeCustomers("selected"); err != nil {
			return nil, 0, err
		}
	case "leads_contacts":
		if err := includeLeads(); err != nil {
			return nil, 0, err
		}
	case "custom_emails":
		includeCustom()
	default:
		if err := includeCustomers("all"); err != nil {
			return nil, 0, err
		}
		if err := includeLeads(); err != nil {
			return nil, 0, err
		}
		includeCustom()
	}

	return out, skipped, nil
}

func RenderMarketingEmail(subject, preheader, htmlBody, textBody string, recipient AudienceContact, campaignID uint, trackingUID string) (string, string, string, string) {
	siteURL := marketingSiteURL()
	token := GenerateUnsubscribeToken(recipient.Email, campaignID)
	unsubURL := fmt.Sprintf("%s/api/v1/public/email/unsubscribe?token=%s", siteURL, url.QueryEscape(token))

	displayName := strings.TrimSpace(recipient.FullName)
	if displayName == "" {
		displayName = "Valued Partner"
	}
	company := strings.TrimSpace(recipient.Company)

	applyTextTags := func(s string) string {
		return strings.NewReplacer(
			"{{full_name}}", displayName, "{{name}}", displayName,
			"{{email}}", recipient.Email, "{{company}}", company,
			"{{site_url}}", siteURL, "{{unsubscribe_url}}", unsubURL,
		).Replace(s)
	}
	applyHTMLTags := func(s string) string {
		return strings.NewReplacer(
			"{{full_name}}", html.EscapeString(displayName), "{{name}}", html.EscapeString(displayName),
			"{{email}}", html.EscapeString(recipient.Email), "{{company}}", html.EscapeString(company),
			"{{site_url}}", html.EscapeString(siteURL), "{{unsubscribe_url}}", html.EscapeString(unsubURL),
		).Replace(s)
	}

	finalSubject := applyTextTags(subject)
	hasUnsubLink := strings.Contains(htmlBody, "{{unsubscribe_url}}") || strings.Contains(strings.ToLower(htmlBody), "/email/unsubscribe")
	finalHTML := applyHTMLTags(htmlBody)

	if strings.TrimSpace(preheader) != "" {
		ph := fmt.Sprintf(`<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">%s&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>`, html.EscapeString(applyTextTags(preheader)))
		finalHTML = ph + finalHTML
	}

	if !hasUnsubLink {
		footer := fmt.Sprintf(
			`<div style="max-width:620px;margin:24px auto 0 auto;padding:16px 20px;border-top:1px solid #e4e4e7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:12px;line-height:1.6;color:#71717a;text-align:center;">`+
				`You are receiving this email because you registered or contacted <a href="%s" style="color:#18181b;text-decoration:underline;">Vibocnc Industrial Automation</a>.<br/>`+
				`<a href="%s" style="color:#52525b;text-decoration:underline;">Unsubscribe from marketing emails</a></div>`,
			html.EscapeString(siteURL), html.EscapeString(unsubURL),
		)
		if idx := strings.LastIndex(strings.ToLower(finalHTML), "</body>"); idx >= 0 {
			finalHTML = finalHTML[:idx] + footer + finalHTML[idx:]
		} else {
			finalHTML += footer
		}
	}

	if trackingUID != "" {
		pixel := fmt.Sprintf(`<img src="%s/api/v1/public/email/track/open/%s" width="1" height="1" alt="" style="display:block;width:1px;height:1px;border:0;opacity:0;" />`, html.EscapeString(siteURL), url.PathEscape(trackingUID))
		if idx := strings.LastIndex(strings.ToLower(finalHTML), "</body>"); idx >= 0 {
			finalHTML = finalHTML[:idx] + pixel + finalHTML[idx:]
		} else {
			finalHTML += pixel
		}
	}

	finalText := strings.TrimSpace(applyTextTags(textBody))
	if finalText == "" {
		finalText = fmt.Sprintf("%s\n\nVisit %s\n\nUnsubscribe: %s", finalSubject, siteURL, unsubURL)
	} else if !strings.Contains(finalText, unsubURL) {
		finalText += fmt.Sprintf("\n\n--\nUnsubscribe: %s\n", unsubURL)
	}

	return finalSubject, finalHTML, finalText, unsubURL
}

var (
	campaignRunMu  sync.Mutex
	activeCampaign = make(map[uint]bool)
)

func LaunchEmailCampaign(db *gorm.DB, campaignID uint) error {
	var camp models.EmailCampaign
	if err := db.First(&camp, campaignID).Error; err != nil {
		return err
	}
	setting, err := GetOrCreateEmailSetting(db)
	if err != nil {
		return err
	}
	if !setting.Enabled || !setting.MarketingEnabled {
		return errors.New("please enable Email and Marketing Email in Settings first")
	}

	var existingRecCount int64
	_ = db.Model(&models.EmailCampaignRecipient{}).Where("campaign_id = ?", camp.ID).Count(&existingRecCount).Error
	if existingRecCount == 0 {
		var filter AudienceFilter
		if strings.TrimSpace(camp.AudienceFilterJSON) != "" {
			_ = json.Unmarshal([]byte(camp.AudienceFilterJSON), &filter)
		}
		contacts, skipped, err := ResolveMarketingAudience(db, camp.AudienceType, filter)
		if err != nil {
			return err
		}
		if len(contacts) == 0 {
			return errors.New("no eligible recipients found for this audience")
		}
		if len(contacts) > 2000 {
			contacts = contacts[:2000]
		}
		recs := make([]models.EmailCampaignRecipient, 0, len(contacts))
		for _, ct := range contacts {
			recs = append(recs, models.EmailCampaignRecipient{
				CampaignID: camp.ID, TrackingUID: randomTrackingUID(),
				Email: ct.Email, FullName: ct.FullName, Company: ct.Company, Source: ct.Source, Status: "pending",
			})
		}
		if err := db.CreateInBatches(&recs, 100).Error; err != nil {
			return err
		}
		now := time.Now().UTC()
		_ = db.Model(&models.EmailCampaign{}).Where("id = ?", camp.ID).Updates(map[string]interface{}{
			"total_recipients": len(recs), "skipped_count": skipped, "status": "sending", "started_at": &now,
		}).Error
	} else {
		_ = db.Model(&models.EmailCampaign{}).Where("id = ?", camp.ID).Update("status", "sending").Error
	}

	campaignRunMu.Lock()
	if activeCampaign[camp.ID] {
		campaignRunMu.Unlock()
		return nil
	}
	activeCampaign[camp.ID] = true
	campaignRunMu.Unlock()

	go runCampaignWorker(camp.ID)
	return nil
}

func runCampaignWorker(campaignID uint) {
	defer func() {
		campaignRunMu.Lock()
		delete(activeCampaign, campaignID)
		campaignRunMu.Unlock()
	}()

	db := config.GetDB()
	if db == nil {
		return
	}

	for {
		var camp models.EmailCampaign
		if err := db.First(&camp, campaignID).Error; err != nil || camp.Status != "sending" {
			return
		}

		var rec models.EmailCampaignRecipient
		if err := db.Where("campaign_id = ? AND status = ?", campaignID, "pending").Order("id ASC").First(&rec).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				now := time.Now().UTC()
				_ = db.Model(&models.EmailCampaign{}).Where("id = ? AND status = ?", campaignID, "sending").Updates(map[string]interface{}{
					"status": "completed", "completed_at": &now,
				}).Error
				return
			}
			log.Printf("marketing worker campaign=%d error: %v", campaignID, err)
			return
		}

		var unsubCnt int64
		_ = db.Model(&models.EmailUnsubscribe{}).Where("email = ?", strings.ToLower(rec.Email)).Count(&unsubCnt).Error
		if unsubCnt > 0 {
			_ = db.Model(&rec).Updates(map[string]interface{}{"status": "unsubscribed", "error_message": "unsubscribed"}).Error
			_ = db.Model(&models.EmailCampaign{}).Where("id = ?", campaignID).UpdateColumn("skipped_count", gorm.Expr("skipped_count + 1")).Error
			continue
		}

		contact := AudienceContact{Email: rec.Email, FullName: rec.FullName, Company: rec.Company, Source: rec.Source}
		subj, htmlBody, textBody, unsubURL := RenderMarketingEmail(camp.Subject, camp.Preheader, camp.HTMLContent, camp.TextContent, contact, camp.ID, rec.TrackingUID)
		headers := map[string]string{
			"X-Entity-Ref-ID":       fmt.Sprintf("campaign:%d:%d", camp.ID, rec.ID),
			"List-Unsubscribe":      fmt.Sprintf("<%s>", unsubURL),
			"List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
			"Precedence":            "bulk",
		}

		err := SendEmail(db, EmailSendOptions{To: rec.Email, Subject: subj, Text: textBody, HTML: htmlBody, Headers: headers})
		now := time.Now().UTC()
		if err != nil {
			errMsg := err.Error()
			if len(errMsg) > 480 {
				errMsg = errMsg[:480]
			}
			_ = db.Model(&rec).Updates(map[string]interface{}{"status": "failed", "error_message": errMsg}).Error
			_ = db.Model(&models.EmailCampaign{}).Where("id = ?", campaignID).UpdateColumn("failed_count", gorm.Expr("failed_count + 1")).Error
		} else {
			_ = db.Model(&rec).Updates(map[string]interface{}{"status": "sent", "sent_at": &now, "error_message": ""}).Error
			_ = db.Model(&models.EmailCampaign{}).Where("id = ?", campaignID).UpdateColumn("sent_count", gorm.Expr("sent_count + 1")).Error
		}

		rpm := camp.RatePerMinute
		if rpm <= 0 {
			rpm = 30
		}
		if rpm > 120 {
			rpm = 120
		}
		delay := time.Minute / time.Duration(rpm)
		if delay < 500*time.Millisecond {
			delay = 500 * time.Millisecond
		}
		time.Sleep(delay)
	}
}
