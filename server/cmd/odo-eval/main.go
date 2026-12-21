// Command odo-eval measures odometer reading on a folder of dashboard photos.
// It uploads each photo to a running server through the same endpoint drivers
// use (POST /api/odometer/extract), marked as an evaluation (eval=1), compares
// each reading with an answer sheet and writes a Markdown table.
//
// The tool reads photos in place and writes nothing but the result file. The
// server keeps each upload like any other (UPLOAD_DIR and the photos table,
// served at /api/photos/{id}), so run it against a local server: company
// photos must not end up on a shared one. A non-local server is refused
// unless -allow-remote is given. Each photo is one paid model call when the
// server uses a real provider.
//
//	cd server && go run ./cmd/odo-eval -server http://localhost:8080 \
//	    -dir ~/photos/dev -answers answers.csv -out result.md -max 13
//
// Answer sheet (CSV, header required): file,expected_value,expected_display.
// expected_value may be blank (no odometer number should be read) and
// expected_display is one of ODO, TRIP, RANGE, OTHER, NONE or blank. The
// repo's docs/plan/eval/odometer-reference.csv (filename,start_odo_km,…)
// is accepted as is; it has no display column. Photos missing from the
// sheet are still read; their match cells stay empty.
package main

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"math"
	"mime/multipart"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

type config struct {
	Server      string
	Dir         string
	Answers     string
	Out         string
	Max         int
	VehicleID   string
	Timeout     time.Duration
	AllowRemote bool
}

func main() {
	var c config
	flag.StringVar(&c.Server, "server", "http://localhost:8080", "running server's base URL")
	flag.StringVar(&c.Dir, "dir", "", "folder of photos (jpg, jpeg, png, heic); read in place")
	flag.StringVar(&c.Answers, "answers", "", "answer sheet CSV (file,expected_value,expected_display); optional")
	flag.StringVar(&c.Out, "out", "", "result Markdown file (default: standard output)")
	flag.IntVar(&c.Max, "max", 0, "read at most this many photos (0 = all)")
	flag.StringVar(&c.VehicleID, "vehicle", "EVAL", "vehicleId sent with each photo")
	flag.DurationVar(&c.Timeout, "timeout", 2*time.Minute, "per-photo HTTP timeout")
	flag.BoolVar(&c.AllowRemote, "allow-remote", false, "allow a server that is not localhost (it keeps a copy of every photo)")
	flag.Parse()
	if c.Dir == "" {
		fmt.Fprintln(os.Stderr, "odo-eval: -dir is required")
		flag.Usage()
		os.Exit(2)
	}
	if err := run(c, os.Stderr); err != nil {
		fmt.Fprintln(os.Stderr, "odo-eval:", err)
		os.Exit(1)
	}
}

// ---------- answer sheet ----------

type answer struct {
	Value   *int
	Display string
}

var (
	nameCols    = []string{"file", "filename", "file_name"}
	valueCols   = []string{"expected_value", "expected", "start_odo_km", "odo_km"}
	displayCols = []string{"expected_display", "display", "display_read"}
)

func colIndex(header []string, names []string) int {
	for i, h := range header {
		h = strings.ToLower(strings.TrimSpace(strings.TrimPrefix(h, "\ufeff")))
		for _, n := range names {
			if h == n {
				return i
			}
		}
	}
	return -1
}

// loadAnswers reads the sheet into file key → answer (see nameKey).
func loadAnswers(path string) (map[string]answer, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	r := csv.NewReader(f)
	r.FieldsPerRecord = -1
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("answer sheet: %w", err)
	}
	if len(rows) == 0 {
		return nil, errors.New("answer sheet is empty")
	}
	ni, vi, di := colIndex(rows[0], nameCols), colIndex(rows[0], valueCols), colIndex(rows[0], displayCols)
	if ni < 0 || (vi < 0 && di < 0) {
		return nil, errors.New("answer sheet needs a header: file,expected_value,expected_display")
	}
	out := map[string]answer{}
	for n, row := range rows[1:] {
		cell := func(i int) string {
			if i < 0 || i >= len(row) {
				return ""
			}
			return strings.TrimSpace(row[i])
		}
		name := cell(ni)
		if name == "" {
			continue
		}
		var a answer
		if v := strings.ReplaceAll(cell(vi), ",", ""); v != "" {
			k, err := strconv.Atoi(v)
			if err != nil || k < 0 {
				return nil, fmt.Errorf("answer sheet line %d: expected value %q is not a number", n+2, v)
			}
			a.Value = &k
		}
		if d := strings.ToUpper(cell(di)); d != "" {
			switch d {
			case "ODO", "TRIP", "RANGE", "OTHER", "NONE":
			default:
				return nil, fmt.Errorf("answer sheet line %d: display %q is not ODO, TRIP, RANGE, OTHER or NONE", n+2, d)
			}
			a.Display = d
		}
		out[nameKey(name)] = a
	}
	return out, nil
}

