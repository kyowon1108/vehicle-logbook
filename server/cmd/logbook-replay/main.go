// Command logbook-replay runs a transcribed paper logbook (one corporate
// vehicle) through the same rule calls the server makes when a whole trip is
// saved with POST /api/trips: the applyEnd validations that reject a save
// (400), then rules.Apply against every stored trip, then the trips whose
// checks depend on it re-judged (api.world.rejudgeNext): the neighbours by
// start time, the trip it follows by arrival time and the trips that follow
// it. A row of several days gets the paper's arrival day as its return day
// (FR-121).
//
//	go run ./cmd/logbook-replay ../.data/logbook/logbook.csv
//
// Rows are saved in paper order. Struck-through rows are skipped. Rows that
// miss a value the rules need (date, time or odometer) are not judged; they are
// still stored as context so the next row is compared with their odometer
// (start/end times the paper does not give are placeholders one minute apart,
// placed after the previous row's arrival). Rows the API would reject are
// stored the same way and not judged.
package main

import (
	"encoding/csv"
	"fmt"
	"io"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
)

const vehicleID = "V-LOG"

type row struct {
	n                   int
	page                string
	depDate, depTime    string
	arrDate, arrTime    string
	dept, person        string
	odoBefore, odoAfter *int
	distWritten         *int
	place, purpose      string
	fuelLiters          *float64
	fuelAmount          *int
	card                string
	note                string
	confidence          string
	litersUnreadable    bool
	amountUnreadable    bool
	multiFuel, struck   bool
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: logbook-replay <logbook.csv>")
		os.Exit(2)
	}
	rows, err := readCSV(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	r := replay(rows)
	r.print(os.Stdout)
	printPatterns(os.Stdout, rows)
}

// ---------- CSV ----------

func readCSV(path string) ([]row, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	cr := csv.NewReader(f)
	head, err := cr.Read()
	if err != nil {
		return nil, err
	}
	col := map[string]int{}
	for i, h := range head {
		col[strings.TrimSpace(h)] = i
	}
	for _, need := range []string{"row", "page", "dep_date", "dep_time", "arr_date", "arr_time", "dept_code", "person_code",
		"odo_before", "odo_after", "distance_written", "place", "purpose_category", "fuel_liters", "fuel_amount", "card", "row_note", "confidence"} {
		if _, ok := col[need]; !ok {
			return nil, fmt.Errorf("column %q missing", need)
		}
	}
	var out []row
	for {
		rec, err := cr.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		get := func(k string) string { return strings.TrimSpace(rec[col[k]]) }
		n, err := strconv.Atoi(get("row"))
		if err != nil {
			return nil, fmt.Errorf("row %q: %v", get("row"), err)
		}
		note := get("row_note")
		lnote := strings.ToLower(note)
		out = append(out, row{
			n: n, page: get("page"),
			depDate: get("dep_date"), depTime: get("dep_time"),
			arrDate: get("arr_date"), arrTime: get("arr_time"),
			dept: get("dept_code"), person: get("person_code"),
			odoBefore: atoi(get("odo_before")), odoAfter: atoi(get("odo_after")),
			distWritten: atoi(get("distance_written")),
			place:       get("place"), purpose: get("purpose_category"),
			fuelLiters: atof(get("fuel_liters")), fuelAmount: atoi(get("fuel_amount")),
			card: get("card"), note: note, confidence: get("confidence"),
			litersUnreadable: strings.Contains(lnote, "fuel liters unreadable") || strings.Contains(lnote, "fuel liters struck"),
			amountUnreadable: strings.Contains(lnote, "fuel amount unreadable"),
			multiFuel:        strings.Contains(lnote, "fuel entries in one cell"),
			struck:           strings.Contains(lnote, "struck-through"),
		})
	}
	return out, nil
}

func atoi(s string) *int {
	s = strings.ReplaceAll(s, ",", "")
	if s == "" {
		return nil
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return nil
	}
	return &n
}

func atof(s string) *float64 {
	if s == "" {
		return nil
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return nil
	}
	return &f
}

