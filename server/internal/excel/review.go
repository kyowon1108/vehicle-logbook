package excel

// 검토용 목록 (FR-153, docs/plan/05-functions.md 1.1). Unlike the two company
// forms this file is not a template: it is built from scratch with four
// sheets 목록, 차량별, 사람별, 조건. Column order follows R-41~R-43
// (docs/plan/review/mockup-review-response.md).

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"
)

// Sheet names of the review file, in order.
const (
	ReviewListSheet    = "목록"
	ReviewVehicleSheet = "차량별"
	ReviewPeopleSheet  = "사람별"
	ReviewScopeSheet   = "조건"
)

const (
	// reviewFirstRow: row 1 holds the totals, row 2 the header (목록, 차량별, 사람별).
	reviewFirstRow = 3
	// reviewListFrozenCols: 구분 … 사용자 stay on screen when scrolling right (R-41).
	reviewListFrozenCols = 7
)

// ReviewTrip is one row of the 목록 sheet: one trip, finished or not.
// Pointers are nil when the value does not exist; such cells stay blank.
type ReviewTrip struct {
	ID        string
	Kind      string // corporate | personal
	VehicleID string
	PlateNo   string
	Model     string

	EmployeeID   string
	EmployeeName string
	Department   string
	ProjectName  string

	StartedAt time.Time
	EndedAt   *time.Time // nil = still running
	Days      *int       // POL-204 trip days; nil while running

	DistanceKm *int
	// GapKm is this start minus the arrival value of the same vehicle's
	// previous trip (the one that arrived latest before this start). nil when
	// there is no previous value to compare with.
	GapKm *int

	Level     string   // ok | check | mismatch
	Reasons   []string // judgement reasons, most severe first (as on screen)
	Confirmed bool

	StartOdo        *int
	StartSource     string // carried | photo | manual | route
	StartOdoCarried *int
	EndOdo          *int
	EndSource       string // photo | manual | next_start | admin | ""

	Origin      string
	Stops       []string
	Destination string
	Commute     bool
	Purpose     string // 방문 목적 (older trips: the memo)
	RouteKm     *float64

	Fuels []LogbookFuel

	AiStart    *int
	AiEnd      *int
	Edited     *bool // nil = no AI reading to compare with
	StartPhoto bool
	EndPhoto   *bool // nil while running

	OrganizeStatus string // in_use | pending | done
	ConfirmedBy    string // name
	ConfirmedAt    *time.Time

	// Who closed a trip that had no arrival (DR-302).
	ClosedBySource    string // next_start | admin | ""
	ClosedByName      string
	ClosedReason      string
	ClosingCancelled  bool   // the next trip that closed this one was cancelled
	StartPolicy       string // always | conditional | minimal; "" = not applicable (personal)
	ConditionalHours  int
	StartPhotoReasons []string // POL-201 condition codes the start ran into

	// RoundTrip is set for a personal trip entered as a route distance
	// (POL-206): 편도·왕복 column. nil = not known (blank).
	RoundTrip *bool

	// Personal-car expenses (kind personal only).
	TollCost       int
	ParkingCost    int
	DailyAllowance int
	HolidayPay     int
	EtcCost        int
}

// ReviewScope is what the 조건 sheet records about how the file was made.
type ReviewScope struct {
	From, To      time.Time
	Kind          string   // "" = both kinds
	Vehicles      []string // labels of the chosen vehicles; empty = all
	People        []string
	Departments   []string
	ConfirmedOnly bool
	CreatedAt     time.Time
	RatePerKm     int // settings.fuelRatePerKm, for personal-car fuel cost
	Cancelled     int // cancelled trips in the range, never in the file
}

// Review is the whole review file.
type Review struct {
	Trips []ReviewTrip
	Scope ReviewScope
}

// WriteReview writes 검토용 목록 (.xlsx) to w.
func WriteReview(w io.Writer, r Review) error {
	trips := reviewRows(r.Trips)
	f := excelize.NewFile()
	defer f.Close()
	if err := f.SetDefaultFont("맑은 고딕"); err != nil {
		return err
	}
	if err := f.SetSheetName("Sheet1", ReviewListSheet); err != nil {
		return err
	}
	for _, sh := range []string{ReviewVehicleSheet, ReviewPeopleSheet, ReviewScopeSheet} {
		if _, err := f.NewSheet(sh); err != nil {
			return err
		}
	}
	f.SetActiveSheet(0)
	st := &styler{f: f, ids: map[styleKey]int{}}
	cache := map[string]map[string]cachedVal{}

	rate := r.Scope.RatePerKm
	listCols := reviewListColumns(rate)
	if err := writeTable(f, st, ReviewListSheet, listCols, trips, reviewListFrozenCols, cache); err != nil {
		return err
	}
	if err := writeTable(f, st, ReviewVehicleSheet, vehicleColumns, vehicleSums(trips, rate), 2, cache); err != nil {
		return err
	}
	if err := writeTable(f, st, ReviewPeopleSheet, peopleColumns, peopleSums(trips, rate), 2, cache); err != nil {
		return err
	}
	if err := writeScope(f, st, scopeLines(r.Scope, trips)); err != nil {
		return err
	}
	if err := f.SetCalcProps(&excelize.CalcPropsOptions{FullCalcOnLoad: boolPtr(true)}); err != nil {
		return err
	}

	var buf bytes.Buffer
	if _, err := f.WriteTo(&buf); err != nil {
		return err
	}
	parts, err := sheetParts(buf.Bytes())
	if err != nil {
		return err
	}
	sc := sheetCache{}
	for sh, cells := range cache {
		sc[parts[sh]] = cells
	}
	out, err := patchCachedValues(buf.Bytes(), sc)
	if err != nil {
		return err
	}
	_, err = w.Write(out)
	return err
}

// reviewRows returns the trips in 목록 order: plate number, then start time
// (05-functions 1.1: adjacent rows show the arrival and the next start).
func reviewRows(in []ReviewTrip) []ReviewTrip {
	out := append([]ReviewTrip{}, in...)
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.PlateNo != b.PlateNo {
			return a.PlateNo < b.PlateNo
		}
		if !a.StartedAt.Equal(b.StartedAt) {
			return a.StartedAt.Before(b.StartedAt)
		}
		return a.ID < b.ID
	})
	return out
}

