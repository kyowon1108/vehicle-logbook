package excel

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
)

func ip(n int) *int          { return &n }
func fp(f float64) *float64  { return &f }
func ts(s string) time.Time  { t, _ := time.Parse(time.RFC3339, s); return t }
func tp(s string) *time.Time { t := ts(s); return &t }

// outDir: set EXCEL_OUT to keep the generated files.
func outDir(t *testing.T) string {
	if d := os.Getenv("EXCEL_OUT"); d != "" {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
		return d
	}
	return t.TempDir()
}

// Values from fixtures/trips.json (T01, T02, T04, T11).
var logbookTrips = []LogbookTrip{
	{VehicleID: "V01", PlateNo: "12가3456", Model: "K5", Department: "영업1팀", EmployeeName: "한서진",
		StartedAt: ts("2026-12-18T08:30:00+09:00"), EndedAt: tp("2026-12-18T10:30:00+09:00"),
		StartOdo: 25000, EndOdo: ip(25058), DistanceKm: ip(58), Origin: "용인 본사", Destination: "평택 사업장",
		FuelLiters: fp(32.5), FuelAmount: ip(55250), FuelCard: "corporate"},
	{VehicleID: "V02", PlateNo: "34나5678", Model: "카니발", Department: "생산기술팀", EmployeeName: "박도윤",
		StartedAt: ts("2026-12-18T16:00:00+09:00"), EndedAt: tp("2026-12-18T17:10:00+09:00"),
		StartOdo: 40064, EndOdo: ip(40108), DistanceKm: ip(44), Destination: "용인 본사",
		FuelLiters: fp(20), FuelAmount: ip(33600), FuelCard: "personal"},
	{VehicleID: "V01", PlateNo: "12가3456", Model: "K5", Department: "품질팀", EmployeeName: "이하린",
		StartedAt: ts("2026-12-18T14:00:00+09:00"), EndedAt: tp("2026-12-18T15:20:00+09:00"),
		StartOdo: 25101, EndOdo: ip(25143), DistanceKm: ip(42), Destination: "용인 본사"},
	{VehicleID: "V03", PlateNo: "56다7890", Model: "아이오닉 5", Department: "설비팀", EmployeeName: "최민준",
		StartedAt: ts("2026-12-19T11:00:00+09:00"), StartOdo: 15260, Destination: "평택 사업장"},
}

// Values from fixtures/trips.json (T06, T07, T08).
var personalTrips = []PersonalTrip{
	{EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀", StartedAt: ts("2026-12-18T15:30:00+09:00"),
		AccountTitle: "여비교통비", TripType: "외근", ClientName: "예시테크", Origin: "용인 본사", Destination: "판교 연구소",
		DistanceKm: ip(42), ParkingCost: 2000, ProjectName: "판교 기술 협의", Memo: "출장-2612-T07"},
	{EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀", StartedAt: ts("2026-12-17T08:30:00+09:00"),
		AccountTitle: "여비교통비", TripType: "국내출장", ClientName: "가상정밀", Origin: "용인 본사", Waypoint: "오창 공장", Destination: "용인 본사",
		DistanceKm: ip(128), TollCost: 6800, ParkingCost: 3000, DailyAllowance: 10000, ProjectName: "오창 검사라인 구축", Memo: "출장-2612-T06"},
	{EmployeeID: "E03", EmployeeName: "이하린", Department: "품질팀", StartedAt: ts("2026-12-17T13:00:00+09:00"),
		AccountTitle: "여비교통비", TripType: "외근", ClientName: "가상모듈", Origin: "용인 본사", Destination: "평택 사업장",
		DistanceKm: ip(60), TollCost: 3000, ProjectName: "평택 현장 대응", Memo: "출장-2612-T08"},
}

var from, to = ts("2026-12-01T00:00:00+09:00"), ts("2026-12-19T23:59:59+09:00")

