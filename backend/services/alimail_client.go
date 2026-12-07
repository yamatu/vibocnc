package services

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"fanuc-backend/models"
)

const defaultAliMailEndpoint = "https://alimail-cn.aliyuncs.com"

type aliMailTokenCacheEntry struct {
	token     string
	expiresAt time.Time
}

var (
	aliMailTokenCacheMu sync.Mutex
	aliMailTokenCache   = map[string]aliMailTokenCacheEntry{}
)

type AliMailClient struct {
	Endpoint     string
	ClientID     string
	ClientSecret string
	HTTPClient   *http.Client
}

type aliMailTokenResponse struct {
	AccessToken string `json:"access_token"`
	TokenType   string `json:"token_type"`
	ExpiresIn   int    `json:"expires_in"`
	Error       string `json:"error"`
	ErrorCode   string `json:"error_code"`
	ErrorDesc   string `json:"error_description"`
	Message     string `json:"message"`
}

type aliMailAddress struct {
	Email string `json:"email"`
	Name  string `json:"name,omitempty"`
}

type aliMailHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

type aliMailMessageBody struct {
	BodyText string `json:"bodyText,omitempty"`
	BodyHTML string `json:"bodyHtml,omitempty"`
}

type aliMailMessageRequest struct {
	Subject                string             `json:"subject"`
	From                   aliMailAddress     `json:"from"`
	ToRecipients           []aliMailAddress   `json:"toRecipients"`
	ReplyTo                []aliMailAddress   `json:"replyTo,omitempty"`
	Body                   aliMailMessageBody `json:"body"`
	InternetMessageID      string             `json:"internetMessageId,omitempty"`
	InternetMessageHeaders []aliMailHeader    `json:"internetMessageHeaders,omitempty"`
}

type aliMailCreateMessageRequest struct {
	Message aliMailMessageRequest `json:"message"`
}

type aliMailMessageResponse struct {
	ID               string `json:"id"`
	Message          string `json:"message"`
	Code             string `json:"code"`
	DetailErrorCode  string `json:"detailErrorCode"`
	DeveloperMessage string `json:"developerMessage"`
	Request          string `json:"requestId"`
}

type aliMailCreateMessageResponse struct {
	Message aliMailMessageResponse `json:"message"`
	Code    string                 `json:"code"`
	Request string                 `json:"requestId"`
}

const aliMailSendRetryLimit = 2

func NewAliMailClient(endpoint, clientID, clientSecret string) (*AliMailClient, error) {
	normalizedEndpoint, err := normalizeAliMailEndpoint(endpoint)
	if err != nil {
		return nil, err
	}
	return &AliMailClient{
		Endpoint:     normalizedEndpoint,
		ClientID:     strings.TrimSpace(clientID),
		ClientSecret: strings.TrimSpace(clientSecret),
		HTTPClient:   newPublicHTTPClient(30 * time.Second),
	}, nil
}

func normalizeAliMailEndpoint(endpoint string) (string, error) {
	endpoint = strings.TrimSpace(endpoint)
	if endpoint == "" {
		endpoint = defaultAliMailEndpoint
	}
	if !strings.Contains(endpoint, "://") {
		endpoint = "https://" + endpoint
	}
	parsed, err := validatePublicHTTPURL(endpoint)
	if err != nil {
		return "", fmt.Errorf("invalid alimail endpoint: %w", err)
	}
	if parsed.Scheme != "https" {
		return "", errors.New("alimail endpoint must use https")
	}
	if parsed.Path != "" && parsed.Path != "/" {
		return "", errors.New("alimail endpoint must not include a path")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", errors.New("alimail endpoint must not include a query or fragment")
	}
	parsed.Path = ""
	return strings.TrimRight(parsed.String(), "/"), nil
}

func (c *AliMailClient) cacheKey() string {
	return c.Endpoint + "|" + c.ClientID
}