// ---------- cells and columns ----------

type cellKind uint8

const (
	cellBlank cellKind = iota
	cellText
	cellNum
	cellDate
)

// cell is one typed value: the writer stores numbers and dates as Excel
// values; the preview shows the same value as text (display).
type cell struct {
	kind cellKind
	s    string
	n    float64
	t    time.Time
}

func txt(s string) cell {
	if strings.TrimSpace(s) == "" {
		return cell{}
	}
	return cell{kind: cellText, s: s}
}
func num(n int) cell      { return cell{kind: cellNum, n: float64(n)} }
func flt(f float64) cell  { return cell{kind: cellNum, n: f} }
func dt(t time.Time) cell { return cell{kind: cellDate, t: t} }

func numP(p *int) cell {
	if p == nil {
		return cell{}
	}
	return num(*p)
}

func fltP(p *float64) cell {
	if p == nil {
		return cell{}
	}
	return flt(*p)
}

func dtP(p *time.Time) cell {
	if p == nil {
		return cell{}
	}
	return dt(*p)
}

// numNZ is a number, or blank for 0 (an amount nobody entered).
func numNZ(n int) cell {
	if n == 0 {
		return cell{}
	}
	return num(n)
}

type numFmt uint8

const (
	fmtText     numFmt = iota
	fmtInt             // #,##0
	fmtDec1            // #,##0.0
	fmtDays            // 0
	fmtDateTime        // yyyy-mm-dd hh:mm
)

func (c cell) display(f numFmt) string {
	switch c.kind {
	case cellText:
		return c.s
	case cellNum:
		switch f {
		case fmtDec1:
			return decimal1(c.n)
		case fmtDays:
			return strconv.FormatFloat(c.n, 'f', 0, 64)
		}
		return commas(int(roundHalf(c.n)))
	case cellDate:
		return c.t.In(kst).Format("2006-01-02 15:04")
	}
	return ""
}

func roundHalf(f float64) float64 {
	if f < 0 {
		return -roundHalf(-f)
	}
	return float64(int64(f + 0.5))
}

// round2 rounds to two decimals, half away from zero (liters).
func round2(f float64) float64 { return float64(int64(roundHalf(f*100))) / 100 }

// decimal1 formats like "#,##0.0": 1,234.5
func decimal1(f float64) string {
	tenths := int64(roundHalf(f * 10))
	neg := tenths < 0
	if neg {
		tenths = -tenths
	}
	s := commas(int(tenths/10)) + "." + strconv.FormatInt(tenths%10, 10)
	if neg {
		return "-" + s
	}
	return s
}

// tone marks a cell coloured by meaning (the text always says it too).
type tone uint8

const (
	toneNone tone = iota
	toneCheck
	toneMismatch
)

// column is one column of a table sheet. Row 1 gets SUBTOTAL(109,…) when
// sum is set, or numerator ÷ denominator × 100 of two other columns' totals
// when ratio names their headers.
type column[T any] struct {
	header string
	width  float64
	format numFmt
	sum    bool
	ratio  [2]string
	wrap   bool
	value  func(T) cell
	tone   func(T) tone
}

// ---------- 목록 ----------