func at(date, clock string) (time.Time, bool) {
	if date == "" || clock == "" {
		return time.Time{}, false
	}
	if len(clock) == 4 { // 9:30
		clock = "0" + clock
	}
	return domain.ParseTime(date + "T" + clock)
}

func day(date string) (time.Time, bool) {
	if date == "" {
		return time.Time{}, false
	}
	return domain.ParseTime(date + "T00:00")
}

// missing lists the values the rules need that the paper does not give.
func (r row) missing() []string {
	var m []string
	if r.depDate == "" {
		m = append(m, "출발 날짜")
	}
	if r.depTime == "" {
		m = append(m, "출발 시각")
	}
	if r.arrDate == "" {
		m = append(m, "도착 날짜")
	}
	if r.arrTime == "" {
		m = append(m, "도착 시각")
	}
	if r.odoBefore == nil {
		m = append(m, "출발 km")
	}
	if r.odoAfter == nil {
		m = append(m, "도착 km")
	}
	return m
}

// fuelPresent: liters or amount written (readable or not).
func (r row) litersPresent() bool { return r.fuelLiters != nil || r.litersUnreadable }
func (r row) amountPresent() bool { return r.fuelAmount != nil || r.amountUnreadable }

// ---------- replay ----------

type outcome struct {
	rows        []row
	judged      map[int]bool     // row → judged
	blocked     map[string][]int // API error → rows
	blockedWhy  map[int]string   // row → message
	incomplete  map[int][]string // row → missing values
	skipped     []int            // struck-through
	world       []domain.Trip    // final stored trips
	firstChecks map[int][]string // checks right after the row's own save
	byRow       map[int]*row
}

// blockError mirrors the 400s of buildStart/applyEnd for a one-shot save
// (order as in applyEnd: odometer, fuel, time).
func blockError(r row, start, end time.Time) (code, msg string) {
	if *r.odoAfter < *r.odoBefore {
		return "ODO_NOT_INCREASING", fmt.Sprintf("도착 %dkm가 출발 %dkm보다 작습니다", *r.odoAfter, *r.odoBefore)
	}
	if r.litersPresent() {
		if !r.amountPresent() {
			return "BAD_REQUEST(fuel.amount)", "주유량이 있으면 금액이 필요합니다"
		}
		if r.card == "" {
			return "BAD_REQUEST(fuel.card)", "주유량이 있으면 카드 구분이 필요합니다"
		}
	}
	if !end.After(start) {
		return "TIME_REVERSED", "도착 시각이 출발 시각보다 늦어야 합니다"
	}
	return "", ""
}

func cardCode(c string) string {
	switch c {
	case "법인":
		return "corporate"
	case "개인":
		return "personal"
	}
	return ""
}

