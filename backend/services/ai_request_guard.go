package services

import (
	"context"
	"fmt"
	"net/http"
	"sync"
)

const AIRequestFailureLimit = 10

// AIRequestGuard is shared by every paid API request in one job execution.
// A tripped guard stays closed until the administrator resumes the job.
type AIRequestGuard struct {
	mu       sync.Mutex
	failures map[string]int
	reason   string
	onPause  func(string)
}

type aiRequestGuardKey struct{}

func WithAIRequestGuard(ctx context.Context, onPause func(string)) context.Context {
	return context.WithValue(ctx, aiRequestGuardKey{}, &AIRequestGuard{
		failures: make(map[string]int), onPause: onPause,
	})
}

func AIRequestPauseReason(ctx context.Context) string {
	guard, _ := ctx.Value(aiRequestGuardKey{}).(*AIRequestGuard)
	if guard == nil {
		return ""
	}
	guard.mu.Lock()
	defer guard.mu.Unlock()
	return guard.reason
}

// GuardAIRequestClient also wraps SDK retries and search requests. Requests
// within a job are serialized here so queued retries cannot pass a tripped guard.
func GuardAIRequestClient(ctx context.Context, client *http.Client) *http.Client {
	guard, _ := ctx.Value(aiRequestGuardKey{}).(*AIRequestGuard)
	if guard == nil {
		return client
	}
	copy := *client
	transport := client.Transport
	if transport == nil {
		transport = http.DefaultTransport
	}
	copy.Transport = &aiGuardTransport{guard: guard, base: transport}
	return &copy
}

type aiGuardTransport struct {
	guard *AIRequestGuard
	base  http.RoundTripper
}

func (transport *aiGuardTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	guard := transport.guard
	guard.mu.Lock()
	defer guard.mu.Unlock()
	if guard.reason != "" {
		return nil, fmt.Errorf("%s", guard.reason)
	}
	if err := request.Context().Err(); err != nil {
		return nil, err
	}
	response, err := transport.base.RoundTrip(request)
	endpoint := request.URL.Host + request.URL.Path
	status := 0
	if response != nil {
		status = response.StatusCode
	}
	if err == nil && status >= 200 && status < 300 {
		guard.failures[endpoint] = 0
		return response, nil
	}
	// Only status and category are recorded. Provider bodies and URLs may
	// contain account data and must not be copied into pause messages.
	guard.failures[endpoint]++
	if guard.failures[endpoint] < AIRequestFailureLimit {
		return response, err
	}
	category := "连接失败或超时"
	if status > 0 {
		category = fmt.Sprintf("HTTP %d", status)
	}
	guard.reason = fmt.Sprintf("API 自动保护已暂停：%s，该接口连续失败 %d 次。请检查余额、密钥、权限或限流，处理后手动继续任务。", category, guard.failures[endpoint])
	if guard.onPause != nil {
		guard.onPause(guard.reason)
	}
	return response, err
}