func reviewListColumns(rate int) []column[ReviewTrip] {
	return []column[ReviewTrip]{
		// 식별 (R-42)
		{header: "구분", width: 9, value: func(t ReviewTrip) cell { return txt(kindLabel(t.Kind)) }},
		{header: "출발 일시", width: 17, format: fmtDateTime, value: func(t ReviewTrip) cell { return dt(t.StartedAt) }},
		{header: "도착 일시", width: 17, format: fmtDateTime, value: func(t ReviewTrip) cell { return dtP(t.EndedAt) }},
		{header: "운행 일수", width: 7, format: fmtDays, value: func(t ReviewTrip) cell { return numP(t.Days) }},
		{header: "차종", width: 11, value: func(t ReviewTrip) cell { return txt(t.Model) }},
		{header: "차량번호", width: 11, value: func(t ReviewTrip) cell { return txt(t.PlateNo) }},
		{header: "사용자", width: 9, value: func(t ReviewTrip) cell { return txt(t.EmployeeName) }},
		{header: "부서", width: 12, value: func(t ReviewTrip) cell { return txt(t.Department) }},
		// 거리와 판정 (R-42)
		{header: "주행거리", width: 9, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return numNonNegP(t.DistanceKm) }},
		{header: "기록 없는 구간", width: 9, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return numP(t.GapKm) }},
		{header: "판정", width: 9, value: func(t ReviewTrip) cell { return txt(levelLabel(t.Level)) }, tone: func(t ReviewTrip) tone { return levelTone(t.Level) }},
		{header: "판정 이유", width: 48, wrap: true, value: func(t ReviewTrip) cell { return txt(strings.Join(t.Reasons, "\n")) }},
		{header: "확인", width: 9, value: func(t ReviewTrip) cell { return txt(confirmLabel(t.Confirmed)) }},
		// 차량·사람의 나머지
		{header: "프로젝트", width: 16, value: func(t ReviewTrip) cell { return txt(t.ProjectName) }},
		// 누적 주행거리
		{header: "출발 누적 주행거리", width: 11, format: fmtInt, value: func(t ReviewTrip) cell { return numP(t.StartOdo) }},
		{header: "출발 출처", width: 10, value: func(t ReviewTrip) cell { return txt(startSourceLabel(t.StartSource)) }},
		{header: "처음 이어받은 값", width: 11, format: fmtInt, value: func(t ReviewTrip) cell { return numP(t.StartOdoCarried) }},
		{header: "도착 누적 주행거리", width: 11, format: fmtInt, value: func(t ReviewTrip) cell { return numP(t.EndOdo) }},
		{header: "도착 출처", width: 15, value: func(t ReviewTrip) cell { return txt(endSourceLabel(t.EndSource)) }},
		// 장소·용도
		{header: "출발지", width: 14, value: func(t ReviewTrip) cell { return txt(t.Origin) }},
		{header: "들른 곳", width: 24, wrap: true, value: func(t ReviewTrip) cell { return txt(strings.Join(t.Stops, ", ")) }},
		{header: "도착지", width: 14, value: func(t ReviewTrip) cell { return txt(t.Destination) }},
		{header: "용도", width: 7, value: func(t ReviewTrip) cell { return txt(usageLabel(t.Commute)) }},
		{header: "방문 목적", width: 16, wrap: true, value: func(t ReviewTrip) cell { return txt(t.Purpose) }},
		{header: "도로 거리", width: 9, format: fmtDec1, value: func(t ReviewTrip) cell { return fltP(t.RouteKm) }},
		// 주유
		{header: "주유 건수", width: 7, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return fuelOf(t).count }},
		{header: "주유량(L)", width: 9, format: fmtDec1, sum: true, value: func(t ReviewTrip) cell { return fuelOf(t).liters }},
		{header: "주유 금액", width: 10, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return fuelOf(t).amount }},
		{header: "법인카드 금액", width: 10, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return fuelOf(t).corporate }},
		{header: "개인카드 금액", width: 10, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return fuelOf(t).personal }},
		// AI 판독
		{header: "AI가 읽은 출발", width: 11, format: fmtInt, value: func(t ReviewTrip) cell { return numP(t.AiStart) }},
		{header: "AI가 읽은 도착", width: 11, format: fmtInt, value: func(t ReviewTrip) cell { return numP(t.AiEnd) }},
		{header: "고쳤는지", width: 7, value: func(t ReviewTrip) cell { return txt(yesNo(t.Edited, "예", "아니오")) }},
		{header: "출발 사진", width: 7, value: func(t ReviewTrip) cell { return txt(yesNo(&t.StartPhoto, "있음", "없음")) }},
		{header: "도착 사진", width: 7, value: func(t ReviewTrip) cell { return txt(yesNo(t.EndPhoto, "있음", "없음")) }},
		// 판정·확인의 나머지
		{header: "정리 상태", width: 9, value: func(t ReviewTrip) cell { return txt(organizeLabel(t.OrganizeStatus)) }},
		{header: "확인한 사람", width: 9, value: func(t ReviewTrip) cell { return txt(t.ConfirmedBy) }},
		{header: "확인 시각", width: 17, format: fmtDateTime, value: func(t ReviewTrip) cell { return dtP(t.ConfirmedAt) }},
		{header: "마무리한 사람과 사유", width: 26, wrap: true, value: func(t ReviewTrip) cell { return txt(closedLabel(t)) }},
		{header: "출발 사진 정책", width: 22, wrap: true, value: func(t ReviewTrip) cell { return txt(policyLabel(t)) }},
		// 개인차량 경비 (R-43: the rightmost group)
		{header: "편도·왕복", width: 8, value: func(t ReviewTrip) cell { return txt(roundTripLabel(t)) }},
		{header: "유류비", width: 10, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return expenseOf(t, rate).fuel }},
		{header: "통행료", width: 9, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return personalOnly(t, t.TollCost) }},
		{header: "주차비", width: 9, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return personalOnly(t, t.ParkingCost) }},
		{header: "일비", width: 9, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return personalOnly(t, t.DailyAllowance) }},
		{header: "휴일 근무", width: 9, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return personalOnly(t, t.HolidayPay) }},
		{header: "기타", width: 9, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return personalOnly(t, t.EtcCost) }},
		{header: "경비 합계", width: 10, format: fmtInt, sum: true, value: func(t ReviewTrip) cell { return expenseOf(t, rate).total }},
		// R-42: the trip id goes last.
		{header: "운행 ID", width: 14, value: func(t ReviewTrip) cell { return txt(t.ID) }},
	}
}

// ReviewListHeaders is the header row of the 목록 sheet, left to right.
func ReviewListHeaders() []string {
	cols := reviewListColumns(0)
	out := make([]string, len(cols))
	for i, c := range cols {
		out[i] = c.header
	}
	return out
}

type fuelCells struct{ count, liters, amount, corporate, personal cell }

func fuelOf(t ReviewTrip) fuelCells {
	if len(t.Fuels) == 0 {
		return fuelCells{}
	}
	var liters float64
	var amount, corp, pers int
	hasL, hasA, hasC, hasP := false, false, false, false
	for _, f := range t.Fuels {
		if f.Liters != nil {
			liters += *f.Liters
			hasL = true
		}
		if f.Amount != nil {
			amount += *f.Amount
			hasA = true
			if f.Card == "personal" {
				pers += *f.Amount
				hasP = true
			} else if f.Card == "corporate" {
				corp += *f.Amount
				hasC = true
			}
		}
	}
	out := fuelCells{count: num(len(t.Fuels))}
	if hasL {
		out.liters = flt(round2(liters))
	}
	if hasA {
		out.amount = num(amount)
	}
	if hasC {
		out.corporate = num(corp)
	}
	if hasP {
		out.personal = num(pers)
	}
	return out
}

type expenseCells struct{ fuel, total cell }

func nonNegDist(p *int) (int, bool) {
	if p == nil {
		return 0, false
	}
	if *p < 0 {
		return 0, true
	}
	return *p, true
}

func numNonNegP(p *int) cell {
	d, ok := nonNegDist(p)
	if !ok {
		return cell{}
	}
	return num(d)
}

// expenseOf: personal trips only. 유류비 = 주행거리 × 단가 (POL-206: computed
// when the file is made, never stored); 경비 합계 adds the other costs.
func expenseOf(t ReviewTrip, rate int) expenseCells {
	if t.Kind != "personal" {
		return expenseCells{}
	}
	costs := t.TollCost + t.ParkingCost + t.DailyAllowance + t.HolidayPay + t.EtcCost
	var out expenseCells
	fuel := 0
	if d, ok := nonNegDist(t.DistanceKm); ok {
		fuel = d * rate
		out.fuel = num(fuel)
	}
	if t.DistanceKm != nil || costs != 0 {
		out.total = num(fuel + costs)
	}
	return out
}

func personalOnly(t ReviewTrip, n int) cell {
	if t.Kind != "personal" {
		return cell{}
	}
	return numNZ(n)
}

