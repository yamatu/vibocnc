package controllers

// Admin-editable Google sign-in settings.
//
//   GET  /api/v1/admin/google-login/settings
//   PUT  /api/v1/admin/google-login/settings
//   POST /api/v1/admin/google-login/test
//
// Resolution order for the storefront (resolveGoogleOAuthSettings):
//   1. Once a Client ID has been saved in the admin panel, the database row is
//      authoritative (including its on/off switch).
//   2. Otherwise the legacy GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET /
//      GOOGLE_REDIRECT_URL environment variables are used.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/utils"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

const (
	googleDefaultSiteURL  = "https://vibocnc.com"
	googleCallbackPath    = googleCookiePath + "/callback"
	googleClientIDSuffix  = ".apps.googleusercontent.com"
	googleSourceDatabase  = "database"
	googleSourceEnv       = "env"
	googleSourceNone      = "none"
	googleMaxSecretLength = 255
)

func getOrCreateGoogleOAuthSetting(db *gorm.DB) (*models.GoogleOAuthSetting, error) {
	var s models.GoogleOAuthSetting
	err := db.First(&s, 1).Error
	if err == nil {
		return &s, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	s = models.GoogleOAuthSetting{ID: 1}
	if err := db.Create(&s).Error; err != nil {
		return nil, err
	}
	return &s, nil
}

func googleDefaultRedirectURL() string {
	site := strings.TrimRight(strings.TrimSpace(os.Getenv("SITE_URL")), "/")
	if site == "" {
		site = googleDefaultSiteURL
	}
	return site + googleCallbackPath
}

func googleOriginOf(raw string) string {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme == "" || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

func envGoogleOAuthSettings() googleOAuthSettings {
	s := googleOAuthSettings{
		ClientID:     strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
		ClientSecret: strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_SECRET")),
		RedirectURL:  strings.TrimSpace(os.Getenv("GOOGLE_REDIRECT_URL")),
	}
	if s.RedirectURL == "" {
		s.RedirectURL = googleDefaultRedirectURL()
	}
	return s
}

// googleSettingsFromRow builds settings from the stored row, decrypting the
// secret when present. The Enabled flag is NOT checked here.
func googleSettingsFromRow(row *models.GoogleOAuthSetting) (googleOAuthSettings, error) {
	s := googleOAuthSettings{
		ClientID:    strings.TrimSpace(row.ClientID),
		RedirectURL: strings.TrimSpace(row.RedirectURL),
	}
	if s.RedirectURL == "" {
		s.RedirectURL = googleDefaultRedirectURL()
	}
	if strings.TrimSpace(row.ClientSecretEnc) != "" {
		secret, err := utils.DecryptSecret(row.ClientSecretEnc)
		if err != nil {
			return s, fmt.Errorf("decrypt google client secret: %w", err)
		}
		s.ClientSecret = strings.TrimSpace(secret)
	}
	return s, nil
}

// resolveGoogleOAuthSettings returns the effective storefront configuration,
// where it came from, and whether Google sign-in is usable.
func resolveGoogleOAuthSettings() (googleOAuthSettings, string, bool) {
	if db := config.GetDB(); db != nil {
		var row models.GoogleOAuthSetting
		if err := db.First(&row, 1).Error; err == nil && strings.TrimSpace(row.ClientID) != "" {
			s, decErr := googleSettingsFromRow(&row)
			if decErr != nil {
				log.Printf("google login: %v", decErr)
				return s, googleSourceDatabase, false
			}
			return s, googleSourceDatabase, row.Enabled && s.ClientID != "" && s.ClientSecret != ""
		}
	}
	env := envGoogleOAuthSettings()
	if env.ClientID != "" && env.ClientSecret != "" {
		return env, googleSourceEnv, true
	}
	return env, googleSourceNone, false
}

func loadGoogleOAuthSettings() (googleOAuthSettings, bool) {
	s, _, ok := resolveGoogleOAuthSettings()
	return s, ok
}

func googleAdminConfig(row *models.GoogleOAuthSetting) models.GoogleOAuthAdminConfig {
	effective, source, active := resolveGoogleOAuthSettings()
	redirect := effective.RedirectURL
	if source != googleSourceDatabase && strings.TrimSpace(row.RedirectURL) != "" {
		redirect = strings.TrimSpace(row.RedirectURL)
	}
	return models.GoogleOAuthAdminConfig{
		Enabled:              row.Enabled,
		ClientID:             row.ClientID,
		HasClientSecret:      strings.TrimSpace(row.ClientSecretEnc) != "",
		RedirectURL:          row.RedirectURL,
		DefaultRedirectURL:   googleDefaultRedirectURL(),
		EffectiveRedirectURL: redirect,
		JavaScriptOrigin:     googleOriginOf(redirect),
		Active:               active,
		Source:               source,
		UpdatedAt:            row.UpdatedAt,
	}
}

func validateGoogleRedirectURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return errors.New("invalid URL")
	}
	host := strings.ToLower(u.Hostname())
	isLocal := host == "localhost" || host == "127.0.0.1"
	if u.Scheme != "https" && !(u.Scheme == "http" && isLocal) {
		return errors.New("must start with https://")
	}
	if strings.TrimRight(u.Path, "/") != googleCallbackPath || u.RawQuery != "" || u.Fragment != "" {
		return fmt.Errorf("path must be exactly %s", googleCallbackPath)
	}
	return nil
}

