package controllers

// Google sign-in for storefront customers (OAuth 2.0 authorization-code flow).
//
//   GET /api/v1/customer/google/config   -> {"enabled": bool}
//   GET /api/v1/customer/google/start    -> 302 to Google (sets a short-lived state cookie)
//   GET /api/v1/customer/google/callback -> exchanges the code, finds or creates the
//                                            customer by verified email, sets the normal
//                                            customer_token cookie, 302 back to /login.
//
// Configuration: Admin -> Google Sign-in (stored in google_oauth_settings,
// secret encrypted). Legacy GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET /
// GOOGLE_REDIRECT_URL environment variables are still honoured as a fallback.
// See customer_google_settings.go.
//
// The ID token is received directly from Google's token endpoint over TLS and
// authenticated with our client secret, so per OpenID Connect Core 3.1.3.7 its
// signature does not need to be re-verified; iss/aud/exp/email_verified are checked.

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fanuc-backend/config"
	"fanuc-backend/models"
	"fanuc-backend/utils"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

const (
	googleAuthEndpoint  = "https://accounts.google.com/o/oauth2/v2/auth"
	googleTokenEndpoint = "https://oauth2.googleapis.com/token"
	googleStateCookie   = "google_oauth_state"
	googleCookiePath    = "/api/v1/customer/google"
	googleStateTTL      = 10 * time.Minute
)

type googleOAuthSettings struct {
	ClientID     string
	ClientSecret string
	RedirectURL  string
}

// googleSafeReturnPath only allows same-site relative paths ("/account", "/checkout?x=1").
func googleSafeReturnPath(raw string) string {
	p := strings.TrimSpace(raw)
	if p == "" || !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") ||
		strings.Contains(p, "\\") || strings.ContainsAny(p, "\r\n\t") || len(p) > 512 {
		return "/account"
	}
	if strings.HasPrefix(p, "/api/") || strings.HasPrefix(p, "/admin") {
		return "/account"
	}
	return p
}

func googleRandomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func googleLoginRedirect(c *gin.Context, returnPath, errCode string) {
	q := url.Values{}
	if errCode != "" {
		q.Set("google_error", errCode)
	} else {
		q.Set("google", "success")
	}
	q.Set("returnUrl", googleSafeReturnPath(returnPath))
	c.Redirect(http.StatusFound, "/login?"+q.Encode())
}

func setGoogleStateCookie(c *gin.Context, value string, maxAge int) {
	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(googleStateCookie, value, maxAge, googleCookiePath, "", utils.AuthCookieSecure(c), true)
}

// GoogleConfig tells the frontend whether to render the Google button.
func (cc *CustomerController) GoogleConfig(c *gin.Context) {
	_, ok := loadGoogleOAuthSettings()
	c.JSON(http.StatusOK, models.APIResponse{Success: true, Data: gin.H{"enabled": ok}})
}

// GoogleStart redirects the browser to Google's consent screen.
func (cc *CustomerController) GoogleStart(c *gin.Context) {
	returnPath := googleSafeReturnPath(c.Query("returnUrl"))
	settings, ok := loadGoogleOAuthSettings()
	if !ok {
		googleLoginRedirect(c, returnPath, "not_configured")
		return
	}

	state, err := googleRandomToken()
	if err != nil {
		googleLoginRedirect(c, returnPath, "internal")
		return
	}
	encodedReturn := base64.RawURLEncoding.EncodeToString([]byte(returnPath))
	setGoogleStateCookie(c, state+"."+encodedReturn, int(googleStateTTL.Seconds()))

	q := url.Values{}
	q.Set("client_id", settings.ClientID)
	q.Set("redirect_uri", settings.RedirectURL)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	q.Set("prompt", "select_account")
	q.Set("access_type", "online")
	c.Redirect(http.StatusFound, googleAuthEndpoint+"?"+q.Encode())
}

type googleTokenResponse struct {
	IDToken          string `json:"id_token"`
	Error            string `json:"error"`
	ErrorDescription string `json:"error_description"`
}

type googleIDClaims struct {
	Iss           string          `json:"iss"`
	Aud           string          `json:"aud"`
	Sub           string          `json:"sub"`
	Exp           int64           `json:"exp"`
	Email         string          `json:"email"`
	EmailVerified json.RawMessage `json:"email_verified"`
	Name          string          `json:"name"`
}

func (g googleIDClaims) emailVerified() bool {
	v := strings.Trim(strings.TrimSpace(string(g.EmailVerified)), `"`)
	return strings.EqualFold(v, "true")
}

