package main

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/api"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// widthAI answers by the photo's width, so each test photo has a known reading.
type widthAI struct{}

func (widthAI) Name() string { return "fake" }

func (widthAI) Extract(_ context.Context, img []byte, _ string, _ ai.Hint) (ai.Result, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(img))
	if err != nil {
		return ai.Result{}, err
	}
	u := ai.Usage{Provider: "fake", Model: "fake-1", InputTokens: 100, OutputTokens: 10}
	odo := func(v *int, display, conf string) (ai.Result, error) {
		return ai.Result{OdoAi: domain.OdoAi{Value: v, DisplayRead: display, Confidence: conf}, Usage: u}, nil
	}
	switch cfg.Width {
	case 1:
		return odo(domain.Ptr(30357), "ODO", "high")
	case 2:
		return odo(domain.Ptr(11111), "ODO", "high") // wrong, confidently
	case 3:
		return ai.Result{Usage: u}, ai.ErrTimeout
	case 4:
		return odo(nil, "TRIP", "medium")
	default:
		return odo(domain.Ptr(22222), "ODO", "high")
	}
}

func writePNG(t *testing.T, path string, width int) {
	var b bytes.Buffer
	png.Encode(&b, image.NewRGBA(image.Rect(0, 0, width, 2)))
	if err := os.WriteFile(path, b.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestRunAgainstServer(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	srv := httptest.NewServer(api.New(st, widthAI{}, nil, api.Config{UploadDir: t.TempDir(), WebDir: t.TempDir()}).Handler())
	defer srv.Close()

	dir := t.TempDir()
	writePNG(t, filepath.Join(dir, "1-1. 차량.png"), 1)
	writePNG(t, filepath.Join(dir, "2-1. 차량.png"), 2)
	writePNG(t, filepath.Join(dir, "10-1. 차량.png"), 3)
	writePNG(t, filepath.Join(dir, "3-1. trip.png"), 4)
	writePNG(t, filepath.Join(dir, "4-1. extra.png"), 5)
	os.WriteFile(filepath.Join(dir, "5-1. phone.heic"), append([]byte{0, 0, 0, 24}, []byte("ftypheic\x00\x00\x00\x00mif1heic")...), 0o644)
	os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("not a photo"), 0o644)

	// "1-1. 차량.png" written decomposed (NFD), as macOS may hand it over.
	nfd := "1-1. \u110E\u1161\u1105\u1163\u11BC.png"
	answers := filepath.Join(t.TempDir(), "answers.csv")
	os.WriteFile(answers, []byte("\ufefffile,expected_value,expected_display\n"+
		nfd+",30357,ODO\n2-1. 차량.png,\"4,640\",ODO\n10-1. 차량.png,5000,\n3-1. trip.png,,trip\n"), 0o644)
	out := filepath.Join(t.TempDir(), "result.md")

	var log bytes.Buffer
	if err := run(config{Server: srv.URL, Dir: dir, Answers: answers, Out: out, VehicleID: "EVAL"}, &log); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(out)
	md := string(b)
	for _, want := range []string{
		"| 2/4 | 3/3 | 1 | 1 |", // value 2/4, display 3/3, wrong-but-high 1, failed 1
		"| 1-1. 차량.png | 30357 | 30357 | O | ODO | high |",
		"| 2-1. 차량.png | 4640 | 11111 | X | ODO | high |",
		"| 3-1. trip.png | 없음 | 없음 | O | TRIP | medium |",
		"| 10-1. 차량.png | 5000 | 실패(AI_TIMEOUT) | X |",
		"| 4-1. extra.png |  | 22222 |  | ODO | high |",
		"| 5-1. phone.heic |  | 판독 안 함 |  |",
		"판독 안 함(HEIC 등): 1장",
		"| 100 / 10 |",
		"fake · fake-1 · " + ai.PromptVersion(),
		"사진 폴더: " + filepath.Base(dir) + " (6장, 정답 있는 사진 4장)",
	} {
		if !strings.Contains(md, want) {
			t.Errorf("result lacks %q:\n%s", want, md)
		}
	}
	if strings.Contains(md, "notes.txt") || strings.Contains(md, dir) {
		t.Errorf("result lists a non-photo or the full folder path:\n%s", md)
	}
	// Natural order: 1-1, 2-1, 3-1, 4-1, 5-1, 10-1.
	if i, j := strings.Index(md, "| 5-1."), strings.Index(md, "| 10-1."); i < 0 || j < i {
		t.Errorf("order:\n%s", md)
	}

	// -max limits the run.
	if err := run(config{Server: srv.URL, Dir: dir, Out: out, Max: 2, VehicleID: "EVAL"}, io.Discard); err != nil {
		t.Fatal(err)
	}
	b, _ = os.ReadFile(out)
	if n := strings.Count(string(b), ".png |"); n != 2 {
		t.Fatalf("max 2 wrote %d rows:\n%s", n, b)
	}
}

func TestLoadReferenceFormat(t *testing.T) {
	// The repo's docs/plan/eval/odometer-reference.csv layout.
	p := filepath.Join(t.TempDir(), "ref.csv")
	os.WriteFile(p, []byte("\ufeffimage_id,filename,start_odo_km,display_text,review_status\n"+
		"6-1,6-1. 차량계기판 이미지.png,4461,04461 km,confirmed\n"), 0o644)
	a, err := loadAnswers(p)
	if err != nil {
		t.Fatal(err)
	}
	got, ok := a["6-1. 차량계기판 이미지.png"]
	if !ok || got.Value == nil || *got.Value != 4461 || got.Display != "" {
		t.Fatalf("answers %+v", a)
	}
	for name, body := range map[string]string{
		"noheader": "a.png,1,ODO\n",
		"badvalue": "file,expected_value\na.png,12km\n",
		"baddisp":  "file,expected_display\na.png,SPEED\n",
	} {
		p := filepath.Join(t.TempDir(), name+".csv")
		os.WriteFile(p, []byte(body), 0o644)
		if _, err := loadAnswers(p); err == nil {
			t.Errorf("%s: want error", name)
		}
	}
}

func TestNaturalLessAndCompose(t *testing.T) {
	if !naturalLess("2-1. a", "10-1. a") || naturalLess("10-1", "2-1") || !naturalLess("a", "ab") {
		t.Fatal("naturalLess")
	}
	if composeHangul("\u110E\u1161\u1105\u1163\u11BC") != "차량" || composeHangul("abc 차량") != "abc 차량" {
		t.Fatal("composeHangul")
	}
}

func TestRemoteServerRefused(t *testing.T) {
	for s, want := range map[string]bool{
		"http://localhost:8080": true, "http://127.0.0.1:8080": true, "http://[::1]:80": true,
		"http://app.localhost:5173": true, "http://host.docker.internal:8080": true,
		"http://192.168.0.2:8080": false, "https://example.com": false,
	} {
		if isLocal(s) != want {
			t.Errorf("isLocal(%s) != %v", s, want)
		}
	}
	err := run(config{Server: "https://example.com", Dir: t.TempDir()}, io.Discard)
	if err == nil || !strings.Contains(err.Error(), "-allow-remote") {
		t.Fatalf("remote server: %v", err)
	}
}

func TestServerDown(t *testing.T) {
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()
	if err := run(config{Server: url, Dir: t.TempDir()}, io.Discard); err == nil {
		t.Fatal("want error when the server is down")
	}
}