// nameKey matches a file name from the sheet with one on disk: base name,
// Hangul composed (macOS file names often come decomposed, NFD).
func nameKey(name string) string { return composeHangul(filepath.Base(name)) }

// composeHangul turns conjoining jamo (L V [T]) into precomposed syllables.
func composeHangul(s string) string {
	rs := []rune(s)
	out := make([]rune, 0, len(rs))
	for i := 0; i < len(rs); i++ {
		r := rs[i]
		if r >= 0x1100 && r <= 0x1112 && i+1 < len(rs) && rs[i+1] >= 0x1161 && rs[i+1] <= 0x1175 {
			l, v, t := r-0x1100, rs[i+1]-0x1161, rune(0)
			i++
			if i+1 < len(rs) && rs[i+1] >= 0x11A8 && rs[i+1] <= 0x11C2 {
				t = rs[i+1] - 0x11A7
				i++
			}
			out = append(out, 0xAC00+(l*21+v)*28+t)
			continue
		}
		out = append(out, r)
	}
	return string(out)
}

// ---------- photos ----------

var photoExts = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".heic": true}

// listPhotos returns the folder's photos in natural order (2 before 10).
func listPhotos(dir string, maxN int) ([]string, error) {
	ents, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	var names []string
	for _, e := range ents {
		if e.Type().IsRegular() && photoExts[strings.ToLower(filepath.Ext(e.Name()))] && !strings.HasPrefix(e.Name(), ".") {
			names = append(names, e.Name())
		}
	}
	sort.Slice(names, func(i, j int) bool { return naturalLess(nameKey(names[i]), nameKey(names[j])) })
	if maxN > 0 && len(names) > maxN {
		names = names[:maxN]
	}
	return names, nil
}

// naturalLess compares digit runs by value, everything else by rune.
func naturalLess(a, b string) bool {
	ra, rb := []rune(a), []rune(b)
	i, j := 0, 0
	for i < len(ra) && j < len(rb) {
		if unicode.IsDigit(ra[i]) && unicode.IsDigit(rb[j]) {
			si, sj := i, j
			for i < len(ra) && unicode.IsDigit(ra[i]) {
				i++
			}
			for j < len(rb) && unicode.IsDigit(rb[j]) {
				j++
			}
			na, _ := strconv.Atoi(string(ra[si:i]))
			nb, _ := strconv.Atoi(string(rb[sj:j]))
			if na != nb {
				return na < nb
			}
			continue
		}
		if ra[i] != rb[j] {
			return ra[i] < rb[j]
		}
		i++
		j++
	}
	return len(ra)-i < len(rb)-j
}

// ---------- one reading ----------

const (
	evalResultOK      = "ok"
	evalResultFailed  = "failed"
	evalResultTimeout = "timeout"
	evalResultSkipped = "skipped"
)

type evalCall struct {
	Provider        string `json:"provider"`
	Model           string `json:"model"`
	PromptVersion   string `json:"promptVersion"`
	LatencyMs       int    `json:"latencyMs"`
	InputTokens     int    `json:"inputTokens"`
	OutputTokens    int    `json:"outputTokens"`
	OK              bool   `json:"ok"`
	Result          string `json:"result"`
	ErrorCode       string `json:"errorCode"`
	Value           *int   `json:"value"`
	Confidence      string `json:"confidence"`
	DisplayRead     string `json:"displayRead"`
	ExpectedValue   *int   `json:"-"`
	ExpectedDisplay string `json:"-"`
}

