// Package ai reads the odometer from a dashboard photo (POST
// /api/odometer/extract). Providers: anthropic (official Go SDK), local
// (in-house OpenAI-compatible LLM, one request at a time) and mock.
//
// The model only ever gets the photo and the prompt — never the previous
// odometer (contract §4).
package ai

import (
	"context"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

//go:embed prompt.txt
var promptFile string

var (
	// ErrTimeout maps to 504 AI_TIMEOUT.
	ErrTimeout = errors.New("ai timeout")
	// ErrFailed maps to 502 AI_FAILED.
	ErrFailed = errors.New("ai failed")
)

// Result is one extraction.
type Result struct {
	OdoAi        domain.OdoAi
	RetakeReason string
	// Usage is filled by the providers even when Extract returns an error
	// (as far as it is known), so a failed call can still be recorded.
	Usage Usage
}

// Usage is what one model call used: who answered and how many tokens.
// Tokens are 0 when the provider does not report them (mock, or an
// OpenAI-compatible server without "usage").
type Usage struct {
	Provider     string
	Model        string
	InputTokens  int
	OutputTokens int
}

// PromptVersion is the first 8 hex digits of the sha256 of the odometer
// prompt as sent (Prompt()), so records show which prompt read a photo.
func PromptVersion() string { return shortHash(Prompt()) }

func shortHash(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])[:8]
}

// Hint is used by the mock provider only, so the offline demo produces
// plausible numbers. Real providers must ignore it.
type Hint struct {
	Side       string // start | end
	ExpectedKm *int   // vehicle lastOdo (start) or the open trip's startOdo (end)
}

// Extractor reads one photo.
type Extractor interface {
	Name() string
	Extract(ctx context.Context, img []byte, mediaType string, hint Hint) (Result, error)
}

// Prompt is tools/odo-eval/prompt.txt adapted for an API call: the eval
// harness's "open the file with the Read tool" first sentence and the
// trailing "이미지 파일:" line are replaced, since the image is attached.
func Prompt() string { return adaptPrompt(promptFile) }