type GoogleLoginSettingsController struct{}

func googleSettingsError(c *gin.Context, status int, zh, en, code string) {
	c.JSON(status, models.APIResponse{Success: false, Message: zh + " / " + en, Error: code})
}

// GetSettings: GET /api/v1/admin/google-login/settings
func (gc *GoogleLoginSettingsController) GetSettings(c *gin.Context) {
	row, err := getOrCreateGoogleOAuthSetting(config.GetDB())
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to load settings", Error: utils.PublicError(err, "internal_error")})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "OK", Data: googleAdminConfig(row)})
}

type updateGoogleLoginSettingsRequest struct {
	Enabled      *bool   `json:"enabled"`
	ClientID     *string `json:"client_id"`
	ClientSecret *string `json:"client_secret"`
	ClearSecret  bool    `json:"clear_secret"`
	RedirectURL  *string `json:"redirect_url"`
}

// UpdateSettings: PUT /api/v1/admin/google-login/settings
func (gc *GoogleLoginSettingsController) UpdateSettings(c *gin.Context) {
	var req updateGoogleLoginSettingsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: "Invalid request", Error: err.Error()})
		return
	}
	db := config.GetDB()
	row, err := getOrCreateGoogleOAuthSetting(db)
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to load settings", Error: utils.PublicError(err, "internal_error")})
		return
	}

	if req.ClientID != nil {
		id := strings.TrimSpace(*req.ClientID)
		if id != "" && (!strings.HasSuffix(id, googleClientIDSuffix) || len(id) > 255 || strings.ContainsAny(id, " \t\r\n")) {
			googleSettingsError(c, http.StatusBadRequest,
				"客户端 ID 格式不对，应以 .apps.googleusercontent.com 结尾",
				"Client ID must end with .apps.googleusercontent.com", "google_client_id_invalid")
			return
		}
		row.ClientID = id
	}
	if req.RedirectURL != nil {
		redirect := strings.TrimSpace(*req.RedirectURL)
		if redirect != "" {
			if vErr := validateGoogleRedirectURL(redirect); vErr != nil {
				googleSettingsError(c, http.StatusBadRequest,
					"重定向 URI 无效（必须是 https，路径为 "+googleCallbackPath+"）",
					"Invalid redirect URI: "+vErr.Error(), "google_redirect_invalid")
				return
			}
			redirect = strings.TrimRight(redirect, "/")
		}
		row.RedirectURL = redirect
	}
	if req.ClearSecret {
		row.ClientSecretEnc = ""
	}
	if req.ClientSecret != nil && strings.TrimSpace(*req.ClientSecret) != "" {
		secret := strings.TrimSpace(*req.ClientSecret)
		if len(secret) > googleMaxSecretLength || strings.ContainsAny(secret, " \t\r\n") {
			googleSettingsError(c, http.StatusBadRequest, "客户端密钥格式不对", "Invalid client secret", "google_client_secret_invalid")
			return
		}
		encrypted, encErr := utils.EncryptSecret(secret)
		if encErr != nil {
			if respondSecretEncryptionFailure(c, "Google Client Secret", encErr) {
				return
			}
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to encrypt client secret", Error: utils.PublicError(encErr, "internal_error")})
			return
		}
		row.ClientSecretEnc = encrypted
	}
	if req.Enabled != nil {
		row.Enabled = *req.Enabled
	}
	if row.Enabled && (row.ClientID == "" || row.ClientSecretEnc == "") {
		googleSettingsError(c, http.StatusBadRequest,
			"启用前请先填写客户端 ID 和客户端密钥",
			"Client ID and Client Secret are required before enabling", "google_keys_required")
		return
	}

	if err := db.Save(row).Error; err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to save settings", Error: utils.PublicError(err, "internal_error")})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: "Saved", Data: googleAdminConfig(row)})
}

