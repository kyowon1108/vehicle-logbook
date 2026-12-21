package api

import (
	"bytes"
	"encoding/json"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/xuri/excelize/v2"
)

// Seed trips (fixtures, fictional people): December 17–19, V01–V06, T11 on
// V03 still running. The clock is 2026-12-19 13:00.

var dispositionName = regexp.MustCompile(`filename\*=UTF-8''([^;]+)$`)

// exportFile downloads the file and returns it with its UTF-8 file name.
func exportFile(t *testing.T, e *env, query string) (*excelize.File, string) {
	t.Helper()
	rec := e.raw("GET", "/api/trips/export?"+query, nil)
	if rec.Code != 200 {
		t.Fatalf("export %s: %d %s", query, rec.Code, rec.Body.String())
	}
	cd := rec.Header().Get("Content-Disposition")
	m := dispositionName.FindStringSubmatch(cd)
	if m == nil || !strings.HasPrefix(cd, `attachment; filename="`) {
		t.Fatalf("Content-Disposition = %q", cd)
	}
	name, err := url.PathUnescape(m[1])
	if err != nil {
		t.Fatalf("filename* %q: %v", m[1], err)
	}
	f, err := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { f.Close() })
	return f, name
}

type previewBody struct {
	Form             string `json:"form"`
	From             string `json:"from"`
	To               string `json:"to"`
	Count            int    `json:"count"`
	TotalKm          int    `json:"totalKm"`
	Unconfirmed      int    `json:"unconfirmed"`
	EmptyDestination int    `json:"emptyDestination"`
	MultiDay         int    `json:"multiDay"`
	Excluded         int    `json:"excluded"`
	FileName         string `json:"fileName"`
	Sheets           []struct {
		Name string `json:"name"`
		Rows int    `json:"rows"`
		Note string `json:"note"`
	} `json:"sheets"`
	Head struct {
		Sheet   string     `json:"sheet"`
		Columns []string   `json:"columns"`
		Rows    [][]string `json:"rows"`
	} `json:"head"`
}

func getPreview(t *testing.T, e *env, query string) previewBody {
	t.Helper()
	rec := e.raw("GET", "/api/trips/export/preview?"+query, nil)
	if rec.Code != 200 {
		t.Fatalf("preview %s: %d %s", query, rec.Code, rec.Body.String())
	}
	var p previewBody
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	// Arrays are never null (the screen maps over them).
	for _, k := range []string{`"sheets":[`, `"columns":[`, `"rows":[`} {
		if !strings.Contains(rec.Body.String(), k) {
			t.Fatalf("preview body lacks %s: %s", k, rec.Body.String())
		}
	}
	return p
}

// listRows: the 목록 data rows (from row 3), padded to the header width.
func listRows(t *testing.T, f *excelize.File) (header []string, rows [][]string) {
	t.Helper()
	all, err := f.GetRows("목록")
	if err != nil {
		t.Fatal(err)
	}
	header = all[1]
	for _, r := range all[2:] {
		p := make([]string, len(header))
		copy(p, r)
		rows = append(rows, p)
	}
	return header, rows
}

func colIndex(t *testing.T, header []string, name string) int {
	t.Helper()
	for i, h := range header {
		if h == name {
			return i
		}
	}
	t.Fatalf("no column %q in %v", name, header)
	return -1
}

func column(t *testing.T, f *excelize.File, name string) []string {
	header, rows := listRows(t, f)
	i := colIndex(t, header, name)
	var out []string
	for _, r := range rows {
		out = append(out, r[i])
	}
	return out
}