func (c evalCall) CallResult() string {
	if c.Result != "" {
		return c.Result
	}
	switch {
	case c.OK:
		return evalResultOK
	case c.ErrorCode == "AI_TIMEOUT":
		return evalResultTimeout
	case c.ErrorCode == "NOT_READ":
		return evalResultSkipped
	}
	return evalResultFailed
}

func (c evalCall) EvalMatch() (value, display *bool) {
	switch {
	case c.ExpectedValue != nil:
		value = domain.Ptr(c.OK && c.Value != nil && *c.Value == *c.ExpectedValue)
	case c.ExpectedDisplay != "" && c.ExpectedDisplay != "ODO":
		value = domain.Ptr(c.OK && c.Value == nil)
	}
	if c.ExpectedDisplay != "" {
		display = domain.Ptr(c.OK && c.DisplayRead == c.ExpectedDisplay)
	}
	return value, display
}

type row struct {
	File      string
	HasAnswer bool
	Call      evalCall // from the server's eval response when sent back
	WallMs    int      // measured here, used when the server sent no record
	HasRecord bool
	Err       string // HTTP or upload failure (no reading at all)
}

type extractResp struct {
	OdoAi struct {
		Value       *int   `json:"value"`
		Confidence  string `json:"confidence"`
		DisplayRead string `json:"displayRead"`
	} `json:"odoAi"`
	ExtractError *struct {
		Code string `json:"code"`
	} `json:"extractError"`
	Eval *evalCall `json:"eval"`
}

func readOne(hc *http.Client, c config, name string, ans *answer) row {
	rw := readUpload(hc, c, name, ans)
	rw.HasAnswer = ans != nil && (ans.Value != nil || ans.Display != "")
	if ans != nil {
		rw.Call.ExpectedValue, rw.Call.ExpectedDisplay = ans.Value, ans.Display
	}
	return rw
}

