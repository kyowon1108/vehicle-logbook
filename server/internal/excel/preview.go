package excel

// Preview of a file before it is downloaded (FR-152): the sheets it will
// have and the first rows of its first sheet, as text. Every preview uses
// the same grouping, sorting and cell values as the writer of that form.

import (
	"strconv"
	"strings"
	"sync"

	"github.com/xuri/excelize/v2"
)

// SheetSummary is one sheet of the file: its name, how many data rows it
// has (trips, vehicles, people or condition lines) and a short note.
// VehicleID, Waiting, State, InUse, Late, Gaps and Missing are populated on
// corporate logbook previews (17-final-scope.md §2.4, AX-08).
type SheetSummary struct {
	Name      string  `json:"name"`
	Rows      int     `json:"rows"`
	Note      string  `json:"note"`
	VehicleID *string `json:"vehicleId,omitempty"`
	Waiting   *int    `json:"waiting,omitempty"`
	State     *string `json:"state,omitempty"` // done | todo | in_use | late | empty
	InUse     *int    `json:"inUse,omitempty"`
	Late      *int    `json:"late,omitempty"`
	Gaps      *int    `json:"gaps,omitempty"`
	Missing   *int    `json:"missing,omitempty"`
}

// Head is the first rows of the first sheet, every cell as text.
type Head struct {
	Sheet   string     `json:"sheet"`
	Columns []string   `json:"columns"`
	Rows    [][]string `json:"rows"`
}

// Preview is what a file will hold.
type Preview struct {
	Sheets []SheetSummary
	Head   Head
}

// PreviewTableMaxRows caps the rows returned in PreviewTable (S5).
const PreviewTableMaxRows = 50

// PreviewColumn describes one column of a sheet table preview (S5).
type PreviewColumn struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Align string `json:"align"` // left | right
}

// PreviewTable holds the actual rows (up to 50) and full-sheet totals of one
// sheet, built by the same cell generators as the Excel writers (S5).
type PreviewTable struct {
	Sheet     string          `json:"sheet"`
	TotalRows int             `json:"totalRows"`
	Truncated bool            `json:"truncated"`
	Columns   []PreviewColumn `json:"columns"`
	Rows      [][]string      `json:"rows"`
	Totals    []string        `json:"totals"`
}

func pickSheetIndex(names []string, want string) int {
	want = strings.TrimSpace(want)
	if want == "" {
		return 0
	}
	for i, n := range names {
		if n == want {
			return i
		}
	}
	return 0
}

// PreviewLogbook describes the 운행기록부 WriteLogbook would write.
func PreviewLogbook(trips []LogbookTrip, n int) Preview {
	groups, names := logbookGroups(trips)
	p := Preview{Sheets: []SheetSummary{}, Head: Head{Sheet: names[0], Columns: logbookColumns, Rows: [][]string{}}}
	if len(groups) == 0 {
		p.Sheets = append(p.Sheets, SheetSummary{Name: names[0], Rows: 0, Note: "운행 없음"})
		return p
	}
	for i, g := range groups {
		vid := g.vehicleID
		p.Sheets = append(p.Sheets, SheetSummary{Name: names[i], Rows: len(g.trips), Note: g.model, VehicleID: &vid})
	}
	for k, t := range groups[0].trips {
		if k >= n {
			break
		}
		p.Head.Rows = append(p.Head.Rows, logbookCells(t))
	}
	return p
}

var logbookColumns = []string{"출발 날짜", "출발 시간", "도착 날짜", "도착 시간", "부서", "성명",
	"주행 전(km)", "주행 후(km)", "주행거리(km)", "목적지", "주유(ℓ / 금액)", "카드사용"}