func replay(rows []row) *outcome {
	o := &outcome{
		rows: rows, judged: map[int]bool{}, blocked: map[string][]int{}, blockedWhy: map[int]string{},
		incomplete: map[int][]string{}, firstChecks: map[int][]string{}, byRow: map[int]*row{},
	}
	settings := domain.DefaultSettings
	// After the last paper row: only OPEN_TOO_LONG reads it, and every judged
	// row has an arrival.
	now := time.Date(2025, 3, 1, 9, 0, 0, 0, domain.KST)
	var lastEnd, lastStart time.Time
	haveLast := false

	for i := range rows {
		r := rows[i]
		o.byRow[r.n] = &rows[i]
		if r.struck {
			o.skipped = append(o.skipped, r.n)
			continue
		}
		t := domain.Trip{
			ID: fmt.Sprintf("R%03d", r.n), VehicleID: vehicleID, Kind: "corporate", PlateNo: "종이일지",
			EmployeeID: "E-" + r.person, Department: r.dept, Destination: r.place,
			ManualReason: "종이 운행일지에서 옮겨 적음", Usage: "general",
			Checks: []domain.TripCheck{}, ReviewStatus: "unconfirmed", Status: domain.TripCompleted,
		}
		if r.odoBefore != nil {
			t.StartOdo = domain.Ptr(*r.odoBefore)
			t.StartOdoSource = domain.SourceManual // typed from the paper
		}
		// The return day is the paper's arrival day (else the departure day).
		if d, ok := day(r.arrDate); ok {
			t.ReturnDate = d.Format("2006-01-02")
		} else if d, ok := day(r.depDate); ok {
			t.ReturnDate = d.Format("2006-01-02")
		}
		if r.odoAfter != nil {
			t.EndOdo = domain.Ptr(*r.odoAfter)
		}
		if r.litersPresent() || r.amountPresent() {
			t.Fuel = &domain.Fuel{Liters: r.fuelLiters, Amount: r.fuelAmount, Card: cardCode(r.card)}
		}

		start, startOK := at(r.depDate, r.depTime)
		end, endOK := at(r.arrDate, r.arrTime)
		miss := r.missing()
		judge := len(miss) == 0
		if judge {
			if code, msg := blockError(r, start, end); code != "" {
				o.blocked[code] = append(o.blocked[code], r.n)
				o.blockedWhy[r.n] = msg
				judge = false
			}
		} else {
			o.incomplete[r.n] = miss
		}

		// Context placeholders for times the paper does not give.
		if !startOK {
			start = time.Time{}
			if d, ok := day(r.depDate); ok {
				start = d
			}
			if haveLast {
				floor := lastEnd
				if floor.IsZero() {
					floor = lastStart
				}
				if !start.After(floor) {
					start = floor.Add(time.Minute)
				}
			}
		}
		if !endOK || !end.After(start) {
			// No arrival time, or one before the departure (the API refuses
			// that row, TIME_REVERSED): keep the context row moving forward
			// so it cannot pose as the trip that arrived last (NFR-404).
			end = start.Add(time.Minute)
		}
		t.StartedAt = domain.FormatTime(start)
		if t.EndOdo != nil {
			e := domain.FormatTime(end)
			t.EndedAt = &e
		} else {
			t.Status = domain.TripInUse
		}

		if judge {
			// saveNew: judge against the stored world, store, re-judge neighbours.
			rules.Apply(&t, o.world, nil, settings, now)
			o.judged[r.n] = true
			for _, c := range t.Checks {
				o.firstChecks[r.n] = append(o.firstChecks[r.n], c.Code)
			}
		}
		o.world = append(o.world, t)
		rejudgeNeighbours(o.world, t, o.judged, settings, now)

		lastStart = start
		lastEnd = time.Time{}
		if t.EndedAt != nil {
			lastEnd = end
			if end.Before(start) { // reversed on paper: keep moving forward
				lastEnd = start
			}
		}
		haveLast = true
	}
	return o
}

// rejudgeNeighbours mirrors api.world.rejudgeNext: the same-vehicle trips that
// start right before and right after t, the trip t follows by arrival time and
// the trips that follow t are judged again against the world. Only judged rows
// are re-judged (rows kept as context carry no checks).
func rejudgeNeighbours(world []domain.Trip, t domain.Trip, judged map[int]bool, s domain.AdminSettings, now time.Time) {
	start := domain.MustTime(t.StartedAt)
	ids := map[string]bool{}
	prev, next := -1, -1
	for i := range world {
		o := &world[i]
		if o.ID == t.ID || o.VehicleID != t.VehicleID || o.Cancelled() {
			continue
		}
		oa := domain.MustTime(o.StartedAt)
		if oa.After(start) && (next < 0 || oa.Before(domain.MustTime(world[next].StartedAt))) {
			next = i
		}
		if oa.Before(start) && (prev < 0 || oa.After(domain.MustTime(world[prev].StartedAt))) {
			prev = i
		}
		if p := rules.PreviousTrip(*o, world); p != nil && p.ID == t.ID {
			ids[o.ID] = true
		}
	}
	for _, i := range []int{next, prev} {
		if i >= 0 {
			ids[world[i].ID] = true
		}
	}
	if p := rules.PreviousTrip(t, world); p != nil {
		ids[p.ID] = true
	}
	for i := range world {
		if !ids[world[i].ID] || !judged[rowNum(world[i].ID)] {
			continue
		}
		n := world[i]
		rules.Apply(&n, world, nil, s, now)
		world[i] = n
	}
}