func TestExportReviewFileAndPreview(t *testing.T) {
	e := newEnv(t)
	// A trip over two calendar days (one 24-hour trip day).
	code, tr := e.do("POST", "/api/trips", map[string]any{"vehicleId": "V04", "employeeId": "E05", "startOdo": 8105, "manualReason": "사진 없음",
		"startedAt": "2026-12-18T20:00:00+09:00", "endedAt": "2026-12-19T09:00:00+09:00", "endOdo": 8180, "destination": "대전"})
	if code != 200 {
		t.Fatalf("multi-day trip: %d %v", code, tr)
	}
	q := "form=review&from=2026-12-01&to=2026-12-31"
	f, name := exportFile(t, e, q)
	p := getPreview(t, e, q)

	if got := strings.Join(f.GetSheetList(), ","); got != "목록,차량별,사람별,조건" {
		t.Fatalf("sheets = %s", got)
	}
	if name != "검토목록_20261201_20261231.xlsx" || p.FileName != name {
		t.Fatalf("file name %q, preview %q", name, p.FileName)
	}
	header, rows := listRows(t, f)
	if len(header) != 49 || header[0] != "구분" || header[8] != "주행거리" || header[12] != "확인" || header[48] != "운행 ID" {
		t.Fatalf("header = %v", header)
	}
	// 13 trips: the 12 seed trips (T11 still running) and the new one.
	if p.Count != 13 || len(rows) != p.Count || p.Sheets[0].Name != "목록" || p.Sheets[0].Rows != len(rows) {
		t.Fatalf("count: preview %d, sheet %+v, file %d", p.Count, p.Sheets, len(rows))
	}
	if p.Form != "review" || p.From != "2026-12-01" || p.To != "2026-12-31" || p.Excluded != 0 || p.MultiDay != 1 {
		t.Fatalf("preview = %+v", p)
	}
	// totalKm = the file's 1행 total; unconfirmed = 미확인 rows.
	tot, _ := f.GetCellValue("목록", "I1", excelize.Options{RawCellValue: true})
	if formula, _ := f.GetCellFormula("목록", "I1"); formula != "SUBTOTAL(109,I3:I15)" || tot != itoa(p.TotalKm) {
		t.Fatalf("I1 %q = %s, preview totalKm %d", formula, tot, p.TotalKm)
	}
	unconf := 0
	confCol := column(t, f, "확인")
	verdictCol := column(t, f, "판정")
	for i := range confCol {
		if confCol[i] == "미확인" && (verdictCol[i] == "확인 필요" || verdictCol[i] == "불일치") {
			unconf++
		}
	}
	if unconf != p.Unconfirmed || unconf == 0 {
		t.Fatalf("unconfirmed(waiting): file %d, preview %d", unconf, p.Unconfirmed)
	}
	// The running trip is in, its arrival cells blank.
	ids := column(t, f, "운행 ID")
	found := false
	for i, id := range ids {
		if id == "T11" {
			found = true
			r := rows[i]
			if r[colIndex(t, header, "도착 일시")] != "" || r[colIndex(t, header, "주행거리")] != "" || r[colIndex(t, header, "정리 상태")] != "운행 중" {
				t.Fatalf("T11 row = %v", r)
			}
		}
	}
	if !found {
		t.Fatalf("running trip missing: %v", ids)
	}
	// Preview head = the file's first five rows.
	if p.Head.Sheet != "목록" || len(p.Head.Rows) != 5 || strings.Join(p.Head.Columns, "|") != strings.Join(header, "|") {
		t.Fatalf("head = %+v", p.Head)
	}
	for i, hr := range p.Head.Rows {
		if strings.Join(hr, "|") != strings.Join(rows[i], "|") {
			t.Errorf("head row %d\npreview %q\n   file %q", i, hr, rows[i])
		}
	}
	// 차량별 / 사람별 totals equal the 목록 total.
	for _, sh := range []string{"차량별", "사람별"} {
		if v, _ := f.GetCellValue(sh, "E1", excelize.Options{RawCellValue: true}); v != tot {
			t.Errorf("%s E1 = %s, 목록 I1 = %s", sh, v, tot)
		}
	}
	// Dates are date values.
	raw, _ := f.GetCellValue("목록", "B3", excelize.Options{RawCellValue: true})
	if _, err := parseFloat(raw); err != nil {
		t.Fatalf("B3 raw = %q", raw)
	}
}

func parseFloat(s string) (float64, error) {
	var f float64
	err := json.Unmarshal([]byte(s), &f)
	return f, err
}