// logbookCells is the text of columns A–L as fillLogbookRow writes them
// into a template row (rows 5–31 keep the form's "/" in C and K when the
// value is missing).
func logbookCells(t LogbookTrip) []string {
	out := make([]string, 12)
	start := t.StartedAt.In(kst)
	out[0], out[1] = mdDate(start), start.Format("15:04")
	out[2] = "/"
	if t.EndedAt != nil {
		end := t.EndedAt.In(kst)
		out[2], out[3] = mdDate(end), end.Format("15:04")
	}
	out[4], out[5] = t.Department, t.EmployeeName
	out[6] = strconv.Itoa(t.StartOdo)
	if t.EndOdo != nil {
		out[7] = strconv.Itoa(*t.EndOdo)
	}
	dist := t.DistanceKm
	if dist == nil && t.EndOdo != nil {
		d := *t.EndOdo - t.StartOdo
		dist = &d
	}
	if dist != nil {
		d := *dist
		if d < 0 {
			d = 0
		}
		out[8] = strconv.Itoa(d)
	}
	out[9] = t.Destination
	fuels := t.Fuels
	if len(fuels) == 0 && (t.FuelLiters != nil || t.FuelAmount != nil || t.FuelCard != "") {
		fuels = []LogbookFuel{{Liters: t.FuelLiters, Amount: t.FuelAmount, Card: t.FuelCard}}
	}
	var fuelLines, cardLines []string
	for _, fu := range fuels {
		fuelLines = append(fuelLines, fuelText(fu.Liters, fu.Amount))
		cardLines = append(cardLines, cardLabel(fu.Card))
	}
	out[10] = "/"
	if strings.TrimSpace(strings.Join(fuelLines, "\n")) != "" {
		out[10] = strings.Join(fuelLines, "\n")
	}
	if strings.TrimSpace(strings.Join(cardLines, "\n")) != "" {
		out[11] = strings.Join(cardLines, "\n")
	}
	return out
}

// PreviewPersonal describes the 개인차량 경비 정산서 WritePersonal would
// write (the hidden dropdown sheet 목록 is not listed).
func PreviewPersonal(trips []PersonalTrip, ratePerKm, n int) Preview {
	groups, names := personalGroups(trips)
	p := Preview{Sheets: []SheetSummary{}, Head: Head{Sheet: names[0], Columns: personalColumns, Rows: [][]string{}}}
	if len(groups) == 0 {
		p.Sheets = append(p.Sheets, SheetSummary{Name: names[0], Rows: 0, Note: "운행 없음"})
		return p
	}
	for i, g := range groups {
		p.Sheets = append(p.Sheets, SheetSummary{Name: names[i], Rows: len(g.trips), Note: strings.TrimSpace(g.dept + " " + g.name)})
	}
	lists := templateLists()
	for k, t := range groups[0].trips {
		if k >= n {
			break
		}
		p.Head.Rows = append(p.Head.Rows, personalCells(t, ratePerKm, lists))
	}
	return p
}

var personalColumns = []string{"날짜", "요일", "계정과목", "외근/출장", "업체명", "출발지", "경유지", "도착지",
	"소요거리(km)", "유류환산(원)", "통행요금", "주차요금", "일비", "휴일 근무", "기타", "합계", "프로젝트명", "적요"}

// personalCells is the text of columns A–R of one 정산서 row (B, J and P are
// the template's formulas; their results are shown).
func personalCells(t PersonalTrip, rate int, lists [3][]string) []string {
	start := t.StartedAt.In(kst)
	dist := 0
	distText := ""
	if t.DistanceKm != nil {
		dist = *t.DistanceKm
		if dist < 0 {
			dist = 0
		}
		distText = commas(dist)
	}
	fuel := dist * rate
	total := fuel + t.TollCost + t.ParkingCost + t.DailyAllowance + t.HolidayPay + t.EtcCost
	nz := func(n int) string {
		if n == 0 {
			return ""
		}
		return commas(n)
	}
	return []string{
		start.Format("06/01/02"), koWeekday[start.Weekday()],
		matchList(t.AccountTitle, lists[0]), matchList(t.TripType, lists[1]), matchList(t.ClientName, lists[2]),
		t.Origin, t.Waypoint, t.Destination,
		distText, commas(fuel), nz(t.TollCost), nz(t.ParkingCost), nz(t.DailyAllowance), nz(t.HolidayPay), nz(t.EtcCost), commas(total),
		t.ProjectName, t.Memo,
	}
}

