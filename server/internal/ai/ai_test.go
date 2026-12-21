package ai

import (
	"context"
	"strings"
	"testing"
)

func TestParseAnswer(t *testing.T) {
	cases := []struct {
		in    string
		value int // -1 = null
		read  string
		conf  string
	}{
		{`{"odometer_km": 25058, "raw_text": "ODO 25058 km", "display_read": "ODO", "rotated": false, "other_numbers": ["256.4"], "confidence": "high", "retake_reason": ""}`, 25058, "ODO", "high"},
		{"```json\n{\"odometer_km\": null, \"raw_text\": \"A 215.0\", \"display_read\": \"TRIP_A\", \"confidence\": \"medium\", \"retake_reason\": \"\"}\n```", -1, "TRIP", "medium"},
		{`답: {"odometer_km": "12,345", "raw_text": "", "display_read": "", "confidence": "HIGH"}`, 12345, "ODO", "high"},
		{`{"odometer_km": null, "display_read": "", "confidence": "??"}`, -1, "NONE", "low"},
	}
	for _, c := range cases {
		r, err := ParseAnswer("test", c.in)
		if err != nil {
			t.Fatalf("%q: %v", c.in, err)
		}
		got := -1
		if r.OdoAi.Value != nil {
			got = *r.OdoAi.Value
		}
		if got != c.value || r.OdoAi.DisplayRead != c.read || r.OdoAi.Confidence != c.conf {
			t.Errorf("%q → %d %s %s", c.in, got, r.OdoAi.DisplayRead, r.OdoAi.Confidence)
		}
	}
	if _, err := ParseAnswer("test", "모르겠습니다"); err == nil {
		t.Error("want error for non-JSON")
	}
}

func TestPromptAdapted(t *testing.T) {
	p := Prompt()
	if strings.Contains(p, "Read 도구") || strings.HasSuffix(p, "이미지 파일:") {
		t.Fatalf("prompt not adapted: %q", p[:80])
	}
	if !strings.Contains(p, "odometer_km") {
		t.Fatal("prompt lost its JSON spec")
	}
}

func TestMockDeterministic(t *testing.T) {
	exp := 25000
	a, _ := Mock{}.Extract(context.Background(), []byte("x"), "image/jpeg", Hint{Side: "end", ExpectedKm: &exp})
	b, _ := Mock{}.Extract(context.Background(), []byte("x"), "image/jpeg", Hint{Side: "end", ExpectedKm: &exp})
	if *a.OdoAi.Value != *b.OdoAi.Value || *a.OdoAi.Value < 25020 || *a.OdoAi.Value >= 25070 {
		t.Fatalf("mock end = %d", *a.OdoAi.Value)
	}
}

func TestParseBox(t *testing.T) {
	cases := []struct {
		in   string
		want *[4]float64
	}{
		{`"odo_box": [0.6, 0.7, 0.9, 0.8]`, &[4]float64{0.6, 0.7, 0.9, 0.8}},
		{`"odo_box": ["0.1", "0.2", "0.3", "0.4"]`, &[4]float64{0.1, 0.2, 0.3, 0.4}},
		{`"odo_box": [-0.01, 0.5, 1.01, 0.6]`, &[4]float64{0, 0.5, 1, 0.6}}, // rounding overshoot clamped
		{`"odo_box": null`, nil},
		{`"odo_box": [0.9, 0.7, 0.6, 0.8]`, nil},                                     // x0 > x1
		{`"odo_box": [0.6, 0.8, 0.9, 0.8]`, nil},                                     // zero height
		{`"odo_box": [365, 249, 478, 301]`, &[4]float64{0.365, 0.249, 0.478, 0.301}}, // 0–1000 scale
		{`"odo_box": [1200, 300, 1400, 380]`, nil},                                   // pixels beyond 1000
		{`"odo_box": [0.6, 0.7, 0.9]`, nil},
		{`"odo_box": "0.6,0.7,0.9,0.8"`, nil},
		{`"odo_box": [0.6, "x", 0.9, 0.8]`, nil},
	}
	for _, c := range cases {
		r, err := ParseAnswer("test", `{"odometer_km": 30357, "display_read": "ODO", "confidence": "high", `+c.in+`}`)
		if err != nil {
			t.Fatalf("%s: %v", c.in, err)
		}
		if *r.OdoAi.Value != 30357 {
			t.Errorf("%s: value changed to %d", c.in, *r.OdoAi.Value)
		}
		got := r.OdoAi.Box
		if (got == nil) != (c.want == nil) || (got != nil && *got != *c.want) {
			t.Errorf("%s → %v, want %v", c.in, got, c.want)
		}
	}
	// Missing field and no value read → no box.
	if r, _ := ParseAnswer("test", `{"odometer_km": 30357, "display_read": "ODO", "confidence": "high"}`); r.OdoAi.Box != nil {
		t.Error("missing odo_box should be nil")
	}
	if r, _ := ParseAnswer("test", `{"odometer_km": null, "display_read": "NONE", "confidence": "low", "odo_box": [0.1,0.1,0.2,0.2]}`); r.OdoAi.Box != nil {
		t.Error("box without a value should be dropped")
	}
	if !strings.Contains(Prompt(), `"odo_box"`) {
		t.Error("prompt must ask for odo_box")
	}
}

func TestParseAnswerRejectsNegativeZeroDecimalAndMultiNumber(t *testing.T) {
	badValues := []string{
		`{"odometer_km": -123, "display_read": "ODO", "confidence": "high"}`,
		`{"odometer_km": "-12,345", "display_read": "ODO", "confidence": "high"}`,
		`{"odometer_km": 0, "display_read": "ODO", "confidence": "high"}`,
		`{"odometer_km": "0", "display_read": "ODO", "confidence": "high"}`,
		`{"odometer_km": 215.4, "display_read": "ODO", "confidence": "high"}`,
		`{"odometer_km": "215.4", "display_read": "ODO", "confidence": "high"}`,
		`{"odometer_km": "120km / 0km", "display_read": "ODO", "confidence": "high"}`,
		`{"odometer_km": "25000 312", "display_read": "ODO", "confidence": "high"}`,
	}
	for _, in := range badValues {
		r, err := ParseAnswer("test", in)
		if err != nil {
			t.Fatalf("%s: unexpected parse error: %v", in, err)
		}
		if r.OdoAi.Value != nil {
			t.Errorf("%s: expected nil Value, got %d", in, *r.OdoAi.Value)
		}
	}

	// Single integer with unit suffix and fenced JSON after prose with braces must parse cleanly.
	withUnit, err := ParseAnswer("test", `{"odometer_km": "25,058 km", "display_read": "ODO", "confidence": "high"}`)
	if err != nil || withUnit.OdoAi.Value == nil || *withUnit.OdoAi.Value != 25058 {
		t.Fatalf("unit suffix: err=%v val=%v", err, withUnit.OdoAi.Value)
	}
	fenced := "참고 메모 {출력 형식} 안내:\n```json\n{\"odometer_km\": 31415, \"display_read\": \"ODO\", \"confidence\": \"high\"}\n```"
	fromFence, err := ParseAnswer("test", fenced)
	if err != nil || fromFence.OdoAi.Value == nil || *fromFence.OdoAi.Value != 31415 {
		t.Fatalf("fenced JSON after prose braces: err=%v val=%v", err, fromFence.OdoAi.Value)
	}
}
