package excel

// Checks for the review-list fixes of the code review
// (docs/plan/review/code-review-antigravity.md §4): liters summed as the list
// shows them, a person's latest department, the blank expense, sheet names
// within 31 characters, the 조건 sheet's print setup, and the logbook row
// height with empty fuel entries.

import (
	"bytes"
	"strconv"
	"testing"

	"github.com/xuri/excelize/v2"
)

// rowWith is the 1-based row of sh whose column col (0-based) reads v.
func rowWith(t *testing.T, f *excelize.File, sh string, col int, v string) int {
	t.Helper()
	rows, err := f.GetRows(sh)
	if err != nil {
		t.Fatal(err)
	}
	for i, r := range rows {
		if len(r) > col && r[col] == v {
			return i + 1
		}
	}
	t.Fatalf("%s: no row with %q", sh, v)
	return 0
}

func TestReviewSumsMatchList(t *testing.T) {
	trips := []ReviewTrip{
		{ID: "T1", Kind: "corporate", VehicleID: "V01", PlateNo: "12가3456", Model: "K5", EmployeeID: "E01", EmployeeName: "김가상", Department: "이전팀",
			StartedAt: ts("2026-12-18T09:00:00+09:00"), EndedAt: tp("2026-12-18T10:00:00+09:00"), Days: ip(1), DistanceKm: ip(10), Level: "ok",
			Fuels: []LogbookFuel{{Liters: fp(10.114), Amount: ip(17000), Card: "corporate"}}},
		{ID: "T2", Kind: "corporate", VehicleID: "V01", PlateNo: "12가3456", Model: "K5", EmployeeID: "E02", EmployeeName: "이가상", Department: "영업2팀",
			StartedAt: ts("2026-12-18T11:00:00+09:00"), EndedAt: tp("2026-12-18T12:00:00+09:00"), Days: ip(1), DistanceKm: ip(12), Level: "ok",
			Fuels: []LogbookFuel{{Liters: fp(10.114), Amount: ip(17000), Card: "corporate"}}},
		// E01 drove a later trip on a car that sorts after: the new department.
		{ID: "T3", Kind: "corporate", VehicleID: "V03", PlateNo: "56다7890", Model: "아이오닉 5", EmployeeID: "E01", EmployeeName: "김가상", Department: "새팀",
			StartedAt: ts("2026-12-19T09:00:00+09:00"), EndedAt: tp("2026-12-19T10:00:00+09:00"), Days: ip(1), DistanceKm: ip(5), Level: "ok"},
		// A personal trip with no distance and no cost: blank expense.
		{ID: "T4", Kind: "personal", VehicleID: "V05", PlateNo: "90마1234", Model: "아반떼", EmployeeID: "E03", EmployeeName: "박가상", Department: "영업3팀",
			StartedAt: ts("2026-12-17T09:00:00+09:00"), EndedAt: tp("2026-12-17T10:00:00+09:00"), Days: ip(1), Level: "check"},
	}
	f := writeReviewFile(t, "review_sums.xlsx", Review{Trips: trips, Scope: reviewScope})

	// Liters: each trip rounded as the list shows it (10.11 + 10.11), not
	// the raw sum rounded once (20.228 → 20.23).
	lc := colOf(t, "주유량(L)")
	for _, id := range []string{"T1", "T2"} {
		r := rowWith(t, f, ReviewListSheet, len(wantListHeaders)-1, id)
		wantRaw(t, f, ReviewListSheet, lc+strconv.Itoa(r), "10.11")
	}
	vr := rowWith(t, f, ReviewVehicleSheet, 1, "12가3456")
	wantRaw(t, f, ReviewVehicleSheet, "K"+strconv.Itoa(vr), "20.22")

	// 사람별: the latest trip's department; blank expense when no trip has one.
	pr := rowWith(t, f, ReviewPeopleSheet, 0, "김가상")
	want(t, f, ReviewPeopleSheet, "B"+strconv.Itoa(pr), "새팀")
	pr = rowWith(t, f, ReviewPeopleSheet, 0, "박가상")
	want(t, f, ReviewPeopleSheet, "D"+strconv.Itoa(pr), "1")
	wantRaw(t, f, ReviewPeopleSheet, "H"+strconv.Itoa(pr), "")
	want(t, f, ReviewListSheet, colOf(t, "경비 합계")+strconv.Itoa(rowWith(t, f, ReviewListSheet, len(wantListHeaders)-1, "T4")), "")

	// 조건 prints like the other sheets: landscape, one page wide, header repeated.
	pl, err := f.GetPageLayout(ReviewScopeSheet)
	if err != nil {
		t.Fatal(err)
	}
	if pl.Orientation == nil || *pl.Orientation != "landscape" || pl.FitToWidth == nil || *pl.FitToWidth != 1 {
		t.Fatalf("조건 page layout %+v", pl)
	}
	found := false
	for _, dn := range f.GetDefinedName() {
		if dn.Name == "_xlnm.Print_Titles" && dn.Scope == ReviewScopeSheet && dn.RefersTo == "'조건'!$1:$1" {
			found = true
		}
	}
	if !found {
		t.Fatalf("조건 print titles: %+v", f.GetDefinedName())
	}
}

