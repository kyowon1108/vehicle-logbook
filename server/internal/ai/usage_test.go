package ai

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"regexp"
	"testing"

	"github.com/anthropics/anthropic-sdk-go"
	"github.com/anthropics/anthropic-sdk-go/option"
)

const answerJSON = `{"odometer_km": 30357, "raw_text": "30357 km", "display_read": "ODO", "rotated": false, "other_numbers": [], "confidence": "high", "retake_reason": "", "odo_box": null}`

func TestPromptVersion(t *testing.T) {
	sum := sha256.Sum256([]byte(Prompt()))
	if v := PromptVersion(); v != hex.EncodeToString(sum[:])[:8] || !regexp.MustCompile(`^[0-9a-f]{8}$`).MatchString(v) {
		t.Fatalf("PromptVersion = %q", v)
	}
}

func TestMockUsage(t *testing.T) {
	r, err := Mock{}.Extract(context.Background(), []byte{1}, "image/png", Hint{})
	if err != nil || r.Usage != (Usage{Provider: "mock", Model: "mock"}) {
		t.Fatalf("mock usage %+v %v", r.Usage, err)
	}
}

// The OpenAI-compatible answer's model and usage are read when present.
func TestLocalUsage(t *testing.T) {
	withUsage := true
	var oddUsage any
	status := 200
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if status != 200 {
			http.Error(w, "down", status)
			return
		}
		body := map[string]any{"model": "served-model", "choices": []any{map[string]any{"message": map[string]any{"content": answerJSON}}}}
		if withUsage {
			body["usage"] = map[string]any{"prompt_tokens": 1234, "completion_tokens": 56, "total_tokens": 1290}
		}
		if oddUsage != nil {
			body["usage"] = oddUsage
		}
		json.NewEncoder(w).Encode(body)
	}))
	defer srv.Close()
	l := NewLocal(srv.URL, "", "qwen-test")

	r, err := l.Extract(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg", Hint{})
	if err != nil || r.Usage != (Usage{Provider: "local", Model: "served-model", InputTokens: 1234, OutputTokens: 56}) {
		t.Fatalf("with usage: %+v %v", r.Usage, err)
	}
	withUsage = false
	r, err = l.Extract(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg", Hint{})
	if err != nil || r.Usage.InputTokens != 0 || r.Usage.OutputTokens != 0 || r.Usage.Model != "served-model" {
		t.Fatalf("without usage: %+v %v", r.Usage, err)
	}
	// An odd usage shape must not fail the reading (tokens just stay 0).
	for _, odd := range []any{"n/a", map[string]any{"prompt_tokens": "12"}, map[string]any{"prompt_tokens": 12.0, "completion_tokens": 3.0}} {
		oddUsage = odd
		r, err = l.Extract(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg", Hint{})
		if err != nil || r.OdoAi.Value == nil || *r.OdoAi.Value != 30357 {
			t.Fatalf("odd usage %v failed the reading: %+v %v", odd, r, err)
		}
	}
	if r.Usage.InputTokens != 12 || r.Usage.OutputTokens != 3 {
		t.Fatalf("float usage: %+v", r.Usage)
	}
	oddUsage = nil
	status = 500
	r, err = l.Extract(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg", Hint{})
	if err == nil || r.Usage != (Usage{Provider: "local", Model: "qwen-test"}) {
		t.Fatalf("failed call: %+v %v", r.Usage, err)
	}
	if _, err := l.ExtractReceipt(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg"); err == nil {
		t.Fatal("want receipt error on HTTP 500")
	}
}

// Usage comes from the SDK's Message.Usage (input incl. cache, output) and
// Message.Model; a fake Messages endpoint stands in for the API.
func TestAnthropicUsage(t *testing.T) {
	fail := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			http.Error(w, "path "+r.URL.Path, 404)
			return
		}
		if fail {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(400)
			w.Write([]byte(`{"type":"error","error":{"type":"invalid_request_error","message":"bad"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(map[string]any{
			"id": "msg_test", "type": "message", "role": "assistant", "model": "claude-served",
			"content":     []any{map[string]any{"type": "text", "text": answerJSON}},
			"stop_reason": "end_turn",
			"usage":       map[string]any{"input_tokens": 1500, "output_tokens": 80, "cache_read_input_tokens": 20, "cache_creation_input_tokens": 5},
		})
	}))
	defer srv.Close()
	a := &Anthropic{
		client: anthropic.NewClient(option.WithAPIKey("test"), option.WithBaseURL(srv.URL), option.WithMaxRetries(0)),
		model:  "configured-model",
	}
	r, err := a.Extract(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg", Hint{})
	if err != nil || r.OdoAi.Value == nil || *r.OdoAi.Value != 30357 {
		t.Fatalf("extract: %+v %v", r, err)
	}
	if r.Usage != (Usage{Provider: "anthropic", Model: "claude-served", InputTokens: 1525, OutputTokens: 80}) {
		t.Fatalf("usage %+v", r.Usage)
	}
	fail = true
	r, err = a.Extract(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg", Hint{})
	if err == nil || r.Usage != (Usage{Provider: "anthropic", Model: "configured-model"}) {
		t.Fatalf("failed call: %+v %v", r.Usage, err)
	}
}