func kindLabel(k string) string {
	switch k {
	case "corporate":
		return "법인차량"
	case "personal":
		return "개인차량"
	}
	return k
}

func levelLabel(l string) string {
	switch l {
	case "check":
		return "확인 필요"
	case "mismatch":
		return "불일치"
	}
	return "정상"
}

func levelTone(l string) tone {
	switch l {
	case "check":
		return toneCheck
	case "mismatch":
		return toneMismatch
	}
	return toneNone
}

func confirmLabel(ok bool) string {
	if ok {
		return "확인 완료"
	}
	return "미확인"
}

func startSourceLabel(s string) string {
	switch s {
	case "carried":
		return "이어받음"
	case "photo":
		return "사진"
	case "manual":
		return "직접 입력"
	case "route":
		return "구간 거리"
	}
	return s
}

func endSourceLabel(s string) string {
	switch s {
	case "photo":
		return "사진"
	case "manual":
		return "직접 입력"
	case "next_start":
		return "다음 운행 출발값"
	case "admin":
		return "담당자"
	case "route":
		return "구간 거리"
	}
	return s
}

// roundTripLabel is 편도 or 왕복 for a personal route-distance trip, blank
// otherwise (corporate rows, and personal trips recorded with the odometer).
func roundTripLabel(t ReviewTrip) string {
	if t.Kind != "personal" || t.RoundTrip == nil {
		return ""
	}
	if *t.RoundTrip {
		return "왕복"
	}
	return "편도"
}

func usageLabel(commute bool) string {
	if commute {
		return "출퇴근"
	}
	return "업무"
}

func organizeLabel(s string) string {
	switch s {
	case "in_use":
		return "운행 중"
	case "pending":
		return "정리 전"
	case "done":
		return "정리 끝"
	}
	return s
}

func yesNo(p *bool, yes, no string) string {
	if p == nil {
		return ""
	}
	if *p {
		return yes
	}
	return no
}

// closedLabel: "{이름} · 다음 운행 출발값으로 닫음" or "{이름} · 담당자가 닫음 · {사유}".
func closedLabel(t ReviewTrip) string {
	var parts []string
	if t.ClosedByName != "" {
		parts = append(parts, t.ClosedByName)
	}
	switch t.ClosedBySource {
	case "next_start":
		s := "다음 운행 출발값으로 닫음"
		if t.ClosingCancelled {
			s += "(근거 운행 취소됨)"
		}
		parts = append(parts, s)
	case "admin":
		parts = append(parts, "담당자가 닫음")
		if r := strings.TrimSpace(t.ClosedReason); r != "" {
			parts = append(parts, "사유: "+r)
		}
	default:
		return ""
	}
	return strings.Join(parts, " · ")
}

var conditionLabels = map[string]string{
	"always":                 "항상",
	"no_history":             "이전 기록 없음",
	"prev_open":              "앞 운행이 열려 있음",
	"prev_end_missing":       "앞 운행 도착값 없음",
	"unrecorded_reservation": "기록 없는 다른 사람 예약",
	"user_opened":            "사용자가 직접 찍음",
}

// policyLabel (DR-308): "조건부 12시간 · 걸린 조건: …"; blank for personal cars.
func policyLabel(t ReviewTrip) string {
	var s string
	switch t.StartPolicy {
	case "always":
		s = "항상"
	case "minimal":
		s = "최소"
	case "conditional":
		s = "조건부"
		if t.ConditionalHours > 0 {
			s += fmt.Sprintf(" %d시간", t.ConditionalHours)
		}
	default:
		return ""
	}
	var conds []string
	for _, c := range t.StartPhotoReasons {
		if c == "hours_passed" {
			conds = append(conds, "직전 도착 뒤 시간 지남")
			continue
		}
		if l, ok := conditionLabels[c]; ok {
			conds = append(conds, l)
		} else if c != "" {
			conds = append(conds, c)
		}
	}
	if len(conds) > 0 {
		s += " · 걸린 조건: " + strings.Join(conds, ", ")
	}
	return s
}

// ---------- 차량별 ----------

type vehicleSum struct {
	key, model, plate, kind string
	trips, km, businessKm   int
	commuteKm               int
	gapKm                   int
	hasGap                  bool
	fuelCount               int
	liters                  float64
	fuelAmount, corp, pers  int
	check, mismatch, unconf int
	firstStart, lastEnd     *int
	firstAt, lastEndAt      time.Time
}

func vehicleSums(trips []ReviewTrip, _ int) []vehicleSum {
	idx := map[string]int{}
	var out []vehicleSum
	for _, t := range trips {
		key := t.VehicleID
		if key == "" {
			key = t.PlateNo
		}
		i, ok := idx[key]
		if !ok {
			i = len(out)
			idx[key] = i
			out = append(out, vehicleSum{key: key, model: t.Model, plate: t.PlateNo, kind: t.Kind})
		}
		v := &out[i]
		v.trips++
		if d, ok := nonNegDist(t.DistanceKm); ok {
			v.km += d
			if t.Commute {
				v.commuteKm += d
			} else {
				v.businessKm += d
			}
		}
		if t.GapKm != nil {
			v.gapKm += *t.GapKm
			v.hasGap = true
		}
		v.fuelCount += len(t.Fuels)
		// Liters add up trip by trip, each rounded as the list shows it, so
		// this sheet's total is the list's SUBTOTAL.
		tripLiters := 0.0
		for _, f := range t.Fuels {
			if f.Liters != nil {
				tripLiters += *f.Liters
			}
			if f.Amount != nil {
				v.fuelAmount += *f.Amount
				switch f.Card {
				case "personal":
					v.pers += *f.Amount
				case "corporate":
					v.corp += *f.Amount
				}
			}
		}
		v.liters += round2(tripLiters)
		switch t.Level {
		case "check":
			v.check++
		case "mismatch":
			v.mismatch++
		}
		if !t.Confirmed {
			v.unconf++
		}
		if t.StartOdo != nil && (v.firstStart == nil || t.StartedAt.Before(v.firstAt)) {
			v.firstStart, v.firstAt = t.StartOdo, t.StartedAt
		}
		if t.EndOdo != nil && t.EndedAt != nil && (v.lastEnd == nil || t.EndedAt.After(v.lastEndAt)) {
			v.lastEnd, v.lastEndAt = t.EndOdo, *t.EndedAt
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].plate != out[j].plate {
			return out[i].plate < out[j].plate
		}
		return out[i].key < out[j].key
	})
	return out
}