var (
	listsOnce sync.Once
	listsVal  [3][]string
)

// templateLists reads the dropdown items of the personal template once.
func templateLists() [3][]string {
	listsOnce.Do(func() {
		f, err := excelize.OpenReader(strings.NewReader(string(personalTemplate)))
		if err != nil {
			return
		}
		defer f.Close()
		listsVal, _ = dropdownLists(f)
	})
	return listsVal
}

// PreviewReview describes the 검토용 목록 WriteReview would write.
func PreviewReview(r Review, n int) Preview {
	trips := reviewRows(r.Trips)
	rate := r.Scope.RatePerKm
	cols := reviewListColumns(rate)
	head := Head{Sheet: ReviewListSheet, Columns: ReviewListHeaders(), Rows: [][]string{}}
	for k, t := range trips {
		if k >= n {
			break
		}
		row := make([]string, len(cols))
		for i, c := range cols {
			row[i] = c.value(t).display(c.format)
		}
		head.Rows = append(head.Rows, row)
	}
	return Preview{
		Sheets: []SheetSummary{
			{Name: ReviewListSheet, Rows: len(trips), Note: "운행 하나에 한 줄"},
			{Name: ReviewVehicleSheet, Rows: len(vehicleSums(trips, rate)), Note: "차량마다 한 줄"},
			{Name: ReviewPeopleSheet, Rows: len(peopleSums(trips, rate)), Note: "사람마다 한 줄"},
			{Name: ReviewScopeSheet, Rows: len(scopeLines(r.Scope, trips)), Note: "이 파일을 만든 조건"},
		},
		Head: head,
	}
}

var logbookPreviewCols = []PreviewColumn{
	{Key: "depDate", Label: "출발 날짜", Align: "left"},
	{Key: "depTime", Label: "출발 시간", Align: "left"},
	{Key: "arrDate", Label: "도착 날짜", Align: "left"},
	{Key: "arrTime", Label: "도착 시간", Align: "left"},
	{Key: "department", Label: "부서", Align: "left"},
	{Key: "employeeName", Label: "성명", Align: "left"},
	{Key: "startOdo", Label: "주행 전(km)", Align: "right"},
	{Key: "endOdo", Label: "주행 후(km)", Align: "right"},
	{Key: "distanceKm", Label: "주행거리(km)", Align: "right"},
	{Key: "destination", Label: "목적지", Align: "left"},
	{Key: "fuel", Label: "주유(ℓ / 금액)", Align: "right"},
	{Key: "card", Label: "카드사용", Align: "left"},
}

