package ai

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/anthropics/anthropic-sdk-go"
	"github.com/anthropics/anthropic-sdk-go/option"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

// ---------- mock ----------

// Mock returns a deterministic fake reading so the app works offline: start
// side reads the expected value, end side expected + 20..69 km (from the
// photo hash). Without a hint it derives a 5-digit value from the hash.
type Mock struct{}

func (Mock) Name() string { return "mock" }

func (Mock) Extract(_ context.Context, img []byte, _ string, hint Hint) (Result, error) {
	sum := sha256.Sum256(img)
	n := int(binary.BigEndian.Uint32(sum[:4]))
	var v int
	switch {
	case hint.ExpectedKm != nil && hint.Side == "end":
		v = *hint.ExpectedKm + 20 + n%50
	case hint.ExpectedKm != nil:
		v = *hint.ExpectedKm
	default:
		v = 10000 + n%90000
	}
	return Result{
		OdoAi: domain.OdoAi{Value: &v, Confidence: "high", DisplayRead: "ODO", RawText: fmt.Sprintf("ODO %d km (mock)", v),
			Box: &[4]float64{0.58, 0.72, 0.9, 0.82}},
		Usage: mockUsage,
	}, nil
}

// mockUsage: the mock spends no tokens.
var mockUsage = Usage{Provider: "mock", Model: "mock"}

// ---------- anthropic ----------

type Anthropic struct {
	client anthropic.Client
	model  string
}

func NewAnthropic(key, model string) *Anthropic {
	return &Anthropic{
		client: anthropic.NewClient(option.WithAPIKey(key), option.WithMaxRetries(1)),
		model:  model,
	}
}

func (a *Anthropic) Name() string { return "anthropic" }

func (a *Anthropic) Extract(ctx context.Context, img []byte, mediaType string, _ Hint) (Result, error) {
	ctx, cancel := context.WithTimeout(ctx, Timeout())
	defer cancel()
	msg, err := a.client.Messages.New(ctx, anthropic.MessageNewParams{
		Model:     anthropic.Model(a.model),
		MaxTokens: 1024,
		Messages: []anthropic.MessageParam{
			anthropic.NewUserMessage(
				anthropic.NewImageBlockBase64(mediaType, base64.StdEncoding.EncodeToString(img)),
				anthropic.NewTextBlock(Prompt()),
			),
		},
	})
	if err != nil {
		return Result{Usage: a.usage(nil)}, classify(ctx, err)
	}
	var text strings.Builder
	for _, b := range msg.Content {
		if b.Type == "text" {
			text.WriteString(b.Text)
		}
	}
	res, err := ParseAnswer("anthropic", text.String())
	res.Usage = a.usage(msg)
	return res, err
}

// usage reads the model and token counts from the response (nil = the call
// failed before an answer came back: configured model, 0 tokens). Input
// counts cached tokens too, so it is the whole prompt either way.
func (a *Anthropic) usage(msg *anthropic.Message) Usage {
	u := Usage{Provider: "anthropic", Model: a.model}
	if msg == nil {
		return u
	}
	if msg.Model != "" {
		u.Model = string(msg.Model)
	}
	u.InputTokens = int(msg.Usage.InputTokens + msg.Usage.CacheCreationInputTokens + msg.Usage.CacheReadInputTokens)
	u.OutputTokens = int(msg.Usage.OutputTokens)
	return u
}

// ---------- local (OpenAI-compatible in-house LLM) ----------

// Local calls the in-house LLM. The GPU serves one request at a time, so all
// calls go through a single-slot queue (local-llm.md).
type Local struct {
	baseURL, key, model string
	http                *http.Client
	slot                chan struct{}
}

func NewLocal(baseURL, key, model string) *Local {
	return &Local{
		baseURL: strings.TrimRight(baseURL, "/"),
		key:     key,
		model:   model,
		http:    &http.Client{},
		slot:    make(chan struct{}, 1),
	}
}

func (l *Local) Name() string { return "local" }

var answerSchema = map[string]any{
	"type": "object",
	"properties": map[string]any{
		"odometer_km":   map[string]any{"type": []string{"integer", "null"}},
		"raw_text":      map[string]any{"type": "string"},
		"display_read":  map[string]any{"type": "string", "enum": []string{"ODO", "TRIP", "RANGE", "OTHER", "NONE"}},
		"rotated":       map[string]any{"type": "boolean"},
		"other_numbers": map[string]any{"type": "array", "items": map[string]any{"type": "string"}},
		"confidence":    map[string]any{"type": "string", "enum": []string{"high", "medium", "low"}},
		"retake_reason": map[string]any{"type": "string"},
		// Required but nullable: a model that cannot box answers null and still gives the value.
		"odo_box": map[string]any{"type": []string{"array", "null"}, "items": map[string]any{"type": "number"}, "minItems": 4, "maxItems": 4},
	},
	"required": []string{"odometer_km", "raw_text", "display_read", "rotated", "other_numbers", "confidence", "retake_reason", "odo_box"},
}

