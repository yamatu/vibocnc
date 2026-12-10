package models

import "time"

type EmailUnsubscribe struct {
	ID         uint      `gorm:"primaryKey" json:"id"`
	Email      string    `gorm:"size:255;uniqueIndex;not null" json:"email"`
	Reason     string    `gorm:"size:255" json:"reason"`
	Source     string    `gorm:"size:32;default:'link'" json:"source"`
	CampaignID *uint     `gorm:"index" json:"campaign_id,omitempty"`
	CreatedAt  time.Time `json:"created_at"`
}

func (EmailUnsubscribe) TableName() string { return "email_unsubscribes" }

type EmailCampaign struct {
	ID                 uint       `gorm:"primaryKey" json:"id"`
	Name               string     `gorm:"size:200;not null" json:"name"`
	Subject            string     `gorm:"size:300;not null" json:"subject"`
	Preheader          string     `gorm:"size:300" json:"preheader"`
	HTMLContent        string     `gorm:"type:longtext" json:"html_content"`
	TextContent        string     `gorm:"type:longtext" json:"text_content"`
	AudienceType       string     `gorm:"size:48;not null;default:'all_contacts_and_customers'" json:"audience_type"`
	AudienceFilterJSON string     `gorm:"type:text" json:"audience_filter_json"`
	Status             string     `gorm:"size:24;index;default:'draft'" json:"status"`
	TotalRecipients    int        `gorm:"default:0" json:"total_recipients"`
	SentCount          int        `gorm:"default:0" json:"sent_count"`
	FailedCount        int        `gorm:"default:0" json:"failed_count"`
	SkippedCount       int        `gorm:"default:0" json:"skipped_count"`
	OpenCount          int        `gorm:"default:0" json:"open_count"`
	UniqueOpenCount    int        `gorm:"default:0" json:"unique_open_count"`
	UnsubscribeCount   int        `gorm:"default:0" json:"unsubscribe_count"`
	RatePerMinute      int        `gorm:"default:30" json:"rate_per_minute"`
	CreatedBy          string     `gorm:"size:100" json:"created_by"`
	StartedAt          *time.Time `json:"started_at,omitempty"`
	CompletedAt        *time.Time `json:"completed_at,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

func (EmailCampaign) TableName() string { return "email_campaigns" }

type EmailCampaignRecipient struct {
	ID           uint       `gorm:"primaryKey" json:"id"`
	CampaignID   uint       `gorm:"index:idx_ecr_camp_status,priority:1;not null" json:"campaign_id"`
	TrackingUID  string     `gorm:"size:48;uniqueIndex;not null" json:"tracking_uid"`
	Email        string     `gorm:"size:255;index;not null" json:"email"`
	FullName     string     `gorm:"size:200" json:"full_name"`
	Company      string     `gorm:"size:200" json:"company"`
	Source       string     `gorm:"size:32;default:'customer'" json:"source"`
	Status       string     `gorm:"size:24;index:idx_ecr_camp_status,priority:2;default:'pending'" json:"status"`
	ErrorMessage string     `gorm:"size:500" json:"error_message"`
	SentAt       *time.Time `json:"sent_at,omitempty"`
	OpenedAt     *time.Time `json:"opened_at,omitempty"`
	OpenCount    int        `gorm:"default:0" json:"open_count"`
	CreatedAt    time.Time  `json:"created_at"`
	UpdatedAt    time.Time  `json:"updated_at"`
}

func (EmailCampaignRecipient) TableName() string { return "email_campaign_recipients" }