// adaptPrompt is Prompt's adaptation for prompt.txt.
func adaptPrompt(file string) string {
	lines := strings.Split(strings.TrimRight(file, "\n "), "\n")
	if len(lines) > 0 && strings.HasPrefix(lines[0], "Read 도구로") {
		lines[0] = "첨부한 차량 계기판 사진 한 장에서 누적 주행거리(ODO, 총 주행거리)를 읽어라."
	}
	if n := len(lines); n > 0 && strings.HasPrefix(strings.TrimSpace(lines[n-1]), "이미지 파일") {
		lines = lines[:n-1]
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

// Timeout for one model call (contract: 60s → 504).
func Timeout() time.Duration {
	if s := os.Getenv("AI_TIMEOUT_SEC"); s != "" {
		if n, err := strconv.Atoi(s); err == nil && n > 0 {
			return time.Duration(n) * time.Second
		}
	}
	return 60 * time.Second
}

func env(keys ...string) string {
	for _, k := range keys {
		if v := strings.TrimSpace(os.Getenv(k)); v != "" {
			return v
		}
	}
	return ""
}

// FromEnv picks the provider from AI_PROVIDER (anthropic | local | mock).
// Empty AI_PROVIDER → anthropic when a key is set, else mock. anthropic
// without a key falls back to mock (logged) so the app still runs.
func FromEnv() Extractor {
	p := strings.ToLower(env("AI_PROVIDER"))
	anthropicKey := env("ANTHROPIC_API_KEY", "API_KEY")
	switch p {
	case "local", "llm", "qwen", "openai":
		return NewLocal(
			env("LLM_BASE_URL", "AI_BASE_URL"),
			env("LLM_KEY", "AI_API_KEY"),
			firstNonEmpty(env("LLM_MODEL", "AI_MODEL"), "qwen3.5:27b"),
		)
	case "mock":
		return Mock{}
	case "anthropic", "claude", "":
		if anthropicKey == "" {
			if p != "" {
				log.Printf("ai: AI_PROVIDER=%s but no ANTHROPIC_API_KEY/API_KEY; using mock", p)
			}
			return Mock{}
		}
		return NewAnthropic(anthropicKey, firstNonEmpty(env("ANTHROPIC_MODEL"), "claude-sonnet-5-5"))
	default:
		log.Printf("ai: unknown AI_PROVIDER=%q; using mock", p)
		return Mock{}
	}
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// modelAnswer is the prompt's JSON.
type modelAnswer struct {
	OdometerKm   any    `json:"odometer_km"`
	RawText      string `json:"raw_text"`
	DisplayRead  string `json:"display_read"`
	Rotated      any    `json:"rotated"`
	OtherNumbers any    `json:"other_numbers"`
	Confidence   string `json:"confidence"`
	RetakeReason string `json:"retake_reason"`
	OdoBox       any    `json:"odo_box"`
}

const maxOdometerKm = 9_999_999

var singleOdoToken = regexp.MustCompile(`(?i)^\s*(\d{1,3}(?:,\d{3})+|\d+)\s*(?:km)?\s*$`)

func parseOdometerValue(raw any) *int {
	switch v := raw.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 || v > maxOdometerKm || v != math.Trunc(v) {
			return nil
		}
		n := int(v)
		return &n
	case string:
		m := singleOdoToken.FindStringSubmatch(v)
		if m == nil {
			return nil
		}
		digits := strings.ReplaceAll(m[1], ",", "")
		n, err := strconv.Atoi(digits)
		if err != nil || n <= 0 || n > maxOdometerKm {
			return nil
		}
		return &n
	}
	return nil
}

// ParseAnswer maps the model's text (JSON, possibly wrapped in prose or a
// code fence) to Result. rotated/other_numbers are only logged.
func ParseAnswer(provider, text string) (Result, error) {
	body := text
	if start := strings.Index(body, "```"); start >= 0 {
		rest := body[start+3:]
		if nl := strings.IndexByte(rest, '\n'); nl >= 0 {
			rest = rest[nl+1:]
		}
		if end := strings.Index(rest, "```"); end >= 0 && strings.Contains(rest[:end], "{") {
			body = rest[:end]
		}
	}
	i, j := strings.Index(body, "{"), strings.LastIndex(body, "}")
	if i < 0 || j <= i {
		return Result{}, fmt.Errorf("%w: no JSON in answer: %.200q", ErrFailed, text)
	}
	var a modelAnswer
	if err := json.Unmarshal([]byte(body[i:j+1]), &a); err != nil {
		return Result{}, fmt.Errorf("%w: bad JSON: %v: %.200q", ErrFailed, err, text)
	}
	log.Printf("ai[%s]: odometer=%v read=%s conf=%s rotated=%v other=%v box=%v", provider, a.OdometerKm, a.DisplayRead, a.Confidence, a.Rotated, a.OtherNumbers, a.OdoBox)

	value := parseOdometerValue(a.OdometerKm)

	read := strings.ToUpper(strings.TrimSpace(a.DisplayRead))
	switch {
	case read == "ODO", read == "RANGE", read == "OTHER", read == "NONE":
	case strings.HasPrefix(read, "TRIP"):
		read = "TRIP"
	case read == "":
		if value == nil {
			read = "NONE"
		} else {
			read = "ODO"
		}
	default:
		read = "OTHER"
	}
	conf := strings.ToLower(strings.TrimSpace(a.Confidence))
	if conf != "high" && conf != "medium" && conf != "low" {
		conf = "low"
	}
	// The prompt lets odometer_km be non-null only for the cumulative
	// odometer. Some clusters show it without an "ODO" label, and the model
	// then answers OTHER with a confident value: that is still the odometer.
	// TRIP and RANGE stay as they are, and a doubtful OTHER is still flagged.
	if read == "OTHER" && value != nil && conf == "high" {
		read = "ODO"
	}
	return Result{
		OdoAi:        domain.OdoAi{Value: value, Confidence: conf, DisplayRead: read, RawText: a.RawText, Box: ParseBox(a.OdoBox, value != nil)},
		RetakeReason: a.RetakeReason,
	}, nil
}

// ParseBox validates the model's odo_box: four numbers with
// 0 ≤ x0 < x1 ≤ 1 and 0 ≤ y0 < y1 ≤ 1, or the same on a 0–1000 scale (tiny
// overshoot from rounding is clamped). Anything else, or no value read, gives nil: the box is a hint
// for the screen only and never affects the reading.
func ParseBox(v any, hasValue bool) *[4]float64 {
	arr, ok := v.([]any)
	if !hasValue || !ok || len(arr) != 4 {
		return nil
	}
	var raw [4]float64
	for i, x := range arr {
		var f float64
		switch n := x.(type) {
		case float64:
			f = n
		case string:
			p, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
			if err != nil {
				return nil
			}
			f = p
		default:
			return nil
		}
		if f != f { // NaN
			return nil
		}
		raw[i] = f
	}
	// Qwen-family models give boxes on a 0–1000 scale; others give 0–1.
	scale := 1.0
	if max(raw[0], raw[1], raw[2], raw[3]) > 1.02 {
		scale = 1000
	}
	var b [4]float64
	for i, f := range raw {
		f /= scale
		if f < -0.02 || f > 1.02 { // clearly out of range (e.g. pixels)
			return nil
		}
		b[i] = min(1, max(0, f))
	}
	if b[0] >= b[2] || b[1] >= b[3] {
		return nil
	}
	return &b
}

// classify turns context errors into ErrTimeout and the rest into ErrFailed.
func classify(ctx context.Context, err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return fmt.Errorf("%w: %v", ErrTimeout, err)
	}
	if errors.Is(err, ErrFailed) || errors.Is(err, ErrTimeout) {
		return err
	}
	return fmt.Errorf("%w: %v", ErrFailed, err)
}