func TestExportMultiSelect(t *testing.T) {
	e := newEnv(t)
	set := func(f *excelize.File) string {
		ids := column(t, f, "운행 ID")
		return strings.Join(ids, ",")
	}
	for _, c := range []struct{ q, want string }{
		{"vehicleIds=V01,V02", "T01,T02,T03,T90,T04"},
		{"vehicleIds=V01&vehicleId=V02", "T01,T02,T03,T90,T04"},
		{"vehicleId=V03", "T05,T11"},
		{"employeeIds=E01,E02&kind=corporate", "T01,T03,T04"},
		{"departments=" + url.QueryEscape("영업1팀,품질팀"), "T01,T90,T05,T11,T06,T07"},
		{"vehicleIds=V02&departments=" + url.QueryEscape("품질팀"), "T90"},
		{"employeeIds=E01&employeeId=E02&vehicleIds=V05", "T06,T07"},
	} {
		q := "form=review&from=2026-12-01&to=2026-12-19&" + c.q
		f, _ := exportFile(t, e, q)
		if got := set(f); got != c.want {
			t.Errorf("%s: %s, want %s", c.q, got, c.want)
		}
		if p := getPreview(t, e, q); p.Count != len(strings.Split(c.want, ",")) {
			t.Errorf("%s: preview count %d", c.q, p.Count)
		}
	}
	// The company forms take the same lists: one sheet per chosen car.
	f, name := exportFile(t, e, "form=logbook&from=2026-12-01&to=2026-12-19&vehicleIds=V01,V02")
	if got := strings.Join(f.GetSheetList(), ","); got != "12가3456,34나5678" {
		t.Fatalf("logbook sheets = %s", got)
	}
	if name != "운행기록부_20261201_20261219_차량2대.xlsx" {
		t.Fatalf("name = %s", name)
	}
	f, _ = exportFile(t, e, "form=personal&from=2026-12-01&to=2026-12-19&departments="+url.QueryEscape("기술지원팀"))
	if got := strings.Join(f.GetSheetList(), ","); got != "개인경비 청구 내역서,목록" {
		t.Fatalf("personal sheets = %s", got)
	}
	if v, _ := f.GetCellValue("개인경비 청구 내역서", "B4"); v != "이수아" {
		t.Fatalf("personal B4 = %q", v)
	}
}

// Company forms leave out running trips and count them (V2-45); the
// preview counts are those of the file.
func TestExportCompanyFormExcluded(t *testing.T) {
	e := newEnv(t)
	q := "form=logbook&from=2026-12-01&to=2026-12-19"
	p := getPreview(t, e, q)
	f, name := exportFile(t, e, q)
	if p.Excluded != 1 || p.Count != 8 || name != "운행기록부_20261201_20261219.xlsx" || p.FileName != name {
		t.Fatalf("preview = %+v, name %s", p, name)
	}
	rows, sheets := 0, 0
	for _, sh := range f.GetSheetList() {
		all, _ := f.GetRows(sh)
		n := 0
		for _, r := range all[4:] {
			if len(r) > 5 && r[5] != "" { // F 성명
				n++
			}
		}
		rows += n
		sheets++
	}
	sum := 0
	for _, s := range p.Sheets {
		sum += s.Rows
	}
	if rows != p.Count || sum != p.Count || len(p.Sheets) != sheets {
		t.Fatalf("file rows %d in %d sheets, preview %d / %d in %d", rows, sheets, p.Count, sum, len(p.Sheets))
	}
	if p.Head.Sheet != p.Sheets[0].Name || len(p.Head.Columns) != 12 || len(p.Head.Rows) != p.Sheets[0].Rows {
		t.Fatalf("head = %+v", p.Head)
	}
	if r := getPreview(t, e, "form=review&from=2026-12-01&to=2026-12-19&kind=corporate"); r.Excluded != 0 || r.Count != 9 {
		t.Fatalf("review keeps the running trip: %+v", r)
	}
	if c := getPreview(t, e, q+"&confirmedOnly=true"); c.Count != 2 || c.Unconfirmed != 0 || c.FileName != "운행기록부_20261201_20261219_확인완료만.xlsx" {
		t.Fatalf("confirmed only = %+v", c)
	}
}

func TestExportFileNames(t *testing.T) {
	e := newEnv(t)
	for q, want := range map[string]string{
		"form=logbook&vehicleIds=V01":                                             "운행기록부_20261201_20261219_12가3456.xlsx",
		"form=review&vehicleIds=V01,V02&confirmedOnly=true":                       "검토목록_20261201_20261219_차량2대_확인완료만.xlsx",
		"form=review&employeeIds=E01&departments=" + url.QueryEscape("영업1팀,영업2팀"): "검토목록_20261201_20261219_부서2곳_한서진.xlsx",
		"form=review&employeeIds=E01,E02,E03&vehicleIds=V01":                      "검토목록_20261201_20261219_12가3456_3명.xlsx",
		"form=personal&employeeIds=E01":                                           "개인차량정산서_20261201_20261219_한서진.xlsx",
		// The driver's own file from 내 기록 (FR-154).
		"form=personal&employeeId=E01": "개인차량정산서_한서진_20261201_20261219.xlsx",
	} {
		if _, name := exportFile(t, e, q); name != want {
			t.Errorf("%s: %s, want %s", q, name, want)
		}
		if p := getPreview(t, e, q); p.FileName != want {
			t.Errorf("%s: preview %s, want %s", q, p.FileName, want)
		}
	}
	rec := e.raw("GET", "/api/trips/export?form=review&vehicleIds=V01", nil)
	if cd := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(cd, `attachment; filename="review_20261201_20261219.xlsx"; filename*=UTF-8''%EA%B2%80`) {
		t.Fatalf("Content-Disposition = %s", cd)
	}

	// Characters a file name cannot hold, and the 80-character limit.
	day := func(s string) time.Time { d, _ := time.ParseInLocation("2006-01-02", s, domain.KST); return d }
	q := exportQuery{Form: formReview, From: day("2026-12-01"), To: day("2026-12-31")}
	if got, _ := exportFileName(q, scopeLabels{departments: []string{`A/B:C*D?"E<F>G|H\I`}}); got != "검토목록_20261201_20261231_A-B-C-D--E-F-G-H-I.xlsx" {
		t.Errorf("bad chars: %s", got)
	}
	long := strings.Repeat("가", 70)
	q.ConfirmedOnly = true
	got, ascii := exportFileName(q, scopeLabels{departments: []string{long}})
	if got != "검토목록_20261201_20261231_범위지정_확인완료만.xlsx" || ascii != "review_20261201_20261231_confirmed.xlsx" {
		t.Errorf("long: %s / %s", got, ascii)
	}
}