func ratioCell(part, whole int) cell {
	if whole == 0 {
		return cell{}
	}
	return flt(float64(int64(roundHalf(float64(part)*1000/float64(whole)))) / 10)
}

var vehicleColumns = []column[vehicleSum]{
	{header: "차종", width: 11, value: func(v vehicleSum) cell { return txt(v.model) }},
	{header: "차량번호", width: 11, value: func(v vehicleSum) cell { return txt(v.plate) }},
	{header: "구분", width: 9, value: func(v vehicleSum) cell { return txt(kindLabel(v.kind)) }},
	{header: "운행 건수", width: 8, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.trips) }},
	{header: "총 주행거리", width: 10, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.km) }},
	{header: "일반 업무 거리", width: 10, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.businessKm) }},
	{header: "출퇴근 거리", width: 10, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.commuteKm) }},
	{header: "일반 업무 비율(%)", width: 9, format: fmtDec1, ratio: [2]string{"일반 업무 거리", "총 주행거리"}, value: func(v vehicleSum) cell { return ratioCell(v.businessKm, v.km) }},
	{header: "기록 없는 구간 합계", width: 10, format: fmtInt, sum: true, value: func(v vehicleSum) cell {
		if !v.hasGap {
			return cell{}
		}
		return num(v.gapKm)
	}},
	{header: "주유 건수", width: 7, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.fuelCount) }},
	{header: "주유량(L)", width: 9, format: fmtDec1, sum: true, value: func(v vehicleSum) cell { return flt(round2(v.liters)) }},
	{header: "주유 금액", width: 10, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.fuelAmount) }},
	{header: "법인카드 금액", width: 10, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.corp) }},
	{header: "개인카드 금액", width: 10, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.pers) }},
	{header: "확인 필요", width: 7, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.check) }, tone: func(v vehicleSum) tone { return countTone(v.check, toneCheck) }},
	{header: "불일치", width: 7, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.mismatch) }, tone: func(v vehicleSum) tone { return countTone(v.mismatch, toneMismatch) }},
	{header: "미확인", width: 7, format: fmtInt, sum: true, value: func(v vehicleSum) cell { return num(v.unconf) }},
	{header: "기간 첫 출발값", width: 11, format: fmtInt, value: func(v vehicleSum) cell { return numP(v.firstStart) }},
	{header: "기간 마지막 도착값", width: 11, format: fmtInt, value: func(v vehicleSum) cell { return numP(v.lastEnd) }},
}

func countTone(n int, t tone) tone {
	if n > 0 {
		return t
	}
	return toneNone
}

// ---------- 사람별 ----------

type personSum struct {
	key, name, dept         string
	deptAt                  time.Time // start of the trip dept comes from
	corp, pers              int
	km, businessKm          int
	commuteKm               int
	expense                 int
	hasExpense              bool // a personal trip with an expense (the list's 개인차량 경비 합계 not blank)
	pending                 int
	check, mismatch, unconf int
}

func peopleSums(trips []ReviewTrip, rate int) []personSum {
	idx := map[string]int{}
	var out []personSum
	for _, t := range trips {
		key := t.EmployeeID
		if key == "" {
			key = t.EmployeeName
		}
		i, ok := idx[key]
		if !ok {
			i = len(out)
			idx[key] = i
			out = append(out, personSum{key: key, name: t.EmployeeName})
		}
		p := &out[i]
		// The department of the person's latest trip in the period (someone
		// who moved shows the new one); trips are in plate order here.
		if t.Department != "" && (p.dept == "" || t.StartedAt.After(p.deptAt)) {
			p.dept, p.deptAt = t.Department, t.StartedAt
		}
		if t.Kind == "personal" {
			p.pers++
			if e := expenseOf(t, rate).total; e.kind == cellNum {
				p.expense += int(e.n)
				p.hasExpense = true
			}
		} else {
			p.corp++
		}
		if d, ok := nonNegDist(t.DistanceKm); ok {
			p.km += d
			if t.Commute {
				p.commuteKm += d
			} else {
				p.businessKm += d
			}
		}
		if t.OrganizeStatus == "pending" {
			p.pending++
		}
		switch t.Level {
		case "check":
			p.check++
		case "mismatch":
			p.mismatch++
		}
		if !t.Confirmed {
			p.unconf++
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.dept != b.dept {
			return a.dept < b.dept
		}
		if a.name != b.name {
			return a.name < b.name
		}
		return a.key < b.key
	})
	return out
}

var peopleColumns = []column[personSum]{
	{header: "사용자", width: 9, value: func(p personSum) cell { return txt(p.name) }},
	{header: "부서", width: 12, value: func(p personSum) cell { return txt(p.dept) }},
	{header: "법인차량 운행 건수", width: 9, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.corp) }},
	{header: "개인차량 운행 건수", width: 9, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.pers) }},
	{header: "총 주행거리", width: 10, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.km) }},
	{header: "일반 업무 거리", width: 10, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.businessKm) }},
	{header: "출퇴근 거리", width: 10, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.commuteKm) }},
	{header: "개인차량 경비 합계", width: 11, format: fmtInt, sum: true, value: func(p personSum) cell {
		if !p.hasExpense { // blank as on the list when no trip has one
			return cell{}
		}
		return num(p.expense)
	}},
	{header: "정리 전 건수", width: 8, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.pending) }},
	{header: "확인 필요", width: 7, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.check) }, tone: func(p personSum) tone { return countTone(p.check, toneCheck) }},
	{header: "불일치", width: 7, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.mismatch) }, tone: func(p personSum) tone { return countTone(p.mismatch, toneMismatch) }},
	{header: "미확인", width: 7, format: fmtInt, sum: true, value: func(p personSum) cell { return num(p.unconf) }},
}

// ---------- 조건 ----------

type scopeLine struct {
	label  string
	value  cell
	format numFmt
}