// probeGoogleClient sends a deliberately invalid authorization code to Google's
// token endpoint. Google authenticates the client before looking at the code,
// so "invalid_grant" proves the Client ID / Secret pair is correct while
// "invalid_client" means it is wrong. No user data is involved.
func probeGoogleClient(ctx context.Context, s googleOAuthSettings) (bool, string, string) {
	form := url.Values{}
	form.Set("code", "yaws-connection-test")
	form.Set("client_id", s.ClientID)
	form.Set("client_secret", s.ClientSecret)
	form.Set("redirect_uri", s.RedirectURL)
	form.Set("grant_type", "authorization_code")

	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, googleTokenEndpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return false, "无法创建请求 / Could not build request", err.Error()
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return false, "服务器无法连接 Google / The server could not reach Google", err.Error()
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	var tr googleTokenResponse
	_ = json.Unmarshal(body, &tr)

	switch tr.Error {
	case "invalid_grant":
		return true, "客户端 ID 和密钥验证通过 / Client ID and secret are valid", ""
	case "invalid_client", "unauthorized_client":
		return false, "客户端 ID 或密钥不正确，请重新复制 / Client ID or secret is wrong", tr.Error
	case "redirect_uri_mismatch":
		return false, "重定向 URI 与 Google 控制台里填写的不一致 / Redirect URI mismatch", tr.Error
	case "":
		return false, fmt.Sprintf("Google 返回了意外结果（HTTP %d）/ Unexpected response", resp.StatusCode), "unexpected_response"
	default:
		return false, "Google 返回错误：" + tr.Error + " / Google error: " + tr.ErrorDescription, tr.Error
	}
}

// TestSettings: POST /api/v1/admin/google-login/test
// Tests the saved credentials (or the env fallback) even while disabled.
func (gc *GoogleLoginSettingsController) TestSettings(c *gin.Context) {
	row, err := getOrCreateGoogleOAuthSetting(config.GetDB())
	if err != nil {
		c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to load settings", Error: utils.PublicError(err, "internal_error")})
		return
	}
	var s googleOAuthSettings
	if strings.TrimSpace(row.ClientID) != "" {
		s, err = googleSettingsFromRow(row)
		if err != nil {
			c.JSON(http.StatusInternalServerError, models.APIResponse{Success: false, Message: "Failed to decrypt client secret", Error: utils.PublicError(err, "internal_error")})
			return
		}
	} else {
		s = envGoogleOAuthSettings()
	}
	if s.ClientID == "" || s.ClientSecret == "" {
		googleSettingsError(c, http.StatusBadRequest, "请先保存客户端 ID 和客户端密钥", "Save the Client ID and Client Secret first", "google_keys_required")
		return
	}

	ok, msg, code := probeGoogleClient(c.Request.Context(), s)
	if !ok {
		c.JSON(http.StatusBadRequest, models.APIResponse{Success: false, Message: msg, Error: code})
		return
	}
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Message: msg})
}