func exchangeGoogleCode(settings googleOAuthSettings, code string) (*googleIDClaims, error) {
	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", settings.ClientID)
	form.Set("client_secret", settings.ClientSecret)
	form.Set("redirect_uri", settings.RedirectURL)
	form.Set("grant_type", "authorization_code")

	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.PostForm(googleTokenEndpoint, form)
	if err != nil {
		return nil, fmt.Errorf("token request failed: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read token response: %w", err)
	}

	var tr googleTokenResponse
	if err := json.Unmarshal(body, &tr); err != nil {
		return nil, fmt.Errorf("decode token response (status %d)", resp.StatusCode)
	}
	if resp.StatusCode != http.StatusOK || tr.IDToken == "" {
		return nil, fmt.Errorf("token endpoint status %d: %s %s", resp.StatusCode, tr.Error, tr.ErrorDescription)
	}

	parts := strings.Split(tr.IDToken, ".")
	if len(parts) != 3 {
		return nil, errors.New("malformed id_token")
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, errors.New("malformed id_token payload")
	}
	var claims googleIDClaims
	if err := json.Unmarshal(payload, &claims); err != nil {
		return nil, errors.New("invalid id_token claims")
	}

	if claims.Iss != "https://accounts.google.com" && claims.Iss != "accounts.google.com" {
		return nil, fmt.Errorf("unexpected issuer %q", claims.Iss)
	}
	if claims.Aud != settings.ClientID {
		return nil, errors.New("audience mismatch")
	}
	if claims.Exp > 0 && time.Now().Unix() > claims.Exp+60 {
		return nil, errors.New("id_token expired")
	}
	return &claims, nil
}

// GoogleCallback completes sign-in / sign-up.
func (cc *CustomerController) GoogleCallback(c *gin.Context) {
	cookieValue, _ := c.Cookie(googleStateCookie)
	setGoogleStateCookie(c, "", -1) // one-time use

	returnPath := "/account"
	expectedState := ""
	if parts := strings.SplitN(cookieValue, ".", 2); len(parts) == 2 {
		expectedState = parts[0]
		if decoded, err := base64.RawURLEncoding.DecodeString(parts[1]); err == nil {
			returnPath = googleSafeReturnPath(string(decoded))
		}
	}

	if e := c.Query("error"); e != "" {
		code := "failed"
		if e == "access_denied" {
			code = "cancelled"
		}
		googleLoginRedirect(c, returnPath, code)
		return
	}

	state := c.Query("state")
	if expectedState == "" || state == "" ||
		subtle.ConstantTimeCompare([]byte(state), []byte(expectedState)) != 1 {
		googleLoginRedirect(c, returnPath, "state")
		return
	}

	settings, ok := loadGoogleOAuthSettings()
	if !ok {
		googleLoginRedirect(c, returnPath, "not_configured")
		return
	}
	code := strings.TrimSpace(c.Query("code"))
	if code == "" {
		googleLoginRedirect(c, returnPath, "failed")
		return
	}

	claims, err := exchangeGoogleCode(settings, code)
	if err != nil {
		log.Printf("google login: %v", err)
		googleLoginRedirect(c, returnPath, "failed")
		return
	}
	email := strings.ToLower(strings.TrimSpace(claims.Email))
	if email == "" || !claims.emailVerified() {
		googleLoginRedirect(c, returnPath, "email_unverified")
		return
	}

	db := config.GetDB()
	customer, err := findOrCreateGoogleCustomer(db, email, claims.Name)
	if err != nil {
		log.Printf("google login: customer upsert failed for %s: %v", email, err)
		googleLoginRedirect(c, returnPath, "internal")
		return
	}
	if !customer.IsActive {
		googleLoginRedirect(c, returnPath, "account_inactive")
		return
	}

	now := time.Now()
	updates := map[string]any{"last_login_at": &now}
	if !customer.IsVerified {
		updates["is_verified"] = true
	}
	if strings.TrimSpace(customer.FullName) == "" && strings.TrimSpace(claims.Name) != "" {
		updates["full_name"] = strings.TrimSpace(claims.Name)
	}
	_ = db.Model(customer).Updates(updates).Error

	token, err := utils.GenerateCustomerJWT(customer.ID, customer.Email)
	if err != nil {
		googleLoginRedirect(c, returnPath, "internal")
		return
	}
	utils.SetAuthCookie(c, utils.CustomerAuthCookieName, token, utils.CustomerJWTTTL())
	googleLoginRedirect(c, returnPath, "")
}

func findOrCreateGoogleCustomer(db *gorm.DB, email, name string) (*models.Customer, error) {
	var customer models.Customer
	err := db.Where("LOWER(email) = ?", email).First(&customer).Error
	if err == nil {
		return &customer, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}

	fullName := strings.TrimSpace(name)
	if fullName == "" {
		fullName = strings.SplitN(email, "@", 2)[0]
	}
	// Google-only accounts get an unguessable random password; the customer can
	// set a real one later through "Forgot password".
	randomPassword, err := googleRandomToken()
	if err != nil {
		return nil, err
	}
	hashed, err := bcrypt.GenerateFromPassword([]byte(randomPassword), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}

	customer = models.Customer{
		Email:      email,
		Password:   string(hashed),
		FullName:   fullName,
		IsActive:   true,
		IsVerified: true,
	}
	if createErr := db.Create(&customer).Error; createErr != nil {
		// Concurrent first login with the same email: reuse the row that won.
		var existing models.Customer
		if db.Where("LOWER(email) = ?", email).First(&existing).Error == nil {
			return &existing, nil
		}
		return nil, createErr
	}
	return &customer, nil
}