func readUpload(hc *http.Client, c config, name string, ans *answer) row {
	rw := row{File: name}
	b, err := os.ReadFile(filepath.Join(c.Dir, name))
	if err != nil {
		// Only the reason: the result file must not carry local paths.
		var pe *fs.PathError
		if errors.As(err, &pe) {
			err = pe.Err
		}
		rw.Err = "read: " + err.Error()
		return rw
	}
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("photo", name)
	fw.Write(b)
	fields := [][2]string{{"vehicleId", c.VehicleID}, {"side", "start"}, {"eval", "1"}, {"label", nameKey(name)}}
	if ans != nil {
		if ans.Value != nil {
			fields = append(fields, [2]string{"expected", strconv.Itoa(*ans.Value)})
		}
		if ans.Display != "" {
			fields = append(fields, [2]string{"expectedDisplay", ans.Display})
		}
	}
	for _, f := range fields {
		mw.WriteField(f[0], f[1])
	}
	mw.Close()
	req, err := http.NewRequest(http.MethodPost, strings.TrimRight(c.Server, "/")+"/api/odometer/extract", &body)
	if err != nil {
		rw.Err = err.Error()
		return rw
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	t0 := time.Now()
	resp, err := hc.Do(req)
	rw.WallMs = int(time.Since(t0).Milliseconds())
	if err != nil {
		rw.Err = err.Error()
		return rw
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode != http.StatusOK {
		var e struct{ Code, Message string }
		json.Unmarshal(raw, &e)
		rw.Err = fmt.Sprintf("HTTP %d %s %s", resp.StatusCode, e.Code, e.Message)
		return rw
	}
	var out extractResp
	if err := json.Unmarshal(raw, &out); err != nil {
		rw.Err = "bad response: " + err.Error()
		return rw
	}
	if out.Eval != nil {
		rw.Call, rw.HasRecord = *out.Eval, true
	} else {
		// No model call was made (HEIC): rebuild what the answer tells.
		rw.Call = evalCall{OK: out.ExtractError == nil, Value: out.OdoAi.Value,
			Confidence: out.OdoAi.Confidence, DisplayRead: out.OdoAi.DisplayRead, LatencyMs: rw.WallMs}
		if out.ExtractError != nil {
			rw.Call.ErrorCode = out.ExtractError.Code
		}
	}
	return rw
}

// ---------- report ----------

func median(v []int) (med, maxV int, ok bool) {
	if len(v) == 0 {
		return 0, 0, false
	}
	s := append([]int(nil), v...)
	sort.Ints(s)
	n := len(s)
	med = s[n/2]
	if n%2 == 0 {
		med = int(math.Round(float64(s[n/2-1]+s[n/2]) / 2))
	}
	return med, s[n-1], true
}

func mdCell(s string) string {
	return strings.NewReplacer("|", `\|`, "\n", " ", "\r", " ").Replace(s)
}

func mark(b *bool) string {
	switch {
	case b == nil:
		return ""
	case *b:
		return "O"
	}
	return "X"
}

func intOr(p *int, empty string) string {
	if p == nil {
		return empty
	}
	return strconv.Itoa(*p)
}

// writeReport prints the summary and per-photo Markdown table. Times and tokens
// come from the server's eval metadata; a cancelled or unread photo has no model time.
func writeReport(w io.Writer, c config, health string, rows []row, now time.Time) {
	var valCmp, valOK, dispCmp, dispOK, wrongHigh, failed, skipped, inTok, outTok, answered int
	var lat []int
	models := map[string]bool{}
	var modelList []string
	for _, r := range rows {
		if r.HasAnswer {
			answered++
		}
		if r.Err != "" {
			failed++
			continue
		}
		res := r.Call.CallResult()
		switch res {
		case evalResultSkipped:
			skipped++
		case evalResultOK:
		default:
			failed++
		}
		if r.HasRecord && (res == evalResultOK || res == evalResultFailed || res == evalResultTimeout) {
			lat = append(lat, r.Call.LatencyMs)
		}
		vm, dm := r.Call.EvalMatch()
		if vm != nil {
			valCmp++
			if *vm {
				valOK++
			} else if r.Call.OK && r.Call.Confidence == "high" {
				wrongHigh++
			}
		}
		if dm != nil {
			dispCmp++
			if *dm {
				dispOK++
			}
		}
		inTok += r.Call.InputTokens
		outTok += r.Call.OutputTokens
		if r.HasRecord {
			k := fmt.Sprintf("%s · %s · %s", r.Call.Provider, r.Call.Model, r.Call.PromptVersion)
			if !models[k] {
				models[k] = true
				modelList = append(modelList, k)
			}
		}
	}
	fmt.Fprintf(w, "# 계기판 판독 평가\n\n")
	fmt.Fprintf(w, "- 날짜: %s\n", now.In(domain.KST).Format("2006-01-02 15:04 (KST)"))
	fmt.Fprintf(w, "- 서버: %s (AI %s)\n", c.Server, health)
	if len(modelList) > 0 {
		fmt.Fprintf(w, "- 제공자 · 모델 · 지시문 판: %s\n", strings.Join(modelList, ", "))
	}
	fmt.Fprintf(w, "- 사진 폴더: %s (%d장, 정답 있는 사진 %d장)\n", filepath.Base(c.Dir), len(rows), answered)
	if c.Answers != "" {
		fmt.Fprintf(w, "- 정답표: %s\n", filepath.Base(c.Answers))
	}
	fmt.Fprintln(w)
	latCell := ""
	if med, mx, ok := median(lat); ok {
		latCell = fmt.Sprintf("%d / %d ms", med, mx)
	}
	fmt.Fprintln(w, "| 값 일치 | 화면 종류 일치 | 틀렸는데 확신 높음 | 실패 | 판독 시간(가운데 / 가장 느림) | 토큰(입력 / 출력) |")
	fmt.Fprintln(w, "| --- | --- | --- | --- | --- | --- |")
	fmt.Fprintf(w, "| %d/%d | %d/%d | %d | %d | %s | %d / %d |\n\n", valOK, valCmp, dispOK, dispCmp, wrongHigh, failed, latCell, inTok, outTok)
	if skipped > 0 {
		fmt.Fprintf(w, "판독 안 함(HEIC 등): %d장. 실패에 넣지 않고, 정답이 있으면 값 일치에서 틀림으로 셉니다.\n\n", skipped)
	}

	fmt.Fprintln(w, "| 파일 | 기대값 | 읽은 값 | 일치 | 화면 종류 | 확신도 | 걸린 시간(ms) | 토큰(입력 / 출력) |")
	fmt.Fprintln(w, "| --- | ---: | ---: | :---: | --- | --- | ---: | ---: |")
	for _, r := range rows {
		file := mdCell(nameKey(r.File))
		if r.Err != "" {
			fmt.Fprintf(w, "| %s | %s | 오류: %s | | | | %d | |\n", file, intOr(r.Call.ExpectedValue, ""), mdCell(r.Err), r.WallMs)
			continue
		}
		read := intOr(r.Call.Value, "없음")
		switch {
		case r.Call.CallResult() == evalResultSkipped:
			read = "판독 안 함"
		case !r.Call.OK:
			read = "실패(" + r.Call.ErrorCode + ")"
		}
		vm, dm := r.Call.EvalMatch()
		match := mark(vm)
		if vm == nil && dm != nil {
			match = mark(dm)
		}
		display := r.Call.DisplayRead
		if dm != nil && !*dm {
			display += " (기대 " + r.Call.ExpectedDisplay + ")"
		}
		expected := intOr(r.Call.ExpectedValue, "")
		if expected == "" && r.Call.ExpectedDisplay != "" && r.Call.ExpectedDisplay != "ODO" {
			expected = "없음"
		}
		tokens := ""
		if r.HasRecord {
			tokens = fmt.Sprintf("%d / %d", r.Call.InputTokens, r.Call.OutputTokens)
		}
		fmt.Fprintf(w, "| %s | %s | %s | %s | %s | %s | %d | %s |\n", file, expected, read, match, mdCell(display), r.Call.Confidence, r.Call.LatencyMs, tokens)
	}
}

// ---------- run ----------

// isLocal: localhost, *.localhost, a loopback address, or this machine as
// seen from a Docker container (host.docker.internal).
func isLocal(server string) bool {
	u, err := url.Parse(server)
	if err != nil {
		return false
	}
	h := u.Hostname()
	if h == "localhost" || strings.HasSuffix(h, ".localhost") || h == "host.docker.internal" {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

func run(c config, logw io.Writer) error {
	if !c.AllowRemote && !isLocal(c.Server) {
		return fmt.Errorf("%s is not a local server; it would keep a copy of every photo (add -allow-remote to go ahead)", c.Server)
	}
	hc := &http.Client{Timeout: c.Timeout}
	base := strings.TrimRight(c.Server, "/")
	resp, err := hc.Get(base + "/api/health")
	if err != nil {
		return fmt.Errorf("server not reachable: %w", err)
	}
	var h struct {
		AI string `json:"ai"`
	}
	json.NewDecoder(resp.Body).Decode(&h)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("server health: HTTP %d", resp.StatusCode)
	}
	if h.AI == "mock" {
		fmt.Fprintln(logw, "odo-eval: warning: the server uses the mock provider; readings are fake")
	}

	answers := map[string]answer{}
	if c.Answers != "" {
		if answers, err = loadAnswers(c.Answers); err != nil {
			return err
		}
	}
	names, err := listPhotos(c.Dir, c.Max)
	if err != nil {
		return err
	}
	if len(names) == 0 {
		return fmt.Errorf("no jpg/png/heic photos in %s", c.Dir)
	}
	rows := make([]row, 0, len(names))
	for i, n := range names {
		var ans *answer
		if a, ok := answers[nameKey(n)]; ok {
			ans = &a
		}
		r := readOne(hc, c, n, ans)
		status := "ok"
		if r.Err != "" {
			status = r.Err
		} else if !r.Call.OK {
			status = r.Call.ErrorCode
		}
		fmt.Fprintf(logw, "[%d/%d] %s: %s\n", i+1, len(names), nameKey(n), status)
		rows = append(rows, r)
	}

	var out io.Writer = os.Stdout
	if c.Out != "" {
		f, err := os.Create(c.Out)
		if err != nil {
			return err
		}
		defer f.Close()
		out = f
	}
	writeReport(out, c, h.AI, rows, time.Now())
	if c.Out != "" {
		fmt.Fprintf(logw, "odo-eval: wrote %s\n", c.Out)
	}
	return nil
}
