package ai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A fake OpenAI-compatible server checks the request shape the in-house LLM
// needs (model, reasoning_effort none, image as data URL) and that calls are
// serialized.
func TestLocalRequestShapeAndQueue(t *testing.T) {
	var inFlight, maxInFlight int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n := atomic.AddInt32(&inFlight, 1)
		defer atomic.AddInt32(&inFlight, -1)
		for {
			m := atomic.LoadInt32(&maxInFlight)
			if n <= m || atomic.CompareAndSwapInt32(&maxInFlight, m, n) {
				break
			}
		}
		if r.URL.Path != "/llm/v1/chat/completions" || r.Header.Get("Authorization") != "Bearer k" {
			http.Error(w, "bad path/auth", 400)
			return
		}
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		if body["model"] != "qwen3.5:27b" || body["reasoning_effort"] != "none" {
			http.Error(w, "bad model/effort", 400)
			return
		}
		raw, _ := json.Marshal(body["messages"])
		if !strings.Contains(string(raw), "data:image/jpeg;base64,") || strings.Contains(string(raw), "직전") {
			http.Error(w, "bad messages", 400)
			return
		}
		time.Sleep(30 * time.Millisecond)
		json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{"message": map[string]any{
			"content": `{"odometer_km": 30357, "raw_text": "30357 km", "display_read": "ODO", "rotated": false, "other_numbers": [], "confidence": "high", "retake_reason": ""}`,
		}}}})
	}))
	defer srv.Close()

	l := NewLocal(srv.URL+"/llm/v1/", "k", "qwen3.5:27b")
	done := make(chan error, 3)
	for i := 0; i < 3; i++ {
		go func() {
			r, err := l.Extract(context.Background(), []byte{0xFF, 0xD8, 0xFF}, "image/jpeg", Hint{})
			if err == nil && (r.OdoAi.Value == nil || *r.OdoAi.Value != 30357) {
				err = context.Canceled
			}
			done <- err
		}()
	}
	for i := 0; i < 3; i++ {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
	if maxInFlight != 1 {
		t.Fatalf("calls were not serialized: max in flight %d", maxInFlight)
	}
}

func TestLocalTimeout(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(2 * time.Second)
	}))
	defer srv.Close()
	t.Setenv("AI_TIMEOUT_SEC", "1")
	_, err := NewLocal(srv.URL, "", "m").Extract(context.Background(), []byte{1}, "image/jpeg", Hint{})
	if err == nil || !strings.Contains(err.Error(), ErrTimeout.Error()) {
		t.Fatalf("want timeout, got %v", err)
	}
}
