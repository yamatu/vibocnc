package services

import "testing"

func TestNormalizeAliMailEndpointRejectsUnsafeTargets(t *testing.T) {
	t.Parallel()

	blocked := []string{
		"http://8.8.8.8",
		"https://127.0.0.1",
		"https://169.254.169.254/latest/meta-data",
		"https://8.8.8.8/api",
		"https://8.8.8.8?redirect=internal",
	}
	for _, endpoint := range blocked {
		endpoint := endpoint
		t.Run(endpoint, func(t *testing.T) {
			t.Parallel()
			if _, err := normalizeAliMailEndpoint(endpoint); err == nil {
				t.Fatalf("normalizeAliMailEndpoint(%q) accepted an unsafe endpoint", endpoint)
			}
		})
	}
}

func TestNormalizeAliMailEndpointAcceptsPublicHTTPSOrigin(t *testing.T) {
	t.Parallel()

	got, err := normalizeAliMailEndpoint("https://8.8.8.8/")
	if err != nil {
		t.Fatalf("expected public HTTPS origin to be accepted: %v", err)
	}
	if got != "https://8.8.8.8" {
		t.Fatalf("normalized endpoint = %q, want %q", got, "https://8.8.8.8")
	}
}

func TestAliMailSendRetryableStatuses(t *testing.T) {
	t.Parallel()

	tests := []struct {
		status int
		want   bool
	}{
		{status: 500, want: true},
		{status: 502, want: true},
		{status: 503, want: true},
		{status: 504, want: true},
		{status: 400, want: false},
		{status: 401, want: false},
		{status: 429, want: false},
	}
	for _, test := range tests {
		if got := isRetryableAliMailSendStatus(test.status); got != test.want {
			t.Errorf("isRetryableAliMailSendStatus(%d) = %v, want %v", test.status, got, test.want)
		}
	}
}
