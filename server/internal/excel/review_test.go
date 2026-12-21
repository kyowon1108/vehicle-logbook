package excel

import (
	"bytes"
	"strconv"
	"strings"
	"testing"

	"github.com/xuri/excelize/v2"
)

func bp(b bool) *bool { return &b }

// Fictional trips: two on one car (the second starts 15km after the first
// arrived), a multi-day trip still running, a personal-car trip with costs.
var reviewTrips = []ReviewTrip{
	{ID: "T2", Kind: "corporate", VehicleID: "V01", PlateNo: "12가3456", Model: "K5", EmployeeID: "E02", EmployeeName: "이가상", Department: "영업2팀",
		StartedAt: ts("2026-12-18T14:00:00+09:00"), EndedAt: tp("2026-12-18T15:20:00+09:00"), Days: ip(1),
		DistanceKm: ip(42), GapKm: ip(15), Level: "check",
		Reasons:  []string{"직전 도착 25,058km와 출발 25,073km 사이 15km의 기록이 없습니다.", "도착 사진이 없어 도착 누적 주행거리를 직접 입력했습니다."},
		StartOdo: ip(25073), StartSource: "photo", EndOdo: ip(25115), EndSource: "manual", Origin: "본사", Destination: "본사",
		AiStart: ip(25073), Edited: bp(false), StartPhoto: true, EndPhoto: bp(false), OrganizeStatus: "done",
		StartPolicy: "conditional", ConditionalHours: 12, StartPhotoReasons: []string{"hours_passed"}},
	{ID: "T1", Kind: "corporate", VehicleID: "V01", PlateNo: "12가3456", Model: "K5", EmployeeID: "E01", EmployeeName: "김가상", Department: "영업1팀",
		ProjectName: "가상 프로젝트", StartedAt: ts("2026-12-18T08:30:00+09:00"), EndedAt: tp("2026-12-18T10:30:00+09:00"), Days: ip(1),
		DistanceKm: ip(58), GapKm: ip(0), Level: "ok", Confirmed: true,
		StartOdo: ip(25000), StartSource: "carried", EndOdo: ip(25058), EndSource: "photo", Origin: "본사", Stops: []string{"수원", "오산"}, Destination: "평택",
		RouteKm: fp(61.4),
		Fuels:   []LogbookFuel{{Liters: fp(32.5), Amount: ip(55250), Card: "corporate"}, {Liters: fp(10), Amount: ip(17000), Card: "personal"}},
		AiEnd:   ip(25058), Edited: bp(false), EndPhoto: bp(true), OrganizeStatus: "done", ConfirmedBy: "박가상", ConfirmedAt: tp("2026-12-19T09:10:00+09:00"),
		StartPolicy: "conditional", ConditionalHours: 12},
	{ID: "T3", Kind: "corporate", VehicleID: "V03", PlateNo: "56다7890", Model: "아이오닉 5", EmployeeID: "E01", EmployeeName: "김가상", Department: "영업1팀",
		StartedAt: ts("2026-12-19T11:00:00+09:00"), Level: "check", Reasons: []string{"돌아오는 날(12/19)이 지났는데 도착 기록이 없습니다."},
		StartOdo: ip(15260), StartSource: "photo", StartPhoto: true, OrganizeStatus: "in_use", StartPolicy: "always"},
	{ID: "T4", Kind: "personal", VehicleID: "V05", PlateNo: "90마1234", Model: "아반떼", EmployeeID: "E02", EmployeeName: "이가상", Department: "영업2팀",
		StartedAt: ts("2026-12-17T08:30:00+09:00"), EndedAt: tp("2026-12-18T16:40:00+09:00"), Days: ip(2),
		DistanceKm: ip(128), Level: "mismatch", Reasons: []string{"도착 25,214km가 출발 25,300km보다 작습니다."},
		StartOdo: ip(25086), StartSource: "manual", EndOdo: ip(25214), EndSource: "photo", Commute: true, OrganizeStatus: "pending",
		TollCost: 6800, ParkingCost: 3000, DailyAllowance: 10000},
}