// TableLogbook builds the sheet table preview for 운행기록부 using logbookGroups
// and logbookCells so every cell matches WriteLogbook.
func TableLogbook(trips []LogbookTrip, sheet string, maxRows int) PreviewTable {
	if maxRows <= 0 {
		maxRows = PreviewTableMaxRows
	}
	groups, names := logbookGroups(trips)
	idx := pickSheetIndex(names, sheet)
	cols := append([]PreviewColumn{}, logbookPreviewCols...)
	totals := make([]string, len(cols))
	totals[0] = "합계"
	totals[8] = "0"
	if len(groups) == 0 {
		return PreviewTable{Sheet: names[0], TotalRows: 0, Truncated: false, Columns: cols, Rows: [][]string{}, Totals: totals}
	}
	g := groups[idx]
	rows := make([][]string, 0, min(len(g.trips), maxRows))
	totalDist := 0
	var totalLiters float64
	var totalAmount int
	hasL, hasA := false, false
	for k, t := range g.trips {
		if k < maxRows {
			rows = append(rows, logbookCells(t))
		}
		if t.DistanceKm != nil {
			if *t.DistanceKm > 0 {
				totalDist += *t.DistanceKm
			}
		} else if t.EndOdo != nil {
			if d := *t.EndOdo - t.StartOdo; d > 0 {
				totalDist += d
			}
		}
		fuels := t.Fuels
		if len(fuels) == 0 && (t.FuelLiters != nil || t.FuelAmount != nil || t.FuelCard != "") {
			fuels = []LogbookFuel{{Liters: t.FuelLiters, Amount: t.FuelAmount, Card: t.FuelCard}}
		}
		for _, fu := range fuels {
			if fu.Liters != nil {
				totalLiters += *fu.Liters
				hasL = true
			}
			if fu.Amount != nil {
				totalAmount += *fu.Amount
				hasA = true
			}
		}
	}
	totals[8] = commas(totalDist)
	if hasL || hasA {
		var lp *float64
		var ap *int
		if hasL {
			l := round2(totalLiters)
			lp = &l
		}
		if hasA {
			ap = &totalAmount
		}
		totals[10] = fuelText(lp, ap)
	}
	return PreviewTable{
		Sheet:     names[idx],
		TotalRows: len(g.trips),
		Truncated: len(g.trips) > maxRows,
		Columns:   cols,
		Rows:      rows,
		Totals:    totals,
	}
}

var personalPreviewCols = []PreviewColumn{
	{Key: "date", Label: "날짜", Align: "left"},
	{Key: "weekday", Label: "요일", Align: "left"},
	{Key: "accountTitle", Label: "계정과목", Align: "left"},
	{Key: "tripType", Label: "외근/출장", Align: "left"},
	{Key: "clientName", Label: "업체명", Align: "left"},
	{Key: "origin", Label: "출발지", Align: "left"},
	{Key: "waypoint", Label: "경유지", Align: "left"},
	{Key: "destination", Label: "도착지", Align: "left"},
	{Key: "distanceKm", Label: "소요거리(km)", Align: "right"},
	{Key: "fuelCost", Label: "유류환산(원)", Align: "right"},
	{Key: "tollCost", Label: "통행요금", Align: "right"},
	{Key: "parkingCost", Label: "주차요금", Align: "right"},
	{Key: "dailyAllowance", Label: "일비", Align: "right"},
	{Key: "holidayPay", Label: "휴일 근무", Align: "right"},
	{Key: "etcCost", Label: "기타", Align: "right"},
	{Key: "totalCost", Label: "합계", Align: "right"},
	{Key: "projectName", Label: "프로젝트명", Align: "left"},
	{Key: "memo", Label: "적요", Align: "left"},
}

// TablePersonal builds the sheet table preview for 개인차량 경비 정산서 using
// personalGroups and personalCells so every cell and sum matches WritePersonal.
func TablePersonal(trips []PersonalTrip, ratePerKm int, sheet string, maxRows int) PreviewTable {
	if maxRows <= 0 {
		maxRows = PreviewTableMaxRows
	}
	groups, names := personalGroups(trips)
	idx := pickSheetIndex(names, sheet)
	cols := append([]PreviewColumn{}, personalPreviewCols...)
	totals := make([]string, len(cols))
	totals[0] = "합계"
	if len(groups) == 0 {
		for i := 8; i <= 15; i++ {
			totals[i] = "0"
		}
		return PreviewTable{Sheet: names[0], TotalRows: 0, Truncated: false, Columns: cols, Rows: [][]string{}, Totals: totals}
	}
	g := groups[idx]
	lists := templateLists()
	rows := make([][]string, 0, min(len(g.trips), maxRows))
	var sum [8]int
	for k, t := range g.trips {
		if k < maxRows {
			rows = append(rows, personalCells(t, ratePerKm, lists))
		}
		dist := 0
		if t.DistanceKm != nil && *t.DistanceKm > 0 {
			dist = *t.DistanceKm
		}
		fuel := dist * ratePerKm
		tot := fuel + t.TollCost + t.ParkingCost + t.DailyAllowance + t.HolidayPay + t.EtcCost
		for i, n := range []int{dist, fuel, t.TollCost, t.ParkingCost, t.DailyAllowance, t.HolidayPay, t.EtcCost, tot} {
			sum[i] += n
		}
	}
	for i := 0; i < 8; i++ {
		totals[8+i] = commas(sum[i])
	}
	return PreviewTable{
		Sheet:     names[idx],
		TotalRows: len(g.trips),
		Truncated: len(g.trips) > maxRows,
		Columns:   cols,
		Rows:      rows,
		Totals:    totals,
	}
}

