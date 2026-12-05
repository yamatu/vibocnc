package services

import (
	"context"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

type guardTestTransport func(*http.Request) (*http.Response, error)

func (transport guardTestTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	return transport(request)
}

func TestAIRequestGuardStopsRepeatedFailures(t *testing.T) {
	for _, status := range []int{401, 402, 403, 429, 500} {
		t.Run(http.StatusText(status), func(t *testing.T) {
			var calls, pauses atomic.Int32
			ctx := WithAIRequestGuard(context.Background(), func(string) { pauses.Add(1) })
			client := GuardAIRequestClient(ctx, &http.Client{Transport: guardTestTransport(func(*http.Request) (*http.Response, error) {
				calls.Add(1)
				return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader("account data must stay private")), Header: make(http.Header)}, nil
			})})
			var workers sync.WaitGroup
			for index := 0; index < AIRequestFailureLimit+4; index++ {
				workers.Add(1)
				go func() {
					defer workers.Done()
					request, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://example.com/api", nil)
					response, _ := client.Do(request)
					if response != nil {
						response.Body.Close()
					}
				}()
			}
			workers.Wait()
			want := int32(AIRequestFailureLimit)
			if calls.Load() != want || pauses.Load() != 1 {
				t.Fatalf("calls=%d pauses=%d want calls=%d", calls.Load(), pauses.Load(), want)
			}
			reason := AIRequestPauseReason(ctx)
			if reason == "" || strings.Contains(reason, "account data") {
				t.Fatalf("unsafe or missing reason: %q", reason)
			}
		})
	}
}

func TestAIRequestGuardResetsOnSuccessAndManualResume(t *testing.T) {
	statuses := []int{402, 402, 200}
	for index := 0; index < AIRequestFailureLimit; index++ {
		statuses = append(statuses, 402)
	}
	calls := 0
	client := &http.Client{Transport: guardTestTransport(func(*http.Request) (*http.Response, error) {
		status := statuses[calls%len(statuses)]
		calls++
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader("{}")), Header: make(http.Header)}, nil
	})}
	ctx := WithAIRequestGuard(context.Background(), nil)
	guarded := GuardAIRequestClient(ctx, client)
	for index := 0; index < len(statuses); index++ {
		request, _ := http.NewRequestWithContext(ctx, http.MethodPost, "https://example.com/api", nil)
		response, err := guarded.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if index < len(statuses)-1 && AIRequestPauseReason(ctx) != "" {
			t.Fatal("success did not reset consecutive failures")
		}
	}
	if AIRequestPauseReason(ctx) == "" {
		t.Fatal("failure limit did not pause")
	}
	resumed := WithAIRequestGuard(context.Background(), nil)
	request, _ := http.NewRequestWithContext(resumed, http.MethodPost, "https://example.com/api", nil)
	response, err := GuardAIRequestClient(resumed, client).Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if calls != len(statuses)+1 || AIRequestPauseReason(resumed) != "" {
		t.Fatal("new execution did not reset the guard")
	}
}