var reviewScope = ReviewScope{From: from, To: to, Vehicles: []string{"12가3456", "56다7890", "90마1234"}, CreatedAt: ts("2026-12-19T13:00:00+09:00"),
	RatePerKm: 190, Cancelled: 1}

var wantListHeaders = []string{
	"구분", "출발 일시", "도착 일시", "운행 일수", "차종", "차량번호", "사용자", "부서",
	"주행거리", "기록 없는 구간", "판정", "판정 이유", "확인",
	"프로젝트", "출발 누적 주행거리", "출발 출처", "처음 이어받은 값", "도착 누적 주행거리", "도착 출처",
	"출발지", "들른 곳", "도착지", "용도", "방문 목적", "도로 거리",
	"주유 건수", "주유량(L)", "주유 금액", "법인카드 금액", "개인카드 금액",
	"AI가 읽은 출발", "AI가 읽은 도착", "고쳤는지", "출발 사진", "도착 사진",
	"정리 상태", "확인한 사람", "확인 시각", "마무리한 사람과 사유", "출발 사진 정책",
	"편도·왕복", "유류비", "통행료", "주차비", "일비", "휴일 근무", "기타", "경비 합계",
	"운행 ID",
}

func writeReviewFile(t *testing.T, name string, r Review) *excelize.File {
	t.Helper()
	var buf bytes.Buffer
	if err := WriteReview(&buf, r); err != nil {
		t.Fatal(err)
	}
	return save(t, name, buf.Bytes())
}

// colOf returns the column letter of a 목록 header.
func colOf(t *testing.T, header string) string {
	t.Helper()
	for i, h := range wantListHeaders {
		if h == header {
			c, _ := excelize.ColumnNumberToName(i + 1)
			return c
		}
	}
	t.Fatalf("no column %q", header)
	return ""
}

// filterRange is the auto filter range of a sheet without the $ signs.
func filterRange(f *excelize.File, sh string) string {
	for _, d := range f.GetDefinedName() {
		if d.Name == "_xlnm._FilterDatabase" && d.Scope == sh {
			return strings.ReplaceAll(d.RefersTo, "$", "")
		}
	}
	return ""
}

// padRow pads a GetRows row (trailing blanks cut) to n cells.
func padRow(r []string, n int) []string {
	out := make([]string, n)
	copy(out, r)
	return out
}