func (c *AliMailClient) getAccessToken(ctx context.Context) (string, error) {
	if c.ClientID == "" || c.ClientSecret == "" {
		return "", errors.New("alimail app id and secret are required")
	}

	key := c.cacheKey()
	now := time.Now()
	aliMailTokenCacheMu.Lock()
	if entry, ok := aliMailTokenCache[key]; ok && entry.token != "" && now.Before(entry.expiresAt.Add(-2*time.Minute)) {
		token := entry.token
		aliMailTokenCacheMu.Unlock()
		return token, nil
	}
	aliMailTokenCacheMu.Unlock()

	form := url.Values{}
	form.Set("client_id", c.ClientID)
	form.Set("client_secret", c.ClientSecret)
	form.Set("grant_type", "client_credentials")

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.Endpoint+"/oauth2/v2.0/token", strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	body, status, err := c.do(req)
	if err != nil {
		return "", err
	}

	var tokenResp aliMailTokenResponse
	if err := json.Unmarshal(body, &tokenResp); err != nil {
		return "", fmt.Errorf("failed to parse alimail token response: %w", err)
	}
	if status < 200 || status >= 300 || strings.TrimSpace(tokenResp.AccessToken) == "" {
		return "", fmt.Errorf("alimail token request failed: status=%d error=%s message=%s", status, firstNonEmpty(tokenResp.Error, tokenResp.ErrorCode), firstNonEmpty(tokenResp.ErrorDesc, tokenResp.Message, string(body)))
	}

	expiresIn := tokenResp.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 3600
	}
	expiresAt := time.Now().Add(time.Duration(expiresIn) * time.Second)

	aliMailTokenCacheMu.Lock()
	aliMailTokenCache[key] = aliMailTokenCacheEntry{token: tokenResp.AccessToken, expiresAt: expiresAt}
	aliMailTokenCacheMu.Unlock()

	return tokenResp.AccessToken, nil
}

func (c *AliMailClient) CreateDraft(ctx context.Context, accountEmail string, payload aliMailMessageRequest) (string, error) {
	token, err := c.getAccessToken(ctx)
	if err != nil {
		return "", err
	}

	raw, err := json.Marshal(aliMailCreateMessageRequest{Message: payload})
	if err != nil {
		return "", err
	}
	path := fmt.Sprintf("%s/v2/users/%s/messages", c.Endpoint, url.PathEscape(strings.TrimSpace(accountEmail)))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, path, bytes.NewReader(raw))
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	body, status, err := c.do(req)
	if err != nil {
		return "", err
	}
	var out aliMailCreateMessageResponse
	if len(body) > 0 {
		_ = json.Unmarshal(body, &out)
	}
	if status < 200 || status >= 300 || strings.TrimSpace(out.Message.ID) == "" {
		return "", fmt.Errorf("alimail create draft failed: status=%d code=%s message=%s", status, out.Code, firstNonEmpty(out.Message.Message, string(body)))
	}
	return out.Message.ID, nil
}

func (c *AliMailClient) SendDraft(ctx context.Context, accountEmail, messageID string) error {
	token, err := c.getAccessToken(ctx)
	if err != nil {
		return err
	}

	path := fmt.Sprintf("%s/v2/users/%s/messages/%s/send", c.Endpoint, url.PathEscape(strings.TrimSpace(accountEmail)), url.PathEscape(strings.TrimSpace(messageID)))
	for attempt := 0; attempt <= aliMailSendRetryLimit; attempt++ {
		// The send action has no request parameters. Sending the legacy
		// saveToSentItems body makes AliMail return a generic HTTP 500.
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, path, http.NoBody)
		if err != nil {
			return err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("Accept", "application/json")

		body, status, err := c.do(req)
		if err != nil {
			return err
		}
		if status >= 200 && status < 300 {
			return nil
		}

		var out aliMailMessageResponse
		_ = json.Unmarshal(body, &out)
		if isPermanentAliMailError(out) {
			return fmt.Errorf("alimail send draft failed: status=%d code=%s detail=%s message=%s request_id=%s", status, out.Code, firstNonEmpty(out.DetailErrorCode, out.DeveloperMessage), firstNonEmpty(out.DeveloperMessage, out.Message, string(body)), out.Request)
		}
		if isRetryableAliMailSendStatus(status) && attempt < aliMailSendRetryLimit {
			if err := waitAliMailRetry(ctx, attempt); err != nil {
				return err
			}
			continue
		}
		return fmt.Errorf("alimail send draft failed: status=%d code=%s message=%s request_id=%s", status, out.Code, firstNonEmpty(out.DeveloperMessage, out.Message, string(body)), out.Request)
	}
	return errors.New("alimail send draft failed: retry limit exceeded")
}

func isPermanentAliMailError(out aliMailMessageResponse) bool {
	combined := strings.ToUpper(strings.TrimSpace(out.Code + " " + out.DetailErrorCode + " " + out.DeveloperMessage + " " + out.Message))
	if combined == "" {
		return false
	}
	return strings.Contains(combined, "MA_ERR_INVALID_ACCOUNT") ||
		strings.Contains(combined, "INVALID_ACCOUNT") ||
		strings.Contains(combined, "CAN NOT BE FOUND") ||
		strings.Contains(combined, "DOES NOT EXIST")
}