func (l *Local) Extract(ctx context.Context, img []byte, mediaType string, _ Hint) (Result, error) {
	// The queue wait counts toward the 60s budget: a request stuck behind
	// others gives up with AI_TIMEOUT instead of hanging.
	ctx, cancel := context.WithTimeout(ctx, Timeout())
	defer cancel()
	u := l.usage()
	select {
	case l.slot <- struct{}{}:
	case <-ctx.Done():
		return Result{Usage: u}, classify(ctx, ctx.Err())
	}
	defer func() { <-l.slot }()

	body := map[string]any{
		"model":            l.model,
		"reasoning_effort": "none",
		"temperature":      0,
		"max_tokens":       1024,
		"response_format":  map[string]any{"type": "json_schema", "json_schema": map[string]any{"name": "odometer", "schema": answerSchema}},
		"messages": []any{map[string]any{
			"role": "user",
			"content": []any{
				map[string]any{"type": "text", "text": Prompt()},
				map[string]any{"type": "image_url", "image_url": map[string]any{
					"url": "data:" + mediaType + ";base64," + base64.StdEncoding.EncodeToString(img),
				}},
			},
		}},
	}
	buf, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, l.baseURL+"/chat/completions", bytes.NewReader(buf))
	if err != nil {
		return Result{Usage: u}, classify(ctx, err)
	}
	req.Header.Set("Content-Type", "application/json")
	if l.key != "" {
		req.Header.Set("Authorization", "Bearer "+l.key)
	}
	resp, err := l.http.Do(req)
	if err != nil {
		return Result{Usage: u}, classify(ctx, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Result{Usage: u}, classify(ctx, err)
	}
	if resp.StatusCode/100 != 2 {
		return Result{Usage: u}, fmt.Errorf("%w: local LLM HTTP %d: %.300s", ErrFailed, resp.StatusCode, raw)
	}
	content, u, err := l.parseChat(raw)
	if err != nil {
		return Result{Usage: u}, err
	}
	res, err := ParseAnswer("local", content)
	res.Usage = u
	return res, err
}

// usage before an answer: configured model, 0 tokens.
func (l *Local) usage() Usage { return Usage{Provider: "local", Model: l.model} }

// parseChat reads an OpenAI-compatible chat completion: the first choice's
// text, plus "model" and "usage" when the server sends them (0 otherwise).
// Only the choices decide success: model/usage are read best-effort, so an
// odd usage shape can never fail a reading.
func (l *Local) parseChat(raw []byte) (string, Usage, error) {
	u := l.usage()
	var meta struct {
		Model string `json:"model"`
		Usage struct {
			PromptTokens     float64 `json:"prompt_tokens"`
			CompletionTokens float64 `json:"completion_tokens"`
		} `json:"usage"`
	}
	if json.Unmarshal(raw, &meta) == nil {
		if meta.Model != "" {
			u.Model = meta.Model
		}
		u.InputTokens, u.OutputTokens = int(meta.Usage.PromptTokens), int(meta.Usage.CompletionTokens)
	}
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.Unmarshal(raw, &out); err != nil || len(out.Choices) == 0 {
		return "", u, fmt.Errorf("%w: local LLM bad response: %.300s", ErrFailed, raw)
	}
	return out.Choices[0].Message.Content, u, nil
}

// ---------- fuel receipt (receipt.go) ----------

func (Mock) ExtractReceipt(_ context.Context, _ []byte, _ string) (Receipt, error) {
	return mockReceipt(), nil
}

func (a *Anthropic) ExtractReceipt(ctx context.Context, img []byte, mediaType string) (Receipt, error) {
	ctx, cancel := context.WithTimeout(ctx, Timeout())
	defer cancel()
	msg, err := a.client.Messages.New(ctx, anthropic.MessageNewParams{
		Model:     anthropic.Model(a.model),
		MaxTokens: 2048,
		Messages: []anthropic.MessageParam{
			anthropic.NewUserMessage(
				anthropic.NewImageBlockBase64(mediaType, base64.StdEncoding.EncodeToString(img)),
				anthropic.NewTextBlock(ReceiptPrompt()),
			),
		},
		OutputConfig: anthropic.OutputConfigParam{
			Format: anthropic.JSONOutputFormatParam{Schema: receiptSchema(true)},
		},
	})
	if err != nil {
		return Receipt{}, classify(ctx, err)
	}
	var text strings.Builder
	for _, b := range msg.Content {
		if b.Type == "text" {
			text.WriteString(b.Text)
		}
	}
	return ParseReceipt("anthropic", text.String())
}

func (l *Local) ExtractReceipt(ctx context.Context, img []byte, mediaType string) (Receipt, error) {
	// Same single-slot queue and 60s budget (queue wait included) as Extract.
	ctx, cancel := context.WithTimeout(ctx, Timeout())
	defer cancel()
	select {
	case l.slot <- struct{}{}:
	case <-ctx.Done():
		return Receipt{}, classify(ctx, ctx.Err())
	}
	defer func() { <-l.slot }()

	body := map[string]any{
		"model":            l.model,
		"reasoning_effort": "none",
		"temperature":      0,
		"max_tokens":       2048,
		"response_format":  map[string]any{"type": "json_schema", "json_schema": map[string]any{"name": "fuel_receipt", "strict": true, "schema": receiptSchema(false)}},
		"messages": []any{map[string]any{
			"role": "user",
			"content": []any{
				map[string]any{"type": "text", "text": ReceiptPrompt()},
				map[string]any{"type": "image_url", "image_url": map[string]any{
					"url": "data:" + mediaType + ";base64," + base64.StdEncoding.EncodeToString(img),
				}},
			},
		}},
	}
	buf, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, l.baseURL+"/chat/completions", bytes.NewReader(buf))
	if err != nil {
		return Receipt{}, classify(ctx, err)
	}
	req.Header.Set("Content-Type", "application/json")
	if l.key != "" {
		req.Header.Set("Authorization", "Bearer "+l.key)
	}
	resp, err := l.http.Do(req)
	if err != nil {
		return Receipt{}, classify(ctx, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return Receipt{}, classify(ctx, err)
	}
	if resp.StatusCode/100 != 2 {
		return Receipt{}, fmt.Errorf("%w: local LLM HTTP %d: %.300s", ErrFailed, resp.StatusCode, raw)
	}
	content, _, err := l.parseChat(raw)
	if err != nil {
		return Receipt{}, err
	}
	return ParseReceipt("local", content)
}