func TestExportEmptyAndErrors(t *testing.T) {
	e := newEnv(t)
	q := "form=review&from=2026-11-01&to=2026-11-30"
	p := getPreview(t, e, q)
	if p.Count != 0 || p.TotalKm != 0 || len(p.Head.Rows) != 0 || len(p.Sheets) != 4 || p.Sheets[0].Rows != 0 || p.FileName != "검토목록_20261101_20261130.xlsx" {
		t.Fatalf("empty preview = %+v", p)
	}
	f, _ := exportFile(t, e, q)
	if all, _ := f.GetRows("목록"); len(all) != 2 {
		t.Fatalf("empty 목록 rows = %d", len(all))
	}
	// A month without trips still gives every corporate car its empty sheet
	// (서비스 주인 결정); only a scope without any car gives the one blank sheet.
	if l := getPreview(t, e, "form=logbook&from=2026-11-01&to=2026-11-30"); len(l.Sheets) != 4 || l.Sheets[0].Name != "12가3456" || l.Sheets[0].Rows != 0 {
		t.Fatalf("empty logbook preview = %+v", l)
	}
	if l := getPreview(t, e, "form=logbook&from=2026-11-01&to=2026-11-30&employeeIds=E01"); len(l.Sheets) != 1 || l.Sheets[0].Name != "운행기록부" || l.Sheets[0].Rows != 0 {
		t.Fatalf("empty logbook preview for one person = %+v", l)
	}
	for _, c := range []struct{ q, field string }{
		{"form=excel", "form"},
		{"form=review&from=2026-13-01", "from"},
		{"form=review&to=2026-12-xx", "to"},
		{"form=review&from=2026-12-10&to=2026-12-01", "to"},
		{"form=review&kind=truck", "kind"},
		{"form=review&confirmedOnly=maybe", "confirmedOnly"},
	} {
		for _, path := range []string{"/api/trips/export?", "/api/trips/export/preview?"} {
			code, body := e.do("GET", path+c.q, nil)
			if code != 400 || body["code"] != "BAD_REQUEST" || body["field"] != c.field {
				t.Errorf("%s%s: %d %v", path, c.q, code, body)
			}
		}
	}
}

// Company forms need an arrival and both odometer values; a personal trip
// entered as a route distance (POL-206) only needs its distance, and only
// on the personal form (the logbook prints the odometer values).
func TestCompanyReady(t *testing.T) {
	end := "2026-12-18T10:00:00+09:00"
	km, odo := 12, 100
	route := domain.Trip{EndedAt: &end, DistanceKm: &km, StartOdoSource: domain.SourceRoute}
	for _, c := range []struct {
		name string
		form string
		trip domain.Trip
		want bool
	}{
		{"running", formLogbook, domain.Trip{StartOdo: &odo}, false},
		{"no end value", formLogbook, domain.Trip{EndedAt: &end, StartOdo: &odo}, false},
		{"both values", formLogbook, domain.Trip{EndedAt: &end, StartOdo: &odo, EndOdo: &odo}, true},
		{"route on personal", formPersonal, route, true},
		{"route on logbook", formLogbook, route, false},
		{"route without distance", formPersonal, domain.Trip{EndedAt: &end, StartOdoSource: domain.SourceRoute}, false},
	} {
		if got := companyReady(c.form, c.trip); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}
