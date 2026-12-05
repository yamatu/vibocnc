package models

import "time"

// CloudflareChallengeRule records temporary per-IP Cloudflare challenge rules.
type CloudflareChallengeRule struct {
	ID        uint      `gorm:"primaryKey" json:"id"`
	IPAddress string    `gorm:"size:45;uniqueIndex" json:"ip_address"`
	RuleID    string    `gorm:"size:128;index" json:"rule_id"`
	Reason    string    `gorm:"size:255" json:"reason"`
	ExpiresAt time.Time `gorm:"index" json:"expires_at"`
	CreatedAt time.Time `json:"created_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

func (CloudflareChallengeRule) TableName() string { return "cloudflare_challenge_rules" }