func scopeLines(s ReviewScope, trips []ReviewTrip) []scopeLine {
	all := func(xs []string) cell {
		if len(xs) == 0 {
			return txt("전체")
		}
		return txt(strings.Join(xs, ", "))
	}
	kind := "전체(법인차량·개인차량)"
	if s.Kind != "" {
		kind = kindLabel(s.Kind)
	}
	review := "전체(확인 안 된 운행 포함)"
	if s.ConfirmedOnly {
		review = "확인 완료만"
	}
	running := 0
	for _, t := range trips {
		if t.EndedAt == nil {
			running++
		}
	}
	left := "없음"
	if s.Cancelled > 0 {
		left = fmt.Sprintf("취소한 운행 %d건", s.Cancelled)
	}
	runningText := "없음"
	if running > 0 {
		runningText = fmt.Sprintf("%d건. 목록에 넣고 도착 칸을 비웠습니다.", running)
	}
	return []scopeLine{
		{label: "양식", value: txt("검토용 목록")},
		{label: "기간", value: txt(s.From.In(kst).Format("2006-01-02") + " ~ " + s.To.In(kst).Format("2006-01-02"))},
		{label: "기간 기준", value: txt("출발일. 며칠에 걸친 운행은 출발한 날에 들어갑니다.")},
		{label: "구분", value: txt(kind)},
		{label: "차량", value: all(s.Vehicles)},
		{label: "사람", value: all(s.People)},
		{label: "부서", value: all(s.Departments)},
		{label: "확인 상태", value: txt(review)},
		{label: "만든 시각", value: dt(s.CreatedAt), format: fmtDateTime},
		{label: "유류 단가(원/km)", value: num(s.RatePerKm), format: fmtInt},
		{label: "들어간 운행(건)", value: num(len(trips)), format: fmtInt},
		{label: "그중 끝나지 않은 운행", value: txt(runningText)},
		{label: "넣지 않은 운행", value: txt(left)},
		{label: "기록 없는 구간", value: txt("출발 누적 주행거리 − 같은 차 직전 운행의 도착 누적 주행거리. 0이면 이어지고, 음수면 직전 도착보다 작은 값으로 출발했습니다.")},
		{label: "일반 업무 비율(%)", value: txt("일반 업무 거리 ÷ 총 주행거리 × 100. 출퇴근 거리는 넣지 않았습니다. 세법의 업무사용비율(출퇴근 포함)과 다릅니다.")},
		{label: "개인차량 유류비", value: txt("주행거리 × 유류 단가. 이 파일을 만든 때의 단가입니다.")},
	}
}

func writeScope(f *excelize.File, st *styler, lines []scopeLine) error {
	sh := ReviewScopeSheet
	if err := f.SetColWidth(sh, "A", "A", 20); err != nil {
		return err
	}
	if err := f.SetColWidth(sh, "B", "B", 72); err != nil {
		return err
	}
	head, err := st.id(styleKey{role: roleHeader})
	if err != nil {
		return err
	}
	for i, h := range []string{"항목", "내용"} {
		ref, _ := excelize.CoordinatesToCellName(i+1, 1)
		if err := f.SetCellStr(sh, ref, h); err != nil {
			return err
		}
		if err := f.SetCellStyle(sh, ref, ref, head); err != nil {
			return err
		}
	}
	label, err := st.id(styleKey{role: roleLabel})
	if err != nil {
		return err
	}
	for i, l := range lines {
		row := i + 2
		a, b := "A"+strconv.Itoa(row), "B"+strconv.Itoa(row)
		if err := f.SetCellStr(sh, a, l.label); err != nil {
			return err
		}
		if err := f.SetCellStyle(sh, a, a, label); err != nil {
			return err
		}
		if err := setCell(f, sh, b, l.value); err != nil {
			return err
		}
		id, err := st.id(styleKey{format: l.format, wrap: l.format == fmtText, align: alignLeft})
		if err != nil {
			return err
		}
		if err := f.SetCellStyle(sh, b, b, id); err != nil {
			return err
		}
		if l.value.kind == cellText {
			if h := rowHeight(l.value.s, 72); h > 0 {
				if err := f.SetRowHeight(sh, row, h); err != nil {
					return err
				}
			}
		}
	}
	if err := f.SetPanes(sh, &excelize.Panes{Freeze: true, YSplit: 1, TopLeftCell: "A2", ActivePane: "bottomLeft",
		Selection: []excelize.Selection{{SQRef: "A2", ActiveCell: "A2", Pane: "bottomLeft"}}}); err != nil {
		return err
	}
	// Printed like the other sheets (09-api.md §14.5): landscape, one page
	// wide, the header row repeated.
	if err := f.SetPageLayout(sh, &excelize.PageLayoutOptions{Orientation: strPtr("landscape"), FitToWidth: intPtr(1), FitToHeight: intPtr(0)}); err != nil {
		return err
	}
	if err := f.SetSheetProps(sh, &excelize.SheetPropsOptions{FitToPage: boolPtr(true)}); err != nil {
		return err
	}
	return f.SetDefinedName(&excelize.DefinedName{Name: "_xlnm.Print_Titles", RefersTo: quoteSheet(sh) + "!$1:$1", Scope: sh})
}

// ---------- table writer ----------