func TestWriteReview(t *testing.T) {
	f := writeReviewFile(t, "review_20261201_20261219.xlsx", Review{Trips: reviewTrips, Scope: reviewScope})
	if got := strings.Join(f.GetSheetList(), ","); got != "목록,차량별,사람별,조건" {
		t.Fatalf("sheets = %s", got)
	}
	sh := ReviewListSheet

	// Header row 2: R-42 order, 48 columns, the trip id last.
	if got := ReviewListHeaders(); strings.Join(got, "|") != strings.Join(wantListHeaders, "|") {
		t.Fatalf("headers\n got %v\nwant %v", got, wantListHeaders)
	}
	rows, err := f.GetRows(sh)
	if err != nil {
		t.Fatal(err)
	}
	if got := padRow(rows[1], len(wantListHeaders)); strings.Join(got, "|") != strings.Join(wantListHeaders, "|") {
		t.Fatalf("row 2 = %v", got)
	}
	if len(wantListHeaders) != 49 || colOf(t, "운행 ID") != "AW" || colOf(t, "판정") != "K" {
		t.Fatalf("column count/letters off")
	}

	// Frozen: two header rows and 구분 … 사용자 (A–G), R-41.
	panes, err := f.GetPanes(sh)
	if err != nil {
		t.Fatal(err)
	}
	if !panes.Freeze || panes.XSplit != 7 || panes.YSplit != 2 || panes.TopLeftCell != "H3" {
		t.Fatalf("panes = %+v", panes)
	}
	// Auto filter over the header and the four rows.
	if got := filterRange(f, sh); got != "'목록'!A2:AW6" {
		t.Fatalf("filter = %q", got)
	}

	// Sorted by plate, then start: T1, T2 (12가3456), T3 (56다7890), T4 (90마1234).
	id := colOf(t, "운행 ID")
	for i, want := range []string{"T1", "T2", "T3", "T4"} {
		wantRaw(t, f, sh, id+strconv.Itoa(3+i), want)
	}

	// Row 1: SUBTOTAL over the visible rows; ODO columns are not summed.
	km := colOf(t, "주행거리")
	wantFormula(t, f, sh, km+"1", "SUBTOTAL(109,I3:I6)")
	wantRaw(t, f, sh, km+"1", "228") // 58 + 42 + 128 (the running trip has none)
	wantRaw(t, f, sh, colOf(t, "기록 없는 구간")+"1", "15")
	wantRaw(t, f, sh, colOf(t, "주유량(L)")+"1", "42.5")
	wantRaw(t, f, sh, colOf(t, "유류비")+"1", "24320")   // 128 × 190
	wantRaw(t, f, sh, colOf(t, "경비 합계")+"1", "44120") // + 6,800 + 3,000 + 10,000
	for _, h := range []string{"출발 누적 주행거리", "도착 누적 주행거리", "처음 이어받은 값", "AI가 읽은 출발", "편도·왕복"} {
		wantFormula(t, f, sh, colOf(t, h)+"1", "")
	}
	want(t, f, sh, "A1", "합계")

	// Dates are Excel date values with a date format; numbers are numbers.
	start := colOf(t, "출발 일시") + "3"
	raw, _ := f.GetCellValue(sh, start, excelize.Options{RawCellValue: true})
	if v, err := strconv.ParseFloat(raw, 64); err != nil || v < 46000 || v > 47000 {
		t.Fatalf("start date raw = %q", raw)
	}
	want(t, f, sh, start, "2026-12-18 08:30")
	sid, _ := f.GetCellStyle(sh, start)
	if st, _ := f.GetStyle(sid); st == nil || st.CustomNumFmt == nil || *st.CustomNumFmt != "yyyy-mm-dd hh:mm" {
		t.Fatalf("start date style = %+v", st)
	}
	want(t, f, sh, colOf(t, "확인 시각")+"3", "2026-12-19 09:10")
	want(t, f, sh, colOf(t, "출발 누적 주행거리")+"3", "25,000")
	wantRaw(t, f, sh, colOf(t, "출발 누적 주행거리")+"3", "25000")
	want(t, f, sh, colOf(t, "도로 거리")+"3", "61.4")
	want(t, f, sh, colOf(t, "들른 곳")+"3", "수원, 오산")
	want(t, f, sh, colOf(t, "주유 건수")+"3", "2")
	want(t, f, sh, colOf(t, "법인카드 금액")+"3", "55,250")
	want(t, f, sh, colOf(t, "개인카드 금액")+"3", "17,000")
	want(t, f, sh, colOf(t, "출발 출처")+"3", "이어받음")
	want(t, f, sh, colOf(t, "정리 상태")+"3", "정리 끝")
	want(t, f, sh, colOf(t, "확인")+"3", "확인 완료")
	want(t, f, sh, colOf(t, "출발 사진 정책")+"4", "조건부 12시간 · 걸린 조건: 직전 도착 뒤 시간 지남")

	// The judgement is written as text; colour only repeats it.
	judge := colOf(t, "판정")
	want(t, f, sh, judge+"3", "정상")
	want(t, f, sh, judge+"4", "확인 필요")
	want(t, f, sh, judge+"6", "불일치")
	sid, _ = f.GetCellStyle(sh, judge+"4")
	if st, _ := f.GetStyle(sid); st == nil || st.Font == nil || st.Font.Color != colorCheckText {
		t.Fatalf("check style = %+v", st)
	}
	reason := colOf(t, "판정 이유")
	want(t, f, sh, reason+"4", strings.Join(reviewTrips[0].Reasons, "\n"))
	sid, _ = f.GetCellStyle(sh, reason+"4")
	if st, _ := f.GetStyle(sid); st == nil || st.Alignment == nil || !st.Alignment.WrapText {
		t.Fatalf("reason not wrapped: %+v", st)
	}

	// Running trip: arrival cells blank, not 0.
	for _, h := range []string{"도착 일시", "운행 일수", "주행거리", "도착 누적 주행거리", "도착 출처", "도착 사진", "기록 없는 구간", "주유 건수"} {
		want(t, f, sh, colOf(t, h)+"5", "")
	}
	want(t, f, sh, colOf(t, "정리 상태")+"5", "운행 중")
	// Corporate rows leave the personal-expense columns blank.
	for _, h := range []string{"유류비", "통행료", "경비 합계"} {
		want(t, f, sh, colOf(t, h)+"3", "")
	}
	want(t, f, sh, colOf(t, "용도")+"6", "출퇴근")
	want(t, f, sh, colOf(t, "휴일 근무")+"6", "")
	want(t, f, sh, colOf(t, "운행 일수")+"6", "2")

	// Preview head = the file's first rows, cell for cell.
	pv := PreviewReview(Review{Trips: reviewTrips, Scope: reviewScope}, 5)
	if len(pv.Head.Rows) != 4 || pv.Head.Sheet != sh {
		t.Fatalf("head rows = %d", len(pv.Head.Rows))
	}
	for i, hr := range pv.Head.Rows {
		got := padRow(rows[2+i], len(wantListHeaders))
		for k := range hr {
			if hr[k] != got[k] {
				t.Errorf("head[%d] %s = %q, file %q", i, wantListHeaders[k], hr[k], got[k])
			}
		}
	}
	if pv.Sheets[0].Rows != 4 || pv.Sheets[1].Rows != 3 || pv.Sheets[2].Rows != 2 {
		t.Fatalf("preview sheets = %+v", pv.Sheets)
	}

	// 차량별 / 사람별: totals in row 1 equal the 목록 totals.
	vs := ReviewVehicleSheet
	want(t, f, vs, "B2", "차량번호")
	want(t, f, vs, "B3", "12가3456")
	wantRaw(t, f, vs, "D3", "2") // 운행 건수
	wantRaw(t, f, vs, "E3", "100")
	wantRaw(t, f, vs, "I3", "15") // 기록 없는 구간 합계
	wantRaw(t, f, vs, "R3", "25000")
	wantRaw(t, f, vs, "S3", "25115")
	wantFormula(t, f, vs, "E1", "SUBTOTAL(109,E3:E5)")
	wantRaw(t, f, vs, "E1", "228")
	wantRaw(t, f, vs, "D1", "4")
	wantRaw(t, f, vs, "I1", "15")
	wantRaw(t, f, vs, "H5", "0") // 개인차량, all commute: 업무 비율 0
	wantRaw(t, f, vs, "H1", "43.9")
	wantFormula(t, f, vs, "H1", `IF(E1=0,"",ROUND(F1/E1*100,1))`)
	if p, _ := f.GetPanes(vs); !p.Freeze || p.YSplit != 2 {
		t.Fatalf("vehicle panes = %+v", p)
	}
	ps := ReviewPeopleSheet
	want(t, f, ps, "A3", "김가상")
	want(t, f, ps, "A4", "이가상")
	wantRaw(t, f, ps, "E1", "228")
	wantRaw(t, f, ps, "H4", "44120") // 개인차량 경비 합계
	want(t, f, ps, "H3", "")         // no personal trips
	wantRaw(t, f, ps, "I4", "1")     // 정리 전

	// 조건.
	cs := ReviewScopeSheet
	scope, _ := f.GetRows(cs)
	text := ""
	for _, r := range scope {
		text += strings.Join(r, "=") + "\n"
	}
	for _, s := range []string{"양식=검토용 목록", "기간=2026-12-01 ~ 2026-12-19", "기간 기준=출발일", "차량=12가3456, 56다7890, 90마1234",
		"사람=전체", "부서=전체", "확인 상태=전체(확인 안 된 운행 포함)", "만든 시각=2026-12-19 13:00", "들어간 운행(건)=4",
		"넣지 않은 운행=취소한 운행 1건", "그중 끝나지 않은 운행=1건"} {
		if !strings.Contains(text, s) {
			t.Errorf("조건 lacks %q:\n%s", s, text)
		}
	}
	if pv.Sheets[3].Rows != len(scope)-1 {
		t.Errorf("조건 rows: preview %d, file %d", pv.Sheets[3].Rows, len(scope)-1)
	}
}

