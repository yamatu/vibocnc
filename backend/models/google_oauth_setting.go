package models

import "time"

// GoogleOAuthSetting stores the Google sign-in (OAuth 2.0 "Web application"
// client) credentials edited from the admin panel.
//
// Single-row table (ID=1). The client secret is encrypted at rest with
// utils.EncryptSecret and is never serialized.
type GoogleOAuthSetting struct {
	ID              uint      `json:"id" gorm:"primaryKey"`
	Enabled         bool      `json:"enabled" gorm:"default:false"`
	ClientID        string    `json:"client_id" gorm:"size:255;default:''"`
	ClientSecretEnc string    `json:"-" gorm:"type:text"`
	RedirectURL     string    `json:"redirect_url" gorm:"size:512;default:''"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

// GoogleOAuthAdminConfig is the safe admin view (no secret).
type GoogleOAuthAdminConfig struct {
	Enabled         bool   `json:"enabled"`
	ClientID        string `json:"client_id"`
	HasClientSecret bool   `json:"has_client_secret"`
	// RedirectURL is the stored override (empty = use the site default).
	RedirectURL string `json:"redirect_url"`
	// DefaultRedirectURL is what is used when RedirectURL is empty.
	DefaultRedirectURL string `json:"default_redirect_url"`
	// EffectiveRedirectURL / JavaScriptOrigin are the exact values that must be
	// registered in Google Cloud Console.
	EffectiveRedirectURL string `json:"effective_redirect_url"`
	JavaScriptOrigin     string `json:"javascript_origin"`
	// Active reports whether the storefront currently shows the Google button.
	Active bool `json:"active"`
	// Source is where the active credentials come from: database | env | none.
	Source    string    `json:"source"`
	UpdatedAt time.Time `json:"updated_at"`
}