func writeTable[T any](f *excelize.File, st *styler, sh string, cols []column[T], rows []T, frozenCols int, cache map[string]map[string]cachedVal) error {
	first, last := reviewFirstRow, reviewFirstRow+len(rows)-1
	letters := make([]string, len(cols))
	byHeader := map[string]int{}
	for i, c := range cols {
		letters[i], _ = excelize.ColumnNumberToName(i + 1)
		byHeader[c.header] = i
		if err := f.SetColWidth(sh, letters[i], letters[i], c.width); err != nil {
			return err
		}
	}
	lastCol := letters[len(letters)-1]
	cached := map[string]cachedVal{}
	cache[sh] = cached

	// Row 2: header.
	head, err := st.id(styleKey{role: roleHeader})
	if err != nil {
		return err
	}
	for i, c := range cols {
		if err := f.SetCellStr(sh, letters[i]+"2", c.header); err != nil {
			return err
		}
	}
	if err := f.SetCellStyle(sh, "A2", lastCol+"2", head); err != nil {
		return err
	}
	if err := f.SetRowHeight(sh, 2, 33); err != nil {
		return err
	}

	// Data from row 3.
	sums := make([]float64, len(cols))
	for k, r := range rows {
		row := first + k
		rs := strconv.Itoa(row)
		lines := 1
		for i, c := range cols {
			v := c.value(r)
			if err := setCell(f, sh, letters[i]+rs, v); err != nil {
				return err
			}
			if v.kind == cellNum {
				sums[i] += v.n
			}
			if c.wrap && v.kind == cellText {
				lines = max(lines, textLines(v.s, c.width))
			}
		}
		if lines > 1 {
			if err := f.SetRowHeight(sh, row, float64(min(lines, 27))*15); err != nil {
				return err
			}
		}
	}
	// Column styles over the data range: one call per column, except the
	// coloured (tone) cells, which get their own style.
	if len(rows) > 0 {
		for i, c := range cols {
			id, err := st.id(styleKey{format: c.format, wrap: c.wrap, align: alignFor(c)})
			if err != nil {
				return err
			}
			if err := setRangeStyleKeepTone(f, sh, letters[i], first, last, id, c, rows, st); err != nil {
				return err
			}
		}
	}

	// Row 1: totals.
	label, err := st.id(styleKey{role: roleTotal})
	if err != nil {
		return err
	}
	if err := f.SetCellStyle(sh, "A1", lastCol+"1", label); err != nil {
		return err
	}
	if err := f.SetCellStr(sh, "A1", "합계"); err != nil {
		return err
	}
	end := max(last, first)
	for i, c := range cols {
		ref := letters[i] + "1"
		switch {
		case c.sum:
			if err := f.SetCellFormula(sh, ref, fmt.Sprintf("SUBTOTAL(109,%s%d:%s%d)", letters[i], first, letters[i], end)); err != nil {
				return err
			}
			cached[ref] = cachedVal{v: strconv.FormatFloat(roundTo(sums[i], 2), 'f', -1, 64)}
		case c.ratio[0] != "":
			ni, di := byHeader[c.ratio[0]], byHeader[c.ratio[1]]
			nr, dr := letters[ni]+"1", letters[di]+"1"
			if err := f.SetCellFormula(sh, ref, fmt.Sprintf(`IF(%s=0,"",ROUND(%s/%s*100,1))`, dr, nr, dr)); err != nil {
				return err
			}
			v := ""
			if sums[di] != 0 {
				v = strconv.FormatFloat(roundTo(sums[ni]/sums[di]*100, 1), 'f', -1, 64)
			}
			cached[ref] = cachedVal{v: v}
		default:
			continue
		}
		id, err := st.id(styleKey{format: c.format, role: roleTotal})
		if err != nil {
			return err
		}
		if err := f.SetCellStyle(sh, ref, ref, id); err != nil {
			return err
		}
	}

	// Auto filter on the header, frozen header rows (+ identifying columns),
	// landscape print one page wide with rows 1–2 repeated.
	if err := f.AutoFilter(sh, fmt.Sprintf("A2:%s%d", lastCol, max(last, 2)), nil); err != nil {
		return err
	}
	topLeft, _ := excelize.CoordinatesToCellName(frozenCols+1, first)
	pane := "bottomLeft"
	if frozenCols > 0 {
		pane = "bottomRight"
	}
	if err := f.SetPanes(sh, &excelize.Panes{Freeze: true, XSplit: frozenCols, YSplit: first - 1, TopLeftCell: topLeft, ActivePane: pane,
		Selection: []excelize.Selection{{SQRef: topLeft, ActiveCell: topLeft, Pane: pane}}}); err != nil {
		return err
	}
	if err := f.SetPageLayout(sh, &excelize.PageLayoutOptions{Orientation: strPtr("landscape"), FitToWidth: intPtr(1), FitToHeight: intPtr(0)}); err != nil {
		return err
	}
	if err := f.SetSheetProps(sh, &excelize.SheetPropsOptions{FitToPage: boolPtr(true)}); err != nil {
		return err
	}
	return f.SetDefinedName(&excelize.DefinedName{Name: "_xlnm.Print_Titles", RefersTo: quoteSheet(sh) + "!$1:$2", Scope: sh})
}

// setRangeStyleKeepTone styles one column's data cells, leaving the
// coloured (tone) cells their own style.
func setRangeStyleKeepTone[T any](f *excelize.File, sh, col string, first, last, id int, c column[T], rows []T, st *styler) error {
	if c.tone == nil {
		return f.SetCellStyle(sh, col+strconv.Itoa(first), col+strconv.Itoa(last), id)
	}
	for k, r := range rows {
		ref := col + strconv.Itoa(first+k)
		sid := id
		if tn := c.tone(r); tn != toneNone {
			var err error
			if sid, err = st.id(styleKey{format: c.format, tone: tn, align: alignFor(c)}); err != nil {
				return err
			}
		}
		if err := f.SetCellStyle(sh, ref, ref, sid); err != nil {
			return err
		}
	}
	return nil
}

func roundTo(f float64, places int) float64 {
	p := 1.0
	for range places {
		p *= 10
	}
	return roundHalf(f*p) / p
}

// setCell writes a typed value: numbers and dates as Excel numbers.
func setCell(f *excelize.File, sh, ref string, v cell) error {
	switch v.kind {
	case cellText:
		return f.SetCellStr(sh, ref, v.s)
	case cellNum:
		if v.n == float64(int64(v.n)) {
			return f.SetCellInt(sh, ref, int64(v.n))
		}
		return f.SetCellFloat(sh, ref, v.n, -1, 64)
	case cellDate:
		return f.SetCellFloat(sh, ref, excelSerial(v.t), -1, 64)
	}
	return nil
}

// excelSerial is the Excel date-time number of t's KST wall clock.
func excelSerial(t time.Time) float64 {
	t = t.In(kst)
	wall := time.Date(t.Year(), t.Month(), t.Day(), t.Hour(), t.Minute(), t.Second(), 0, time.UTC)
	return wall.Sub(time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)).Seconds() / 86400
}

