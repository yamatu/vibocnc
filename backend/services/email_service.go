package services

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"strings"
	"time"

	"fanuc-backend/models"

	"golang.org/x/crypto/bcrypt"
	"gopkg.in/gomail.v2"
	"gorm.io/gorm"
)

const (
	encPrefix = "enc:"
)

func getSettingsEncryptionKey() []byte {
	k := strings.TrimSpace(os.Getenv("SETTINGS_ENCRYPTION_KEY"))
	if k == "" {
		return nil
	}
	sum := sha256.Sum256([]byte(k))
	return sum[:]
}

func encryptString(plain string) (string, error) {
	key := getSettingsEncryptionKey()
	if len(key) == 0 {
		return plain, nil
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	ciphertext := gcm.Seal(nil, nonce, []byte(plain), nil)
	payload := append(nonce, ciphertext...)
	return encPrefix + base64.StdEncoding.EncodeToString(payload), nil
}

func decryptString(val string) (string, error) {
	if !strings.HasPrefix(val, encPrefix) {
		return val, nil
	}
	key := getSettingsEncryptionKey()
	if len(key) == 0 {
		return "", errors.New("SETTINGS_ENCRYPTION_KEY is not set")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(val, encPrefix))
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("invalid encrypted payload")
	}
	nonce := raw[:gcm.NonceSize()]
	ciphertext := raw[gcm.NonceSize():]
	plain, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return "", err
	}
	return string(plain), nil
}

func normalizeSMTPHostAndPort(host string, port int) (string, int) {
	h := strings.TrimSpace(host)
	if h == "" {
		return "", port
	}

	// If the admin pasted a web URL like https://mail.example.com:8443/, extract the host part.
	if strings.Contains(h, "://") {
		if u, err := url.Parse(h); err == nil {
			if u.Host != "" {
				h = u.Host
			}
		}
	}
	// Strip any remaining path.
	if i := strings.IndexByte(h, '/'); i >= 0 {
		h = h[:i]
	}

	// If host includes an explicit port, that port always wins.
	if strings.Contains(h, ":") {
		if hostOnly, portStr, err := net.SplitHostPort(h); err == nil {
			p := 0
			fmt.Sscanf(portStr, "%d", &p)
			if p > 0 {
				return strings.TrimSpace(hostOnly), p
			}
			return strings.TrimSpace(hostOnly), port
		}
		// If SplitHostPort fails (e.g. missing port), fall through and use provided port.
	}

	return strings.TrimSpace(h), port
}

// NormalizeSMTPHostInput parses user input for SMTP host.
// Accepts inputs like "mail.example.com", "mail.example.com:587", or "https://mail.example.com:8443/".
// Returns host without port/path and the port found in the input (0 if none).
func NormalizeSMTPHostInput(input string) (string, int) {
	h, p := normalizeSMTPHostAndPort(input, 0)
	return h, p
}

func GetOrCreateEmailSetting(db *gorm.DB) (*models.EmailSetting, error) {
	var s models.EmailSetting
	if err := db.First(&s, 1).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			s = models.EmailSetting{
				ID:                               1,
				Enabled:                          false,
				Provider:                         "smtp",
				SMTPTLSMode:                      "starttls",
				SMTPPort:                         587,
				FromName:                         "Vibocnc",
				AliMailEndpoint:                  defaultAliMailEndpoint,
				CodeExpiryMinutes:                10,
				CodeResendSeconds:                60,
				VerificationEnabled:              false,
				MarketingEnabled:                 false,
				ShippingNotificationsEnabled:     true,
				OrderNotificationsEnabled:        false,
				OrderCreatedNotificationsEnabled: false,
				OrderPaidNotificationsEnabled:    false,
				OrderNotificationEmails:          "",
				ContactNotificationsEnabled:      true,
				ContactNotificationEmails:        "",
			}
			if e := db.Create(&s).Error; e != nil {
				return nil, e
			}
		} else {
			return nil, err
		}
	}
	return &s, nil
}