// Worksheet names stay within Excel's 31 characters even past nine repeats.
func TestSheetNamesWithinLimit(t *testing.T) {
	long := "가나다라마바사아자차카타파하가나다라마바사아자차카타파하가나다" // 31 characters
	labels := make([]string, 12)
	for i := range labels {
		labels[i] = long
	}
	names := sheetNames(labels, "시트")
	seen := map[string]bool{}
	for _, n := range names {
		if l := len([]rune(n)); l > 31 {
			t.Fatalf("%q is %d characters", n, l)
		}
		if seen[n] {
			t.Fatalf("repeated %q", n)
		}
		seen[n] = true
	}
	if names[11] != string([]rune(long)[:27])+"(12)" || names[0] != string([]rune(long)[:28]) {
		t.Fatalf("names %v", names)
	}
}

// Empty fuel entries write nothing in K·L, so they do not make the logbook
// row taller; two real entries do.
func TestLogbookEmptyFuelsKeepRowHeight(t *testing.T) {
	trip := func(name string, fuels []LogbookFuel) LogbookTrip {
		return LogbookTrip{VehicleID: "V01", PlateNo: "12가3456", Model: "K5", Department: "영업1팀", EmployeeName: name,
			StartedAt: ts("2026-12-18T08:30:00+09:00"), EndedAt: tp("2026-12-18T10:30:00+09:00"),
			StartOdo: 25000, EndOdo: ip(25058), DistanceKm: ip(58), Destination: "가상 사업장", Fuels: fuels}
	}
	trips := []LogbookTrip{
		trip("김가상", nil),
		trip("이가상", []LogbookFuel{{}, {}}),
		trip("박가상", []LogbookFuel{{Liters: fp(10), Amount: ip(17000), Card: "corporate"}, {Liters: fp(5), Amount: ip(8500), Card: "personal"}}),
	}
	trips[1].StartedAt, trips[2].StartedAt = ts("2026-12-18T11:00:00+09:00"), ts("2026-12-18T13:00:00+09:00")
	heights := func(name string, trips []LogbookTrip) (float64, float64) {
		var buf bytes.Buffer
		if err := WriteLogbook(&buf, trips, from, to); err != nil {
			t.Fatal(err)
		}
		f := save(t, name, buf.Bytes())
		h6, _ := f.GetRowHeight("12가3456", 6)
		h7, _ := f.GetRowHeight("12가3456", 7)
		return h6, h7
	}
	h6, h7 := heights("logbook_empty_fuels.xlsx", trips)
	plain := append([]LogbookTrip(nil), trips...)
	plain[1].Fuels, plain[2].Fuels = nil, nil
	b6, b7 := heights("logbook_no_fuels.xlsx", plain)
	if h6 != b6 || h7 != 2*b7 {
		t.Fatalf("row 6 %v (no fuel %v), row 7 %v (no fuel %v)", h6, b6, h7, b7)
	}
}