func (c *AliMailClient) DeleteDraft(ctx context.Context, accountEmail, messageID string) error {
	token, err := c.getAccessToken(ctx)
	if err != nil {
		return err
	}
	path := fmt.Sprintf("%s/v2/users/%s/messages/%s", c.Endpoint, url.PathEscape(strings.TrimSpace(accountEmail)), url.PathEscape(strings.TrimSpace(messageID)))
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")
	body, status, err := c.do(req)
	if err != nil {
		return err
	}
	if status >= 200 && status < 300 || status == http.StatusNotFound {
		return nil
	}
	return fmt.Errorf("alimail delete draft failed: status=%d body=%s", status, strings.TrimSpace(string(body)))
}

func isRetryableAliMailSendStatus(status int) bool {
	return status == http.StatusInternalServerError || status == http.StatusBadGateway || status == http.StatusServiceUnavailable || status == http.StatusGatewayTimeout
}

func waitAliMailRetry(ctx context.Context, attempt int) error {
	delay := time.Duration(attempt+1) * 500 * time.Millisecond
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}

func (c *AliMailClient) ListMessages(ctx context.Context, accountEmail, folderID, cursor string, size int) (map[string]interface{}, error) {
	token, err := c.getAccessToken(ctx)
	if err != nil {
		return nil, err
	}
	if size <= 0 || size > 100 {
		size = 30
	}

	u, err := url.Parse(fmt.Sprintf("%s/v2/users/%s/mailFolders/%s/messages", c.Endpoint, url.PathEscape(strings.TrimSpace(accountEmail)), url.PathEscape(strings.TrimSpace(folderID))))
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Set("cursor", cursor)
	q.Set("size", strconv.Itoa(size))
	q.Set("orderby", "DES")
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	body, status, err := c.do(req)
	if err != nil {
		return nil, err
	}
	var out map[string]interface{}
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("failed to parse alimail list messages response: %w", err)
	}
	if status < 200 || status >= 300 {
		return nil, fmt.Errorf("alimail list messages failed: status=%d message=%s", status, firstNonEmpty(mapString(out, "message"), mapString(out, "error_description"), string(body)))
	}
	return out, nil
}

func (c *AliMailClient) GetMessage(ctx context.Context, accountEmail, messageID string) (map[string]interface{}, error) {
	token, err := c.getAccessToken(ctx)
	if err != nil {
		return nil, err
	}

	path := fmt.Sprintf("%s/v2/users/%s/messages/%s", c.Endpoint, url.PathEscape(strings.TrimSpace(accountEmail)), url.PathEscape(strings.TrimSpace(messageID)))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	body, status, err := c.do(req)
	if err != nil {
		return nil, err
	}
	var out map[string]interface{}
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("failed to parse alimail get message response: %w", err)
	}
	if status < 200 || status >= 300 {
		return nil, fmt.Errorf("alimail get message failed: status=%d message=%s", status, firstNonEmpty(mapString(out, "message"), mapString(out, "error_description"), string(body)))
	}
	return out, nil
}

func (c *AliMailClient) ListAttachments(ctx context.Context, accountEmail, messageID string) (map[string]interface{}, error) {
	token, err := c.getAccessToken(ctx)
	if err != nil {
		return nil, err
	}

	path := fmt.Sprintf("%s/v2/users/%s/messages/%s/attachments", c.Endpoint, url.PathEscape(strings.TrimSpace(accountEmail)), url.PathEscape(strings.TrimSpace(messageID)))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/json")

	body, status, err := c.do(req)
	if err != nil {
		return nil, err
	}
	var out map[string]interface{}
	if err := json.Unmarshal(body, &out); err != nil {
		return nil, fmt.Errorf("failed to parse alimail attachments response: %w", err)
	}
	if status < 200 || status >= 300 {
		return nil, fmt.Errorf("alimail list attachments failed: status=%d message=%s", status, firstNonEmpty(mapString(out, "message"), mapString(out, "error_description"), string(body)))
	}
	return out, nil
}