func firstNonEmptyEmail(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

type EmailSendOptions struct {
	To      string
	Subject string
	Text    string
	HTML    string
	ReplyTo string
	Headers map[string]string
}

func SendEmail(db *gorm.DB, opts EmailSendOptions) error {
	s, err := GetOrCreateEmailSetting(db)
	if err != nil {
		return err
	}
	if !s.Enabled {
		return errors.New("email is disabled")
	}
	provider := strings.ToLower(strings.TrimSpace(s.Provider))
	if provider == "" {
		provider = "smtp"
	}
	if provider == "resend" {
		return sendResendEmail(db, s, opts)
	}
	if provider == "alimail" {
		return sendAliMailEmail(s, opts)
	}
	if provider != "smtp" {
		return fmt.Errorf("unsupported email provider: %s", s.Provider)
	}
	host, port := normalizeSMTPHostAndPort(s.SMTPHost, s.SMTPPort)
	if host == "" || port == 0 {
		return errors.New("smtp is not configured")
	}
	if s.FromEmail == "" {
		return errors.New("from_email is required")
	}
	pass, err := decryptString(s.SMTPPassword)
	if err != nil {
		return err
	}

	msg := gomail.NewMessage()
	msg.SetHeader("From", msg.FormatAddress(s.FromEmail, s.FromName))
	msg.SetHeader("To", opts.To)
	msg.SetHeader("Subject", opts.Subject)
	replyTo := strings.TrimSpace(opts.ReplyTo)
	if replyTo == "" {
		replyTo = strings.TrimSpace(s.ReplyTo)
	}
	if replyTo != "" {
		msg.SetHeader("Reply-To", replyTo)
	}
	for k, v := range opts.Headers {
		msg.SetHeader(k, v)
	}

	text := strings.TrimSpace(opts.Text)
	html := strings.TrimSpace(opts.HTML)
	if text == "" && html == "" {
		text = "(no content)"
	}
	if html != "" {
		msg.SetBody("text/html", html)
		if text != "" {
			msg.AddAlternative("text/plain", text)
		}
	} else {
		msg.SetBody("text/plain", text)
	}

	d := gomail.NewDialer(host, port, s.SMTPUsername, pass)
	tlsMode := strings.ToLower(strings.TrimSpace(s.SMTPTLSMode))
	if tlsMode == "ssl" {
		d.SSL = true
	}
	// starttls is default for gomail when SSL=false.
	// For "none", some servers allow plain on port 25.
	// We keep gomail default behavior; users can set port/tls mode accordingly.

	return d.DialAndSend(msg)
}

func sendResendEmail(db *gorm.DB, s *models.EmailSetting, opts EmailSendOptions) error {
	apiKey, err := GetDecryptedResendAPIKey(s)
	if err != nil {
		return err
	}
	if s.FromEmail == "" {
		return errors.New("from_email is required")
	}
	client := NewResendClient(apiKey)

	from := s.FromEmail
	if s.FromName != "" {
		from = fmt.Sprintf("%s <%s>", s.FromName, s.FromEmail)
	}

	req := ResendSendEmailRequest{
		From:    from,
		To:      []string{opts.To},
		Subject: opts.Subject,
		HTML:    opts.HTML,
		Text:    opts.Text,
		ReplyTo: firstNonEmptyEmail(strings.TrimSpace(opts.ReplyTo), strings.TrimSpace(s.ReplyTo)),
		Headers: opts.Headers,
	}
	_, err = client.SendEmail(req)
	return err
}

type VerificationPurpose string

const (
	PurposeRegister   VerificationPurpose = "register"
	PurposeReset      VerificationPurpose = "reset"
	PurposeAdminReset VerificationPurpose = "admin_reset"
)

func GenerateVerificationCode() (string, error) {
	// 6 digits
	b := make([]byte, 3)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	val := int(b[0])<<16 | int(b[1])<<8 | int(b[2])
	code := fmt.Sprintf("%06d", val%1000000)
	return code, nil
}

func CreateAndSendVerificationCode(db *gorm.DB, email string, purpose VerificationPurpose) error {
	s, err := GetOrCreateEmailSetting(db)
	if err != nil {
		return err
	}
	if !s.Enabled {
		return errors.New("email is disabled")
	}
	if !s.VerificationEnabled {
		return errors.New("email verification is disabled")
	}

	normalizedEmail := strings.ToLower(strings.TrimSpace(email))
	if normalizedEmail == "" {
		return errors.New("email is required")
	}

	if purpose == PurposeRegister {
		var existingCount int64
		if err := db.Model(&models.Customer{}).Where("LOWER(email) = ?", normalizedEmail).Count(&existingCount).Error; err == nil && existingCount > 0 {
			return errors.New("this email is already registered, please sign in instead")
		}
	}

	// basic resend throttling
	var last models.EmailVerificationCode
	if err := db.Where("email = ? AND purpose = ?", normalizedEmail, string(purpose)).Order("created_at DESC").First(&last).Error; err == nil {
		min := s.CodeResendSeconds
		if min <= 0 {
			min = 60
		}
		if time.Since(last.CreatedAt) < time.Duration(min)*time.Second {
			return fmt.Errorf("please wait %d seconds before requesting another code", min)
		}
	}

	code, err := GenerateVerificationCode()
	if err != nil {
		return err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(code), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	expMin := s.CodeExpiryMinutes
	if expMin <= 0 {
		expMin = 10
	}
	rec := models.EmailVerificationCode{
		Email:     normalizedEmail,
		Purpose:   string(purpose),
		CodeHash:  string(hash),
		ExpiresAt: time.Now().Add(time.Duration(expMin) * time.Minute),
	}
	if err := db.Create(&rec).Error; err != nil {
		return err
	}

	subject := fmt.Sprintf("%s is your Vibocnc verification code", code)
	heading := "Verify your email address"
	intro := "Enter the 6-digit verification code below to complete your Vibocnc account registration:"
	if purpose == PurposeReset || purpose == PurposeAdminReset {
		subject = fmt.Sprintf("%s — Reset your Vibocnc password", code)
		heading = "Reset your password"
		intro = "Enter the 6-digit verification code below to reset your Vibocnc account password:"
	}

	text := fmt.Sprintf(
		"Vibocnc Industrial Automation\n\n%s\n\nVerification code: %s\n\nThis code expires in %d minutes and can only be used once.\nIf you did not request this code, please ignore this email.\n\n--\nVibocnc | https://vibocnc.com\n",
		intro, code, expMin,
	)
	html := fmt.Sprintf(
		`<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">`+
			`<table role="presentation" width="100%%" cellspacing="0" cellpadding="0"><tr><td align="center">`+
			`<table role="presentation" width="540" cellspacing="0" cellpadding="0" style="max-width:540px;width:100%%;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">`+
			`<tr><td style="padding:20px 28px;background:#09090b;color:#ffffff;"><span style="font-size:18px;font-weight:700;">Vibocnc</span><span style="font-size:12px;color:#a1a1aa;margin-left:10px;">Industrial Automation Parts</span></td></tr>`+
			`<tr><td style="padding:28px;">`+
			`<h2 style="margin:0 0 10px 0;font-size:20px;font-weight:600;color:#09090b;">%s</h2>`+
			`<p style="margin:0 0 22px 0;font-size:14px;line-height:1.6;color:#52525b;">%s</p>`+
			`<div style="text-align:center;margin:20px 0 24px 0;"><span style="display:inline-block;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#09090b;background:#fafafa;border:1px solid #d4d4d8;border-radius:10px;padding:16px 28px;">%s</span></div>`+
			`<p style="margin:0 0 8px 0;font-size:13px;color:#52525b;">This code expires in <strong>%d minutes</strong> and can only be used once.</p>`+
			`<p style="margin:0;font-size:12px;color:#71717a;">If you did not request this verification code, you can safely ignore this email.</p>`+
			`</td></tr>`+
			`<tr><td style="padding:16px 28px;background:#fafafa;border-top:1px solid #f4f4f5;font-size:12px;color:#71717a;">Vibocnc Industrial Automation &amp; CNC Spare Parts · <a href="https://vibocnc.com" style="color:#18181b;text-decoration:none;">vibocnc.com</a></td></tr>`+
			`</table></td></tr></table></body></html>`,
		heading, intro, code, expMin,
	)

	headers := map[string]string{"X-Entity-Ref-ID": fmt.Sprintf("verify:%s:%d", string(purpose), rec.ID)}
	if err := SendEmail(db, EmailSendOptions{To: normalizedEmail, Subject: subject, Text: text, HTML: html, Headers: headers}); err != nil {
		_ = db.Delete(&rec).Error
		return err
	}
	return nil
}

// MaxVerificationAttempts is the number of failed tries allowed per code.
const MaxVerificationAttempts = 5

func VerifyEmailCode(db *gorm.DB, email string, purpose VerificationPurpose, code string) error {
	normalizedEmail := strings.ToLower(strings.TrimSpace(email))
	if normalizedEmail == "" {
		return errors.New("invalid or expired code")
	}
	normalizedCode := strings.TrimSpace(code)
	if normalizedCode == "" {
		return errors.New("invalid or expired code")
	}

	var rec models.EmailVerificationCode
	if err := db.Where("email = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?", normalizedEmail, string(purpose), time.Now()).
		Order("created_at DESC").First(&rec).Error; err != nil {
		return errors.New("invalid or expired code")
	}

	if rec.Attempts >= MaxVerificationAttempts {
		// Burn the code: too many wrong guesses.
		now := time.Now()
		_ = db.Model(&models.EmailVerificationCode{}).Where("id = ?", rec.ID).Update("used_at", &now).Error
		return errors.New("too many failed attempts, please request a new code")
	}

	if err := bcrypt.CompareHashAndPassword([]byte(rec.CodeHash), []byte(normalizedCode)); err != nil {
		// Atomically count the failed attempt so concurrent guesses cannot race
		// past the limit.
		db.Model(&models.EmailVerificationCode{}).
			Where("id = ? AND attempts < ?", rec.ID, MaxVerificationAttempts).
			UpdateColumn("attempts", gorm.Expr("attempts + 1"))
		return errors.New("invalid or expired code")
	}
	now := time.Now()
	if err := db.Model(&models.EmailVerificationCode{}).Where("id = ?", rec.ID).Update("used_at", &now).Error; err != nil {
		return err
	}
	return nil
}

func UpdateSMTPPassword(db *gorm.DB, setting *models.EmailSetting, newPassword string) error {
	enc, err := encryptString(newPassword)
	if err != nil {
		return err
	}
	setting.SMTPPassword = enc
	return nil
}

func UpdateResendAPIKey(db *gorm.DB, setting *models.EmailSetting, apiKey string) error {
	enc, err := encryptString(apiKey)
	if err != nil {
		return err
	}
	setting.ResendAPIKey = enc
	return nil
}

func UpdateResendWebhookSecret(db *gorm.DB, setting *models.EmailSetting, secret string) error {
	enc, err := encryptString(secret)
	if err != nil {
		return err
	}
	setting.ResendWebhookSecret = enc
	return nil
}

func UpdateAliMailClientSecret(db *gorm.DB, setting *models.EmailSetting, secret string) error {
	enc, err := encryptString(secret)
	if err != nil {
		return err
	}
	setting.AliMailClientSecret = enc
	return nil
}

func GetDecryptedResendAPIKey(setting *models.EmailSetting) (string, error) {
	if setting == nil {
		return "", errors.New("missing settings")
	}
	apiKey, err := decryptString(setting.ResendAPIKey)
	if err != nil {
		return "", err
	}
	apiKey = strings.TrimSpace(apiKey)
	if apiKey == "" {
		return "", errors.New("resend api key is not configured")
	}
	return apiKey, nil
}

func GetDecryptedAliMailClientSecret(setting *models.EmailSetting) (string, error) {
	if setting == nil {
		return "", errors.New("missing settings")
	}
	secret, err := decryptString(setting.AliMailClientSecret)
	if err != nil {
		return "", err
	}
	secret = strings.TrimSpace(secret)
	if secret == "" {
		return "", errors.New("alimail secret is not configured")
	}
	return secret, nil
}


func SendWelcomeEmailAsync(db *gorm.DB, email, fullName string) {
	to := strings.ToLower(strings.TrimSpace(email))
	if db == nil || to == "" {
		return
	}
	name := strings.TrimSpace(fullName)
	if name == "" {
		name = "Valued Partner"
	}
	go func() {
		setting, err := GetOrCreateEmailSetting(db)
		if err != nil || !setting.Enabled {
			return
		}
		siteURL := strings.TrimRight(strings.TrimSpace(os.Getenv("SITE_URL")), "/")
		if siteURL == "" {
			siteURL = "https://vibocnc.com"
		}
		subject := "Welcome to Vibocnc — Your Trade Account is Ready"
		text := fmt.Sprintf("Hello %s,\n\nWelcome to Vibocnc Industrial Automation Parts! Your account (%s) is verified and ready.\n\nBrowse CNC & PLC spare parts: %s/products\n\n--\nVibocnc Team\n", name, to, siteURL)
		html := fmt.Sprintf(
			`<!doctype html><html><body style="margin:0;padding:24px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#18181b;">`+
				`<table role="presentation" width="100%%" cellspacing="0" cellpadding="0"><tr><td align="center">`+
				`<table role="presentation" width="560" cellspacing="0" cellpadding="0" style="max-width:560px;width:100%%;background:#ffffff;border:1px solid #e4e4e7;border-radius:12px;overflow:hidden;">`+
				`<tr><td style="padding:20px 28px;background:#09090b;color:#ffffff;"><span style="font-size:18px;font-weight:700;">Vibocnc</span><span style="font-size:12px;color:#a1a1aa;margin-left:10px;">Trade Account</span></td></tr>`+
				`<tr><td style="padding:28px;"><h2 style="margin:0 0 12px 0;font-size:20px;font-weight:600;color:#09090b;">Welcome, %s</h2>`+
				`<p style="margin:0 0 18px 0;font-size:14px;line-height:1.6;color:#52525b;">Your email has been verified and your Vibocnc trade account is active. You can now manage orders, track shipments, and submit instant part inquiries across FANUC, Siemens, Mitsubishi, GE, Woodward, and 20+ OEM brands.</p>`+
				`<div style="margin:22px 0;"><a href="%s/products" style="display:inline-block;background:#09090b;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:8px;">Browse Spare Parts</a></div>`+
				`<p style="margin:0;font-size:13px;color:#71717a;">Need urgent sourcing or CNC repair? Reply directly to this email anytime.</p>`+
				`</td></tr><tr><td style="padding:16px 28px;background:#fafafa;border-top:1px solid #f4f4f5;font-size:12px;color:#71717a;">Vibocnc Industrial Automation &amp; CNC Spare Parts · <a href="%s" style="color:#18181b;text-decoration:none;">%s</a></td></tr>`+
				`</table></td></tr></table></body></html>`,
			strings.ReplaceAll(name, "<", "&lt;"), siteURL, siteURL, siteURL,
		)
		_ = SendEmail(db, EmailSendOptions{To: to, Subject: subject, Text: text, HTML: html, Headers: map[string]string{"X-Entity-Ref-ID": "welcome:" + to}})
	}()
}