func save(t *testing.T, name string, b []byte) *excelize.File {
	t.Helper()
	p := filepath.Join(outDir(t), name)
	if err := os.WriteFile(p, b, 0o644); err != nil {
		t.Fatal(err)
	}
	f, err := excelize.OpenFile(p)
	if err != nil {
		t.Fatalf("reopen %s: %v", name, err)
	}
	t.Cleanup(func() { f.Close() })
	return f
}

func want(t *testing.T, f *excelize.File, sh, cell, exp string) {
	t.Helper()
	got, err := f.GetCellValue(sh, cell)
	if err != nil {
		t.Fatalf("%s!%s: %v", sh, cell, err)
	}
	if got != exp {
		t.Errorf("%s!%s = %q, want %q", sh, cell, got, exp)
	}
}

func wantRaw(t *testing.T, f *excelize.File, sh, cell, exp string) {
	t.Helper()
	got, _ := f.GetCellValue(sh, cell, excelize.Options{RawCellValue: true})
	if got != exp {
		t.Errorf("%s!%s raw = %q, want %q", sh, cell, got, exp)
	}
}

func wantFormula(t *testing.T, f *excelize.File, sh, cell, exp string) {
	t.Helper()
	got, _ := f.GetCellFormula(sh, cell)
	if got != exp {
		t.Errorf("%s!%s formula = %q, want %q", sh, cell, got, exp)
	}
}

func TestWriteLogbook(t *testing.T) {
	var buf bytes.Buffer
	if err := WriteLogbook(&buf, logbookTrips, from, to); err != nil {
		t.Fatal(err)
	}
	f := save(t, "logbook_20261201_20261219.xlsx", buf.Bytes())

	if got := strings.Join(f.GetSheetList(), ","); got != "12가3456,34나5678,56다7890" {
		t.Fatalf("sheets = %s", got)
	}
	sh := "12가3456"
	want(t, f, sh, "A1", "업무용 차량 운행기록부 (12가3456 / K5)")
	want(t, f, sh, "A3", "출 발") // header kept
	// Row 5 = 08:30 trip, row 6 = 14:00 trip (sorted by start).
	for cell, exp := range map[string]string{
		"A5": "12/18", "B5": "08:30", "C5": "12/18", "D5": "10:30", "E5": "영업1팀", "F5": "한서진",
		"G5": "25000", "H5": "25058", "I5": "58", "J5": "평택 사업장", "K5": "32.5 / 55,250", "L5": "법인",
		"A6": "12/18", "B6": "14:00", "F6": "이하린", "G6": "25101", "H6": "25143", "I6": "42", "K6": "/", "L6": "",
		"A7": "/", "C7": "/", "K7": "/", "F7": "",
	} {
		want(t, f, sh, cell, exp)
	}
	want(t, f, "34나5678", "A1", "업무용 차량 운행기록부 (34나5678 / 카니발)")
	want(t, f, "34나5678", "K5", "20.0 / 33,600")
	want(t, f, "34나5678", "L5", "개인")
	// In-progress trip: arrival and ODO after left blank, "/" kept.
	want(t, f, "56다7890", "C5", "/")
	want(t, f, "56다7890", "D5", "")
	want(t, f, "56다7890", "H5", "")
	want(t, f, "56다7890", "I5", "")
	want(t, f, "56다7890", "G5", "15260")

	// Merges and styles carried to the copied sheets.
	for _, s := range f.GetSheetList() {
		mc, _ := f.GetMergeCells(s)
		if len(mc) != 9 {
			t.Errorf("%s merges = %d, want 9", s, len(mc))
		}
	}
	s1, _ := f.GetCellStyle("12가3456", "G3")
	s3, _ := f.GetCellStyle("56다7890", "G3")
	if s1 != s3 || s1 == 0 {
		t.Errorf("header style not copied: %d vs %d", s1, s3)
	}
}