// ---------- report ----------

func rowNum(id string) int {
	n, _ := strconv.Atoi(strings.TrimPrefix(id, "R"))
	return n
}

func (o *outcome) print(w io.Writer) {
	judgedN := len(o.judged)
	blockedN := len(o.blockedWhy)
	fmt.Fprintf(w, "# logbook replay (vehicle %s, settings longTripKm=%d)\n\n", vehicleID, domain.DefaultSettings.LongTripKm)
	fmt.Fprintf(w, "rows in CSV: %d\n", len(o.rows))
	fmt.Fprintf(w, "skipped (struck-through): %d %v\n", len(o.skipped), o.skipped)
	fmt.Fprintf(w, "incomplete on paper (not judged): %d\n", len(o.incomplete))
	fmt.Fprintf(w, "would-be-blocked by the API (not judged): %d\n", blockedN)
	fmt.Fprintf(w, "judged: %d\n\n", judgedN)

	type agg struct {
		check, mismatch, info []int
	}
	byCode := map[string]*agg{}
	clean := 0
	for _, t := range o.world {
		n := rowNum(t.ID)
		if !o.judged[n] {
			continue
		}
		if len(t.Checks) == 0 {
			clean++
		}
		seen := map[string]bool{}
		for _, c := range t.Checks {
			key := c.Code + "/" + c.Level
			if seen[key] {
				continue
			}
			seen[key] = true
			a := byCode[c.Code]
			if a == nil {
				a = &agg{}
				byCode[c.Code] = a
			}
			switch c.Level {
			case rules.LevelMismatch:
				a.mismatch = append(a.mismatch, n)
			case rules.LevelInfo:
				a.info = append(a.info, n)
			default:
				a.check = append(a.check, n)
			}
		}
	}
	fmt.Fprintf(w, "## flags on judged rows (final state after all saves)\n\n")
	fmt.Fprintf(w, "| code | check | mismatch | info | rows |\n|---|---|---|---|---|\n")
	codes := make([]string, 0, len(byCode))
	for c := range byCode {
		codes = append(codes, c)
	}
	order := map[string]int{}
	for i, c := range rules.Order {
		order[c] = i
	}
	sort.Slice(codes, func(i, j int) bool { return order[codes[i]] < order[codes[j]] })
	for _, c := range codes {
		a := byCode[c]
		var parts []string
		if len(a.check) > 0 {
			parts = append(parts, "check "+ints(a.check))
		}
		if len(a.mismatch) > 0 {
			parts = append(parts, "mismatch "+ints(a.mismatch))
		}
		if len(a.info) > 0 {
			parts = append(parts, "info "+ints(a.info))
		}
		fmt.Fprintf(w, "| %s | %d | %d | %d | %s |\n", c, len(a.check), len(a.mismatch), len(a.info), strings.Join(parts, "; "))
	}
	fmt.Fprintf(w, "\njudged rows with no flag at all: %d\n", clean)

	fmt.Fprintf(w, "\n## would-be-blocked (400 on save)\n\n")
	bcodes := make([]string, 0, len(o.blocked))
	for c := range o.blocked {
		bcodes = append(bcodes, c)
	}
	sort.Strings(bcodes)
	for _, c := range bcodes {
		fmt.Fprintf(w, "- %s: %d %s\n", c, len(o.blocked[c]), ints(o.blocked[c]))
		for _, n := range o.blocked[c] {
			r := o.byRow[n]
			fmt.Fprintf(w, "  - row %d: %s %s → %s %s, %s → %s km — %s\n", n, r.depDate, r.depTime, r.arrDate, r.arrTime,
				ptr(r.odoBefore), ptr(r.odoAfter), o.blockedWhy[n])
		}
	}

	fmt.Fprintf(w, "\n## incomplete on paper\n\n")
	inc := make([]int, 0, len(o.incomplete))
	for n := range o.incomplete {
		inc = append(inc, n)
	}
	sort.Ints(inc)
	missCount := map[string]int{}
	for _, n := range inc {
		for _, m := range o.incomplete[n] {
			missCount[m]++
		}
	}
	for _, k := range []string{"출발 날짜", "출발 시각", "도착 날짜", "도착 시각", "출발 km", "도착 km"} {
		if missCount[k] > 0 {
			fmt.Fprintf(w, "- %s 빈칸/판독불가: %d\n", k, missCount[k])
		}
	}
	for _, n := range inc {
		r := o.byRow[n]
		d := "?"
		if r.odoBefore != nil && r.odoAfter != nil {
			d = strconv.Itoa(*r.odoAfter - *r.odoBefore)
		}
		fmt.Fprintf(w, "  - row %d (%s): missing %s; distance %s km\n", n, r.depDate, strings.Join(o.incomplete[n], ", "), d)
	}

	fmt.Fprintf(w, "\n## judged rows with flags (row: odo, distance, days spanned, checks)\n\n")
	for _, t := range o.world {
		n := rowNum(t.ID)
		if !o.judged[n] || len(t.Checks) == 0 {
			continue
		}
		r := o.byRow[n]
		var cs []string
		for _, c := range t.Checks {
			if c.Code == "START_PHOTO_MISSING" || c.Code == "MANUAL_ODO" {
				continue
			}
			cs = append(cs, fmt.Sprintf("%s(%s): %s", c.Code, c.Level, c.Reason))
		}
		if len(cs) == 0 {
			continue
		}
		dist := *t.EndOdo - *t.StartOdo
		fmt.Fprintf(w, "- row %d: %d→%d (%d km), %s %s → %s %s, %d day(s)\n    %s\n", n, *t.StartOdo, *t.EndOdo, dist,
			r.depDate, r.depTime, r.arrDate, r.arrTime, daysSpanned(r), strings.Join(cs, "\n    "))
	}

	// Flags that appeared or vanished because a later save re-judged the row.
	fmt.Fprintf(w, "\n## changed after first save (rejudged as a neighbour)\n\n")
	changed := false
	for _, t := range o.world {
		n := rowNum(t.ID)
		if !o.judged[n] {
			continue
		}
		var final []string
		for _, c := range t.Checks {
			final = append(final, c.Code)
		}
		if strings.Join(final, ",") != strings.Join(o.firstChecks[n], ",") {
			changed = true
			fmt.Fprintf(w, "- row %d: first [%s] → final [%s]\n", n, strings.Join(o.firstChecks[n], ","), strings.Join(final, ","))
		}
	}
	if !changed {
		fmt.Fprintln(w, "- none")
	}

	o.printOpenWhileDriving(w)
	o.printV2Summary(w)
}