// textWidth approximates the column units a string takes: wide (Hangul,
// CJK) characters count two.
func textWidth(s string) int {
	n := 0
	for _, r := range s {
		if r < 0x1100 {
			n++
		} else {
			n += 2
		}
	}
	return n
}

// textLines estimates how many lines a wrapped cell needs.
func textLines(s string, width float64) int {
	per := max(int(width)-1, 4)
	lines := 0
	for _, p := range strings.Split(s, "\n") {
		lines += max(1, (textWidth(p)+per-1)/per)
	}
	return lines
}

func rowHeight(s string, width float64) float64 {
	if n := textLines(s, width); n > 1 {
		return float64(min(n, 27)) * 15
	}
	return 0
}

var (
	sheetElRe = regexp.MustCompile(`<sheet [^>]*>`)
	relElRe   = regexp.MustCompile(`<Relationship [^>]*>`)
)

// attr returns the value of the XML attribute name in el ("" when absent).
func attr(el, name string) string {
	m := regexp.MustCompile(`\s` + regexp.QuoteMeta(name) + `="([^"]*)"`).FindStringSubmatch(el)
	if m == nil {
		return ""
	}
	return xmlUnescape(m[1])
}

// sheetParts maps each sheet name to its worksheet part path in pkg
// (e.g. 목록 → xl/worksheets/sheet1.xml).
func sheetParts(pkg []byte) (map[string]string, error) {
	zr, err := zip.NewReader(bytes.NewReader(pkg), int64(len(pkg)))
	if err != nil {
		return nil, err
	}
	read := func(name string) (string, error) {
		f, err := zr.Open(name)
		if err != nil {
			return "", err
		}
		defer f.Close()
		b, err := io.ReadAll(f)
		return string(b), err
	}
	wb, err := read("xl/workbook.xml")
	if err != nil {
		return nil, err
	}
	rels, err := read("xl/_rels/workbook.xml.rels")
	if err != nil {
		return nil, err
	}
	targets := map[string]string{}
	for _, r := range relElRe.FindAllString(rels, -1) {
		t := attr(r, "Target")
		if strings.HasPrefix(t, "/") {
			t = strings.TrimPrefix(t, "/")
		} else {
			t = "xl/" + t
		}
		targets[attr(r, "Id")] = t
	}
	out := map[string]string{}
	for _, el := range sheetElRe.FindAllString(wb, -1) {
		out[attr(el, "name")] = targets[attr(el, "r:id")]
	}
	return out, nil
}

// ---------- styles ----------

type styleRole uint8

const (
	roleBody styleRole = iota
	roleHeader
	roleTotal
	roleLabel
)

type cellAlign uint8

const (
	alignAuto cellAlign = iota
	alignLeft
)

type styleKey struct {
	format numFmt
	role   styleRole
	wrap   bool
	tone   tone
	align  cellAlign
}

func alignFor[T any](c column[T]) cellAlign {
	if c.format == fmtText {
		return alignLeft
	}
	return alignAuto
}

type styler struct {
	f   *excelize.File
	ids map[styleKey]int
}

// Colours from docs/design-guide.md (status badges, borders, header fill).
const (
	colorHeaderFill = "E1EAFB"
	colorTitle      = "0B1F4D"
	colorBorder     = "BFD3F6"
	colorTotalFill  = "F5F8FE"
	colorCheckFill  = "FEF3C7"
	colorCheckText  = "8A4009"
	colorDangerFill = "FEE2E2"
	colorDangerText = "9F1239"
)

func (s *styler) id(k styleKey) (int, error) {
	if id, ok := s.ids[k]; ok {
		return id, nil
	}
	st := &excelize.Style{
		Alignment: &excelize.Alignment{Vertical: "top", WrapText: k.wrap},
		Font:      &excelize.Font{Family: "맑은 고딕", Size: 10},
	}
	if k.align == alignLeft {
		st.Alignment.Horizontal = "left"
	}
	switch k.format {
	case fmtInt:
		st.NumFmt = 3
	case fmtDec1:
		st.CustomNumFmt = strPtr("#,##0.0")
	case fmtDays:
		st.NumFmt = 1
	case fmtDateTime:
		st.CustomNumFmt = strPtr("yyyy-mm-dd hh:mm")
	}
	switch k.role {
	case roleHeader:
		st.Font = &excelize.Font{Family: "맑은 고딕", Size: 10, Bold: true, Color: colorTitle}
		st.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{colorHeaderFill}}
		st.Alignment = &excelize.Alignment{Vertical: "center", Horizontal: "center", WrapText: true}
		st.Border = []excelize.Border{{Type: "bottom", Color: colorBorder, Style: 1}}
	case roleTotal:
		st.Font = &excelize.Font{Family: "맑은 고딕", Size: 10, Bold: true, Color: colorTitle}
		st.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{colorTotalFill}}
		st.Alignment = &excelize.Alignment{Vertical: "center"}
	case roleLabel:
		st.Font = &excelize.Font{Family: "맑은 고딕", Size: 10, Bold: true, Color: colorTitle}
		st.Alignment = &excelize.Alignment{Vertical: "top", Horizontal: "left"}
	}
	switch k.tone {
	case toneCheck:
		st.Font = &excelize.Font{Family: "맑은 고딕", Size: 10, Bold: true, Color: colorCheckText}
		st.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{colorCheckFill}}
	case toneMismatch:
		st.Font = &excelize.Font{Family: "맑은 고딕", Size: 10, Bold: true, Color: colorDangerText}
		st.Fill = excelize.Fill{Type: "pattern", Pattern: 1, Color: []string{colorDangerFill}}
	}
	id, err := s.f.NewStyle(st)
	if err != nil {
		return 0, err
	}
	s.ids[k] = id
	return id, nil
}

func boolPtr(b bool) *bool        { return &b }
func intPtr(n int) *int           { return &n }
func strPtr(s string) *string     { return &s }
func xmlUnescape(s string) string { return xmlUnescaper.Replace(s) }

var xmlUnescaper = strings.NewReplacer("&lt;", "<", "&gt;", ">", "&quot;", `"`, "&apos;", "'", "&amp;", "&")
