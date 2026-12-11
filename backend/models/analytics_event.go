package models

import "time"

// AnalyticsEvent is one browser-side event sent by the storefront tracker:
// a pageview or a named interaction (add_to_cart, begin_checkout, purchase…).
//
// Unlike VisitorLog (server-side request log, kept for history), these rows
// only exist when a real browser executed the page, so crawlers and API
// scrapers do not inflate the numbers.
type AnalyticsEvent struct {
	ID          uint64    `gorm:"primaryKey" json:"id"`
	EventUID    string    `gorm:"size:40;uniqueIndex" json:"event_uid"`
	SessionID   string    `gorm:"size:40;index:idx_ae_session_time,priority:1;index:idx_ae_sess_type_name,priority:1" json:"session_id"`
	VisitorID   string    `gorm:"size:40;index" json:"visitor_id"`
	Type        string    `gorm:"size:16;index:idx_ae_time_type,priority:2;index:idx_ae_bot_type_time,priority:2;index:idx_ae_sess_type_name,priority:2" json:"type"` // pageview | event
	Name        string    `gorm:"size:64;index:idx_ae_sess_type_name,priority:3" json:"name"`
	Path        string    `gorm:"size:500" json:"path"`
	Title       string    `gorm:"size:300" json:"title"`
	ProductSlug string    `gorm:"size:255;index" json:"product_slug"`
	EngagedMs   int       `gorm:"default:0" json:"engaged_ms"`
	ScrollPct   int       `gorm:"default:0" json:"scroll_pct"`
	Props       string    `gorm:"type:text" json:"props"`
	Value       float64   `gorm:"type:decimal(12,2);default:0" json:"value"`
	IsBot       bool      `gorm:"default:false;index:idx_ae_bot_type_time,priority:1;index:idx_ae_bot_time,priority:1" json:"is_bot"`
	CreatedAt   time.Time `gorm:"type:datetime(3);index:idx_ae_time_type,priority:1;index:idx_ae_session_time,priority:2;index:idx_ae_bot_type_time,priority:3;index:idx_ae_bot_time,priority:2" json:"created_at"`
}

func (AnalyticsEvent) TableName() string {
	return "analytics_events"
}

// AnalyticsSession is one visit (GA/Plausible definition: ends after 30
// minutes of inactivity). It is upserted by the batch writer on every
// pageview, so dashboards never have to re-derive visits from raw events.
type AnalyticsSession struct {
	SessionID    string    `gorm:"primaryKey;size:40" json:"session_id"`
	VisitorID    string    `gorm:"size:40;index" json:"visitor_id"`
	IsNewVisitor bool      `gorm:"default:false" json:"is_new_visitor"`
	CustomerID   *uint     `gorm:"index" json:"customer_id"`
	IPAddress    string    `gorm:"size:45;index:idx_as_ip_lastseen,priority:1" json:"ip_address"`
	CountryCode  string    `gorm:"size:2" json:"country_code"`
	Country      string    `gorm:"size:100" json:"country"`
	Region       string    `gorm:"size:100" json:"region"`
	City         string    `gorm:"size:100" json:"city"`
	Channel      string    `gorm:"size:32" json:"channel"`
	ReferrerHost string    `gorm:"size:255" json:"referrer_host"`
	Referrer     string    `gorm:"size:1000" json:"referrer"`
	UTMSource     string    `gorm:"size:150" json:"utm_source"`
	UTMMedium     string    `gorm:"size:150" json:"utm_medium"`
	UTMCampaign   string    `gorm:"size:150" json:"utm_campaign"`
	SearchKeyword string    `gorm:"size:200;not null;default:''" json:"search_keyword"`
	Device        string    `gorm:"size:16" json:"device"`
	Browser      string    `gorm:"size:50" json:"browser"`
	OS           string    `gorm:"size:50" json:"os"`
	ScreenWidth  int       `gorm:"default:0" json:"screen_width"`
	Language     string    `gorm:"size:20" json:"language"`
	EntryPath    string    `gorm:"size:500" json:"entry_path"`
	ExitPath     string    `gorm:"size:500" json:"exit_path"`
	Pageviews    int       `gorm:"default:0" json:"pageviews"`
	Events       int       `gorm:"default:0" json:"events"`
	IsBot        bool      `gorm:"default:false;index:idx_as_started,priority:2;index:idx_as_bot_started,priority:1;index:idx_as_bot_lastseen,priority:1" json:"is_bot"`
	StartedAt    time.Time `gorm:"type:datetime(3);index:idx_as_started,priority:1;index:idx_as_bot_started,priority:2" json:"started_at"`
	LastSeenAt   time.Time `gorm:"type:datetime(3);index;index:idx_as_bot_lastseen,priority:2;index:idx_as_ip_lastseen,priority:2" json:"last_seen_at"`
}

func (AnalyticsSession) TableName() string {
	return "analytics_sessions"
}