func TestWriteReviewEmpty(t *testing.T) {
	f := writeReviewFile(t, "review_empty.xlsx", Review{Scope: ReviewScope{From: from, To: to, ConfirmedOnly: true, CreatedAt: from, RatePerKm: 190}})
	if got := strings.Join(f.GetSheetList(), ","); got != "목록,차량별,사람별,조건" {
		t.Fatalf("sheets = %s", got)
	}
	rows, _ := f.GetRows(ReviewListSheet)
	if len(rows) != 2 {
		t.Fatalf("rows = %d", len(rows))
	}
	if got := filterRange(f, ReviewListSheet); got != "'목록'!A2:AW2" {
		t.Fatalf("filter = %q", got)
	}
	wantFormula(t, f, ReviewListSheet, "I1", "SUBTOTAL(109,I3:I3)")
	wantRaw(t, f, ReviewListSheet, "I1", "0")
	scope, _ := f.GetRows(ReviewScopeSheet)
	found := false
	for _, r := range scope {
		found = found || (len(r) > 1 && r[0] == "확인 상태" && r[1] == "확인 완료만")
	}
	if !found {
		t.Errorf("조건 without 확인 완료만: %v", scope)
	}
	pv := PreviewReview(Review{}, 5)
	if pv.Head.Rows == nil || len(pv.Head.Rows) != 0 || pv.Sheets[0].Rows != 0 {
		t.Fatalf("empty preview = %+v", pv)
	}
}