func TestWriteLogbookEmpty(t *testing.T) {
	var buf bytes.Buffer
	if err := WriteLogbook(&buf, nil, from, to); err != nil {
		t.Fatal(err)
	}
	f := save(t, "logbook_empty.xlsx", buf.Bytes())
	sh := f.GetSheetList()[0]
	want(t, f, sh, "A3", "출 발")
	want(t, f, sh, "A5", "/")
	want(t, f, sh, "F5", "")
}

func TestWritePersonal(t *testing.T) {
	var buf bytes.Buffer
	if err := WritePersonal(&buf, personalTrips, 190, from, to); err != nil {
		t.Fatal(err)
	}
	f := save(t, "personal_20261201_20261219.xlsx", buf.Bytes())

	if got := strings.Join(f.GetSheetList(), ","); got != "이하린,한서진,목록" {
		t.Fatalf("sheets = %s", got)
	}
	sh := "한서진"
	want(t, f, sh, "A1", "월간 개인경비 지출 내역서")
	want(t, f, sh, "A4", "영업1팀")
	want(t, f, sh, "B4", "한서진")
	want(t, f, sh, "R6", "190")
	// Row 10 = 12/17 (earlier), row 11 = 12/18.
	want(t, f, sh, "A10", "26/12/17")
	want(t, f, sh, "C10", "여비교통비")
	want(t, f, sh, "D10", "국내출장")
	want(t, f, sh, "E10", "가상정밀")
	want(t, f, sh, "F10", "용인 본사")
	want(t, f, sh, "G10", "오창 공장")
	want(t, f, sh, "H10", "용인 본사")
	wantRaw(t, f, sh, "I10", "128")
	wantRaw(t, f, sh, "K10", "6800")
	wantRaw(t, f, sh, "M10", "10000")
	wantRaw(t, f, sh, "Q10", "오창 검사라인 구축")
	wantRaw(t, f, sh, "R10", "출장-2612-T06")
	want(t, f, sh, "D11", "외    근") // matched to the padded dropdown item
	wantRaw(t, f, sh, "I11", "42")
	want(t, f, sh, "A12", "")

	for _, s := range []string{"한서진", "이하린"} {
		wantFormula(t, f, s, "C4", "TODAY()")
		wantFormula(t, f, s, "B10", `IF(A10="","",TEXT(A10,"aaaa"))`)
		wantFormula(t, f, s, "J10", "$R$6*I10")
		wantFormula(t, f, s, "J11", "$R$6*I11")
		wantFormula(t, f, s, "P10", "SUM(J10:O10)")
		wantFormula(t, f, s, "P80", "SUM(J80:O80)")
		wantFormula(t, f, s, "I7", "SUM(I8:I120)")
		wantFormula(t, f, s, "P7", "SUM(P8:P120)")

		dv, err := f.GetDataValidations(s)
		if err != nil {
			t.Fatal(err)
		}
		got := map[string]string{}
		for _, d := range dv {
			got[d.Sqref] = d.Formula1
		}
		for sq, src := range map[string]string{"C10:C80": "목록!$A$2:$A$8", "D10:D80": "목록!$C$2:$C$5", "E10": "목록!$E$2:$E$38", "E11:E80": "목록!$E$2:$E$37"} {
			if !strings.Contains(got[sq], src) {
				t.Errorf("%s validation %s = %q, want %s (all: %v)", s, sq, got[sq], src, got)
			}
		}
	}
	// Cached formula results written into <v> (what previews show).
	wantRaw(t, f, sh, "B10", "목요일")
	wantRaw(t, f, sh, "B11", "금요일")
	wantRaw(t, f, sh, "J10", "24320")
	wantRaw(t, f, sh, "P10", "44120")
	wantRaw(t, f, sh, "J11", "7980")
	wantRaw(t, f, sh, "P11", "9980")
	wantRaw(t, f, sh, "I7", "170")
	wantRaw(t, f, sh, "J7", "32300")
	wantRaw(t, f, sh, "P7", "54100")
	wantRaw(t, f, sh, "J12", "0")
	wantRaw(t, f, "이하린", "J10", "11400")
	// Computed values (formulas recalculated by excelize).
	if v, _ := f.CalcCellValue(sh, "J10", excelize.Options{RawCellValue: true}); v != "24320" {
		t.Errorf("J10 calc = %s, want 24320 (128*190)", v)
	}
	if v, _ := f.CalcCellValue(sh, "P10", excelize.Options{RawCellValue: true}); v != "44120" {
		t.Errorf("P10 calc = %s, want 44120", v)
	}
	if v, _ := f.CalcCellValue(sh, "I7", excelize.Options{RawCellValue: true}); v != "170" {
		t.Errorf("I7 calc = %s, want 170", v)
	}
	if v, _ := f.CalcCellValue("이하린", "J7", excelize.Options{RawCellValue: true}); v != "11400" {
		t.Errorf("이하린 J7 calc = %s, want 11400", v)
	}
}