// printV2Summary gives the numbers of docs/plan/research/logbook-observations.md
// §5: long-trip flags by kind, a sweep of the daily long-trip distance, the
// continuity flags and every place where the paper's values do not follow.
func (o *outcome) printV2Summary(w io.Writer) {
	fmt.Fprintf(w, "\n## v2 summary (logbook-observations.md §5)\n\n")
	now := time.Date(2025, 3, 1, 9, 0, 0, 0, domain.KST)
	var judged []domain.Trip
	for _, t := range o.world {
		if o.judged[rowNum(t.ID)] {
			judged = append(judged, t)
		}
	}
	isDistance := func(reason string) bool {
		return strings.Contains(reason, "일 동안") && strings.Contains(reason, "기준")
	}

	byDist, bySpeed := []int{}, []int{}
	cont := map[string][]int{}
	overlap := []int{}
	for _, t := range judged {
		for _, c := range t.Checks {
			switch c.Code {
			case "LONG_TRIP":
				if isDistance(c.Reason) {
					byDist = append(byDist, rowNum(t.ID))
				} else {
					bySpeed = append(bySpeed, rowNum(t.ID))
				}
			case "ODO_GAP", "ODO_BACKWARD", "ODO_ORDER":
				cont[c.Code] = append(cont[c.Code], rowNum(t.ID))
			case "TIME_OVERLAP":
				overlap = append(overlap, rowNum(t.ID))
			}
		}
	}
	fmt.Fprintf(w, "LONG_TRIP (daily %d km × days): distance %d %s, speed %d %s\n",
		domain.DefaultSettings.LongTripDailyKm, len(byDist), ints(byDist), len(bySpeed), ints(bySpeed))

	fmt.Fprintf(w, "\ndaily long-trip km sweep (judged rows, distance rule only; speed rules unchanged):\n\n")
	fmt.Fprintf(w, "| daily km | distance flags | of them 1 day | of them 2+ days |\n|---|---|---|---|\n")
	for _, km := range []int{400, 500, 550, 600, 650, 680, 700, 750, 800, 900, 1000} {
		st := domain.DefaultSettings
		st.LongTripDailyKm, st.LongTripKm = km, km
		one, more := 0, 0
		for _, t := range judged {
			for _, c := range rules.Evaluate(rules.Input{Trip: t, Others: o.world, Settings: st, Now: now}) {
				if c.Code == "LONG_TRIP" && isDistance(c.Reason) {
					if rules.TripDays(t) > 1 {
						more++
					} else {
						one++
					}
				}
			}
		}
		fmt.Fprintf(w, "| %d | %d | %d | %d |\n", km, one+more, one, more)
	}

	total := 0
	for _, k := range []string{"ODO_GAP", "ODO_BACKWARD", "ODO_ORDER"} {
		total += len(cont[k])
		fmt.Fprintf(w, "\n%s: %d %s", k, len(cont[k]), ints(cont[k]))
	}
	fmt.Fprintf(w, "\ncontinuity flags total: %d\nTIME_OVERLAP rows: %d %s\n", total, len(overlap), ints(overlap))

	// Every place where a start value does not follow the previous arrival
	// (paper order, both values written), and the flags on its two rows.
	fmt.Fprintf(w, "\nplaces where the start does not follow the previous arrival (paper order):\n")
	byID := map[int]domain.Trip{}
	for _, t := range o.world {
		byID[rowNum(t.ID)] = t
	}
	flags := func(n int) string {
		t, ok := byID[n]
		if !ok || !o.judged[n] {
			return "not judged"
		}
		var cs []string
		for _, c := range t.Checks {
			switch c.Code {
			case "ODO_GAP", "ODO_BACKWARD", "ODO_ORDER", "TIME_OVERLAP", "TIME_REVERSED", "LONG_TRIP":
				cs = append(cs, c.Code)
			}
		}
		if len(cs) == 0 {
			return "-"
		}
		return strings.Join(cs, ",")
	}
	places, missed := 0, 0
	var prevAfter *int
	prevN := 0
	for _, r := range o.rows {
		if r.struck {
			continue
		}
		if r.odoBefore != nil && prevAfter != nil {
			if d := *r.odoBefore - *prevAfter; d > rules.ContinuityToleranceKm || d < -rules.ContinuityToleranceKm {
				places++
				fe, fl := flags(prevN), flags(r.n)
				caught := strings.Contains(fe+fl, "ODO_") || strings.Contains(fe+fl, "TIME_OVERLAP")
				both := o.judged[prevN] || o.judged[r.n]
				if both && !caught {
					missed++
				}
				fmt.Fprintf(w, "- row %d → row %d: %+d km; earlier [%s], later [%s]%s\n", prevN, r.n, d, fe, fl,
					map[bool]string{true: "", false: "  ← MISSED"}[caught || !both])
			}
		}
		if r.odoAfter != nil {
			prevAfter, prevN = r.odoAfter, r.n
		}
	}
	fmt.Fprintf(w, "places: %d; missed (a judged row next to it and no continuity/overlap flag): %d\n", places, missed)
}