// The logbook preview shows the first sheet's rows as the file has them.
func TestPreviewLogbookMatchesFile(t *testing.T) {
	var buf bytes.Buffer
	if err := WriteLogbook(&buf, logbookTrips, from, to); err != nil {
		t.Fatal(err)
	}
	f := save(t, "logbook_preview.xlsx", buf.Bytes())
	pv := PreviewLogbook(logbookTrips, 5)
	var names []string
	total := 0
	for _, s := range pv.Sheets {
		names = append(names, s.Name)
		total += s.Rows
	}
	if strings.Join(names, ",") != strings.Join(f.GetSheetList(), ",") || total != len(logbookTrips) {
		t.Fatalf("sheets %v (%d rows) vs %v", names, total, f.GetSheetList())
	}
	rows, _ := f.GetRows(pv.Head.Sheet)
	if len(pv.Head.Rows) != 2 {
		t.Fatalf("head rows = %d", len(pv.Head.Rows))
	}
	for i, hr := range pv.Head.Rows {
		got := padRow(rows[4+i], len(hr))
		if strings.Join(got, "|") != strings.Join(hr, "|") {
			t.Errorf("row %d: preview %q, file %q", 5+i, hr, got)
		}
	}
	empty := PreviewLogbook(nil, 5)
	if len(empty.Sheets) != 1 || empty.Sheets[0].Name != "운행기록부" || empty.Sheets[0].Rows != 0 || len(empty.Head.Rows) != 0 {
		t.Fatalf("empty logbook preview = %+v", empty)
	}

	pp := PreviewPersonal(personalTrips, 190, 5)
	if len(pp.Sheets) != 2 || pp.Sheets[0].Name != "이하린" || pp.Head.Rows[0][3] != "외    근" || pp.Head.Rows[0][9] != "11,400" {
		t.Fatalf("personal preview = %+v", pp)
	}
}
