package services

import "testing"

func TestClassifyChannel(t *testing.T) {
	cases := []struct {
		name        string
		refHost     string
		utmSource   string
		utmMedium   string
		paidClick   bool
		socialClick bool
		want        string
	}{
		{"direct", "", "", "", false, false, ChannelDirect},
		{"google organic", "google.co.uk", "", "", false, false, ChannelOrganicSearch},
		{"bing organic", "bing.com", "", "", false, false, ChannelOrganicSearch},
		{"google ads gclid", "google.com", "", "", true, false, ChannelPaid},
		{"cpc utm", "", "google", "cpc", false, false, ChannelPaid},
		{"chatgpt ai", "chatgpt.com", "", "", false, false, ChannelAI},
		{"perplexity ai", "perplexity.ai", "", "", false, false, ChannelAI},
		{"claude utm", "", "claude", "", false, false, ChannelAI},
		{"youtube social", "youtube.com", "", "", false, false, ChannelSocial},
		{"fbclid social", "", "", "", false, true, ChannelSocial},
		{"gmail email", "mail.google.com", "", "", false, false, ChannelEmail},
		{"newsletter utm", "", "weekly_newsletter", "", false, false, ChannelEmail},
		{"referral", "rcgroups.com", "", "", false, false, ChannelReferral},
		{"custom campaign", "", "partner_promo", "qr", false, false, ChannelCampaign},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ClassifyChannel(tc.refHost, tc.utmSource, tc.utmMedium, tc.paidClick, tc.socialClick)
			if got != tc.want {
				t.Fatalf("ClassifyChannel(%q,%q,%q,%v,%v) = %q, want %q",
					tc.refHost, tc.utmSource, tc.utmMedium, tc.paidClick, tc.socialClick, got, tc.want)
			}
		})
	}
}

func TestParseUserAgent(t *testing.T) {
	desktop := ParseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", 1920, false)
	if desktop.Device != "desktop" || desktop.Browser != "Chrome" || desktop.OS != "Windows" {
		t.Fatalf("unexpected desktop UA: %+v", desktop)
	}

	ipad := ParseUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", 1024, true)
	if ipad.Device != "tablet" || ipad.OS != "iOS" || ipad.Browser != "Safari" {
		t.Fatalf("expected iPadOS tablet/iOS/Safari, got %+v", ipad)
	}

	iphone := ParseUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1", 390, true)
	if iphone.Device != "mobile" || iphone.OS != "iOS" {
		t.Fatalf("expected iPhone mobile/iOS, got %+v", iphone)
	}
}

func TestParseExcludedIPsAndIsPublicIP(t *testing.T) {
	ips, nets, invalid := ParseExcludedIPs("1.2.3.4, 203.0.113.0/24\nnot-an-ip")
	if len(ips) != 1 || len(nets) != 1 || len(invalid) != 1 || invalid[0] != "not-an-ip" {
		t.Fatalf("unexpected parse result: ips=%v nets=%v invalid=%v", ips, nets, invalid)
	}
	s := CollectSettings{ips: ips, nets: nets}
	if !s.IsExcludedIP("1.2.3.4") || !s.IsExcludedIP("203.0.113.42") || s.IsExcludedIP("8.8.8.8") {
		t.Fatalf("unexpected IsExcludedIP behavior")
	}

	if IsPublicIP("127.0.0.1") || IsPublicIP("192.168.1.5") || IsPublicIP("172.16.0.1") {
		t.Fatalf("private IPs must not be public")
	}
	if !IsPublicIP("172.58.12.34") || !IsPublicIP("38.148.249.4") {
		t.Fatalf("public IPs must be recognized as public")
	}
}

func TestParseSitePathAndProductSlug(t *testing.T) {
	p, _, ok := parseSitePath("https://vibocnc.com/zh-CN/products/TOYAN-V8/", "vibocnc.com")
	if !ok || p != "/zh-CN/products/TOYAN-V8" {
		t.Fatalf("unexpected path: %q ok=%v", p, ok)
	}
	m := productPathRe.FindStringSubmatch(p)
	if m == nil || m[1] != "TOYAN-V8" {
		t.Fatalf("expected product slug TOYAN-V8, got %v", m)
	}
	if _, _, ok := parseSitePath("https://evil.example/products/x", "vibocnc.com"); ok {
		t.Fatalf("foreign host should be rejected")
	}
}