// printOpenWhileDriving: every paper row is already closed, so OPEN_TOO_LONG
// never fires above. This asks what the driver would see one minute before the
// paper arrival: the same trip still open (rules.RefreshOpen, as tripView does
// on every read), with only the trips that had started by then stored.
func (o *outcome) printOpenWhileDriving(w io.Writer) {
	fmt.Fprintf(w, "\n## OPEN_TOO_LONG while still on the road (simulated: arrival − 1 min)\n\n")
	var multi, sameDay []string
	judged := 0
	for _, t := range o.world {
		n := rowNum(t.ID)
		if !o.judged[n] || t.EndedAt == nil {
			continue
		}
		judged++
		start := domain.MustTime(t.StartedAt)
		end := domain.MustTime(*t.EndedAt)
		now := end.Add(-time.Minute)
		if !now.After(start) {
			continue
		}
		open := t
		open.EndedAt, open.EndOdo, open.Status, open.Checks = nil, nil, domain.TripInUse, nil
		var others []domain.Trip
		for _, x := range o.world {
			if x.ID != t.ID && domain.MustTime(x.StartedAt).Before(now) {
				others = append(others, x)
			}
		}
		rules.RefreshOpen(&open, others, nil, domain.DefaultSettings, now)
		for _, c := range open.Checks {
			if c.Code != "OPEN_TOO_LONG" {
				continue
			}
			r := o.byRow[n]
			line := fmt.Sprintf("row %d: %s %s → %s %s, %d km — %s", n, r.depDate, r.depTime, r.arrDate, r.arrTime, *t.EndOdo-*t.StartOdo, c.Reason)
			if daysSpanned(r) > 1 {
				multi = append(multi, line)
			} else {
				sameDay = append(sameDay, line)
			}
		}
	}
	fmt.Fprintf(w, "judged rows: %d; would show OPEN_TOO_LONG before arriving: %d (multi-day %d, same day %d)\n",
		judged, len(multi)+len(sameDay), len(multi), len(sameDay))
	for _, s := range multi {
		fmt.Fprintf(w, "    multi-day %s\n", s)
	}
	for _, s := range sameDay {
		fmt.Fprintf(w, "    same day  %s\n", s)
	}
}