func TestWritePersonalSingleAndEmpty(t *testing.T) {
	var buf bytes.Buffer
	if err := WritePersonal(&buf, personalTrips[:2], 180, from, to); err != nil {
		t.Fatal(err)
	}
	f := save(t, "personal_single.xlsx", buf.Bytes())
	if got := strings.Join(f.GetSheetList(), ","); got != personalSheet+",목록" {
		t.Fatalf("sheets = %s", got)
	}
	want(t, f, personalSheet, "R6", "180")
	want(t, f, personalSheet, "B4", "한서진")

	buf.Reset()
	if err := WritePersonal(&buf, nil, 190, from, to); err != nil {
		t.Fatal(err)
	}
	f = save(t, "personal_empty.xlsx", buf.Bytes())
	want(t, f, personalSheet, "A8", "날짜")
	want(t, f, personalSheet, "A10", "")
	wantFormula(t, f, personalSheet, "J10", "$R$6*I10")
}

func TestMatchListAndFuel(t *testing.T) {
	l := []string{"외    근", "국내출장", "본    사"}
	if matchList("본사", l) != "본    사" || matchList("미정", l) != "미정" || matchList("", l) != "" {
		t.Error("matchList")
	}
	if fuelText(nil, nil) != "" || fuelText(fp(46), ip(100000)) != "46.0 / 100,000" || fuelText(nil, ip(5000)) != "/ 5,000" {
		t.Errorf("fuelText: %q", fuelText(nil, ip(5000)))
	}
	if excelDate(ts("2026-01-21T23:30:00+09:00")) != 46043 {
		t.Errorf("excelDate = %d", excelDate(ts("2026-01-21T23:30:00+09:00")))
	}
}

func TestLogbookOverflow(t *testing.T) {
	var trips []LogbookTrip
	base := ts("2026-12-01T08:00:00+09:00")
	for i := 0; i < 30; i++ {
		s := base.Add(time.Duration(i) * 6 * time.Hour)
		e := s.Add(time.Hour)
		trips = append(trips, LogbookTrip{VehicleID: "V01", PlateNo: "12가3456", Model: "K5", StartedAt: s, EndedAt: &e,
			StartOdo: 1000 + i*10, EndOdo: ip(1000 + i*10 + 10), Destination: "x"})
	}
	var buf bytes.Buffer
	if err := WriteLogbook(&buf, trips, from, to); err != nil {
		t.Fatal(err)
	}
	f := save(t, "logbook_overflow.xlsx", buf.Bytes())
	want(t, f, "12가3456", "G34", "1290")
	want(t, f, "12가3456", "I34", "10")
	want(t, f, "12가3456", "K34", "/")
	s31, _ := f.GetCellStyle("12가3456", "G31")
	s34, _ := f.GetCellStyle("12가3456", "G34")
	if s31 != s34 {
		t.Errorf("overflow style %d != %d", s34, s31)
	}
}