// TableReview builds the sheet table preview for 검토용 목록 (목록, 차량별,
// 사람별, 조건) using the same column definitions and totals as WriteReview.
func TableReview(r Review, sheet string, maxRows int) PreviewTable {
	if maxRows <= 0 {
		maxRows = PreviewTableMaxRows
	}
	names := []string{ReviewListSheet, ReviewVehicleSheet, ReviewPeopleSheet, ReviewScopeSheet}
	sh := names[pickSheetIndex(names, sheet)]
	trips := reviewRows(r.Trips)
	rate := r.Scope.RatePerKm
	switch sh {
	case ReviewVehicleSheet:
		return reviewSheetTable(sh, vehicleColumns, vehicleSums(trips, rate), maxRows)
	case ReviewPeopleSheet:
		return reviewSheetTable(sh, peopleColumns, peopleSums(trips, rate), maxRows)
	case ReviewScopeSheet:
		lines := scopeLines(r.Scope, trips)
		rows := make([][]string, 0, min(len(lines), maxRows))
		for k, l := range lines {
			if k >= maxRows {
				break
			}
			rows = append(rows, []string{l.label, l.value.display(l.format)})
		}
		return PreviewTable{
			Sheet:     sh,
			TotalRows: len(lines),
			Truncated: len(lines) > maxRows,
			Columns: []PreviewColumn{
				{Key: "item", Label: "항목", Align: "left"},
				{Key: "value", Label: "내용", Align: "left"},
			},
			Rows:   rows,
			Totals: []string{},
		}
	default:
		return reviewSheetTable(ReviewListSheet, reviewListColumns(rate), trips, maxRows)
	}
}

func reviewSheetTable[T any](sh string, cols []column[T], allRows []T, maxRows int) PreviewTable {
	pcols := make([]PreviewColumn, len(cols))
	byHeader := make(map[string]int, len(cols))
	for i, c := range cols {
		al := "left"
		if c.format == fmtInt || c.format == fmtDec1 || c.format == fmtDays {
			al = "right"
		}
		pcols[i] = PreviewColumn{Key: "col_" + strconv.Itoa(i), Label: c.header, Align: al}
		byHeader[c.header] = i
	}
	rows := make([][]string, 0, min(len(allRows), maxRows))
	sums := make([]float64, len(cols))
	for k, r := range allRows {
		var row []string
		if k < maxRows {
			row = make([]string, len(cols))
		}
		for i, c := range cols {
			v := c.value(r)
			if k < maxRows {
				row[i] = v.display(c.format)
			}
			if v.kind == cellNum {
				sums[i] += v.n
			}
		}
		if k < maxRows {
			rows = append(rows, row)
		}
	}
	totals := make([]string, len(cols))
	if len(cols) > 0 {
		totals[0] = "합계"
	}
	for i, c := range cols {
		switch {
		case c.sum:
			totals[i] = flt(round2(sums[i])).display(c.format)
		case c.ratio[0] != "":
			ni, di := byHeader[c.ratio[0]], byHeader[c.ratio[1]]
			if sums[di] != 0 {
				totals[i] = flt(sums[ni] / sums[di] * 100).display(c.format)
			}
		}
	}
	return PreviewTable{
		Sheet:     sh,
		TotalRows: len(allRows),
		Truncated: len(allRows) > maxRows,
		Columns:   pcols,
		Rows:      rows,
		Totals:    totals,
	}
}