func daysSpanned(r *row) int {
	a, ok1 := day(r.depDate)
	b, ok2 := day(r.arrDate)
	if !ok1 || !ok2 {
		return 0
	}
	return int(b.Sub(a).Hours()/24+0.5) + 1
}

func ptr(p *int) string {
	if p == nil {
		return "?"
	}
	return strconv.Itoa(*p)
}

func ints(ns []int) string {
	s := make([]string, len(ns))
	for i, n := range ns {
		s[i] = strconv.Itoa(n)
	}
	return "[" + strings.Join(s, " ") + "]"
}

// ---------- paper patterns ----------

func printPatterns(w io.Writer, rows []row) {
	fmt.Fprintf(w, "\n# paper patterns (struck-through rows left out)\n\n")
	var live []row
	for _, r := range rows {
		if !r.struck {
			live = append(live, r)
		}
	}
	fmt.Fprintf(w, "rows: %d\n", len(live))

	var blankArr, blankArrDate, blankArrTime []int
	for _, r := range live {
		if r.arrDate == "" || r.arrTime == "" {
			blankArr = append(blankArr, r.n)
		}
		if r.arrDate == "" {
			blankArrDate = append(blankArrDate, r.n)
		}
		if r.arrTime == "" {
			blankArrTime = append(blankArrTime, r.n)
		}
	}
	fmt.Fprintf(w, "- arrival date or time blank: %d %s (date blank %d, time blank %d)\n",
		len(blankArr), ints(blankArr), len(blankArrDate), len(blankArrTime))

	var gaps, overlaps, within []string
	var prevAfter *int
	var prevN int
	for _, r := range live {
		if r.odoBefore != nil && prevAfter != nil {
			d := *r.odoBefore - *prevAfter
			switch {
			case d > rules.ContinuityToleranceKm:
				gaps = append(gaps, fmt.Sprintf("row %d +%d km (after row %d)", r.n, d, prevN))
			case d < -rules.ContinuityToleranceKm:
				overlaps = append(overlaps, fmt.Sprintf("row %d %d km (after row %d)", r.n, d, prevN))
			case d != 0:
				within = append(within, fmt.Sprintf("row %d %+d km", r.n, d))
			}
		}
		if r.odoAfter != nil {
			prevAfter, prevN = r.odoAfter, r.n
		}
	}
	fmt.Fprintf(w, "- odo_before ≠ previous odo_after (paper order): gap %d, overlap %d, within ±1 km %d\n", len(gaps), len(overlaps), len(within))
	for _, s := range gaps {
		fmt.Fprintf(w, "    gap: %s\n", s)
	}
	for _, s := range overlaps {
		fmt.Fprintf(w, "    overlap: %s\n", s)
	}
	for _, s := range within {
		fmt.Fprintf(w, "    within tolerance: %s\n", s)
	}

	var multi []string
	multiDist := []int{}
	for _, r := range live {
		if d := daysSpanned(&r); d > 1 && r.odoBefore != nil && r.odoAfter != nil {
			dist := *r.odoAfter - *r.odoBefore
			multi = append(multi, fmt.Sprintf("row %d: %d days, %d km", r.n, d, dist))
			multiDist = append(multiDist, dist)
		}
	}
	over600 := 0
	for _, d := range multiDist {
		if d > domain.DefaultSettings.LongTripKm {
			over600++
		}
	}
	fmt.Fprintf(w, "- spans more than one calendar day: %d (of them > %d km: %d)\n", len(multi), domain.DefaultSettings.LongTripKm, over600)
	for _, s := range multi {
		fmt.Fprintf(w, "    %s\n", s)
	}

	var long []string
	for _, r := range live {
		if r.odoBefore != nil && r.odoAfter != nil {
			if dist := *r.odoAfter - *r.odoBefore; dist > domain.DefaultSettings.LongTripKm {
				long = append(long, fmt.Sprintf("row %d %d km (%d day(s))", r.n, dist, daysSpanned(&r)))
			}
		}
	}
	fmt.Fprintf(w, "- distance > %d km (judged or not): %d\n", domain.DefaultSettings.LongTripKm, len(long))
	for _, s := range long {
		fmt.Fprintf(w, "    %s\n", s)
	}

	var short []int
	for _, r := range live {
		if r.odoBefore != nil && r.odoAfter != nil && *r.odoAfter-*r.odoBefore < 30 {
			short = append(short, r.n)
		}
	}
	fmt.Fprintf(w, "- under 30 km: %d %s\n", len(short), ints(short))

	byPurpose := map[string][]int{}
	for _, r := range live {
		byPurpose[r.purpose] = append(byPurpose[r.purpose], r.n)
	}
	for _, p := range []string{"customer_site", "errand", "maintenance", "dormitory", "other"} {
		fmt.Fprintf(w, "- purpose %s: %d %s\n", p, len(byPurpose[p]), ints(byPurpose[p]))
	}

	var mf []int
	for _, r := range live {
		if r.multiFuel {
			mf = append(mf, r.n)
		}
	}
	fuelRows := 0
	for _, r := range live {
		if r.litersPresent() || r.amountPresent() {
			fuelRows++
		}
	}
	fmt.Fprintf(w, "- rows with fuel written: %d; more than one fuel entry in one cell: %d %s\n", fuelRows, len(mf), ints(mf))

	round, total := 0, 0
	for _, r := range live {
		for _, c := range []string{r.depTime, r.arrTime} {
			if c == "" {
				continue
			}
			total++
			if strings.HasSuffix(c, ":00") || strings.HasSuffix(c, ":30") {
				round++
			}
		}
	}
	fmt.Fprintf(w, "- clock times on :00/:30: %d of %d (%.0f%%)\n", round, total, 100*float64(round)/float64(max(total, 1)))

	var distDiff []string
	for _, r := range live {
		if r.distWritten != nil && r.odoBefore != nil && r.odoAfter != nil {
			if d := *r.odoAfter - *r.odoBefore; d != *r.distWritten {
				distDiff = append(distDiff, fmt.Sprintf("row %d written %d vs odo %d", r.n, *r.distWritten, d))
			}
		}
	}
	fmt.Fprintf(w, "- written distance ≠ odo difference: %d\n", len(distDiff))
	for _, s := range distDiff {
		fmt.Fprintf(w, "    %s\n", s)
	}

	conf := map[string]int{}
	for _, r := range live {
		conf[r.confidence]++
	}
	fmt.Fprintf(w, "- odometer confidence: high %d, medium %d, low %d\n", conf["high"], conf["medium"], conf["low"])
}