func (c *AliMailClient) DownloadAttachment(ctx context.Context, accountEmail, messageID, attachmentID string) ([]byte, string, string, error) {
	token, err := c.getAccessToken(ctx)
	if err != nil {
		return nil, "", "", err
	}

	path := fmt.Sprintf("%s/v2/users/%s/messages/%s/attachments/%s/$value", c.Endpoint, url.PathEscape(strings.TrimSpace(accountEmail)), url.PathEscape(strings.TrimSpace(messageID)), url.PathEscape(strings.TrimSpace(attachmentID)))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, path, nil)
	if err != nil {
		return nil, "", "", err
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := c.execute(req)
	if err != nil {
		return nil, "", "", err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, "", "", err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, "", "", fmt.Errorf("alimail download attachment failed: status=%d message=%s", resp.StatusCode, string(body))
	}

	contentType := resp.Header.Get("Content-Type")
	filename := "attachment"
	if _, params, err := mime.ParseMediaType(resp.Header.Get("Content-Disposition")); err == nil {
		if name := strings.TrimSpace(params["filename"]); name != "" {
			filename = filepath.Base(name)
		}
	}
	return body, contentType, filename, nil
}

func (c *AliMailClient) do(req *http.Request) ([]byte, int, error) {
	resp, err := c.execute(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, resp.StatusCode, err
	}
	return body, resp.StatusCode, nil
}

func (c *AliMailClient) execute(req *http.Request) (*http.Response, error) {
	if req == nil || req.URL == nil {
		return nil, errors.New("alimail request URL is required")
	}
	if _, err := validatePublicHTTPURL(req.URL.String()); err != nil {
		return nil, fmt.Errorf("blocked alimail request: %w", err)
	}
	httpClient := c.HTTPClient
	if httpClient == nil {
		httpClient = newPublicHTTPClient(30 * time.Second)
	}
	// #nosec G704 -- the URL is validated above and the transport revalidates
	// resolved IPs during dialing and every redirect via newPublicHTTPClient.
	return httpClient.Do(req)
}

func sendAliMailEmail(s *models.EmailSetting, opts EmailSendOptions) error {
	secret, err := GetDecryptedAliMailClientSecret(s)
	if err != nil {
		return err
	}

	fromEmail := strings.TrimSpace(s.FromEmail)
	if fromEmail == "" {
		return errors.New("from_email is required")
	}
	accountEmail := strings.TrimSpace(s.AliMailAccountEmail)
	if accountEmail == "" {
		accountEmail = fromEmail
	}
	if accountEmail == "" {
		return errors.New("alimail account email is required")
	}

	text := strings.TrimSpace(opts.Text)
	html := strings.TrimSpace(opts.HTML)
	if text == "" && html == "" {
		text = "(no content)"
	}

	headers := make([]aliMailHeader, 0, len(opts.Headers)+1)
	for name, value := range opts.Headers {
		name = strings.TrimSpace(name)
		value = strings.TrimSpace(value)
		if name == "" || value == "" {
			continue
		}
		headers = append(headers, aliMailHeader{Name: name, Value: value})
	}

	payload := aliMailMessageRequest{
		Subject: opts.Subject,
		From: aliMailAddress{
			Email: fromEmail,
			Name:  strings.TrimSpace(s.FromName),
		},
		ToRecipients: []aliMailAddress{{Email: strings.TrimSpace(opts.To)}},
		Body: aliMailMessageBody{
			BodyText: text,
			BodyHTML: html,
		},
		InternetMessageID:      buildAliMailMessageID(fromEmail),
		InternetMessageHeaders: headers,
	}
	if replyTo := strings.TrimSpace(s.ReplyTo); replyTo != "" {
		payload.ReplyTo = []aliMailAddress{{Email: replyTo}}
	}

	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()

	client, err := NewAliMailClient(s.AliMailEndpoint, s.AliMailClientID, secret)
	if err != nil {
		return err
	}
	draftID, err := client.CreateDraft(ctx, accountEmail, payload)
	if err != nil {
		return err
	}
	if err := client.SendDraft(ctx, accountEmail, draftID); err != nil {
		_ = client.DeleteDraft(ctx, accountEmail, draftID)
		return fmt.Errorf("alimail send to %s (draft %s): %w", strings.TrimSpace(opts.To), draftID, err)
	}
	return nil
}

func buildAliMailMessageID(fromEmail string) string {
	domain := "vibocnc.local"
	if i := strings.LastIndex(fromEmail, "@"); i >= 0 && i+1 < len(fromEmail) {
		domain = fromEmail[i+1:]
	}
	random := make([]byte, 8)
	if _, err := rand.Read(random); err != nil {
		return fmt.Sprintf("<%d@%s>", time.Now().UnixNano(), domain)
	}
	return fmt.Sprintf("<%d.%s@%s>", time.Now().UnixNano(), hex.EncodeToString(random), domain)
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value != "" {
			return value
		}
	}
	return ""
}

func mapString(m map[string]interface{}, key string) string {
	if m == nil {
		return ""
	}
	if value, ok := m[key]; ok {
		return fmt.Sprint(value)
	}
	return ""
}
