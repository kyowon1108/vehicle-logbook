package api

import (
	"bytes"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
	"github.com/xuri/excelize/v2"
)

func newDemoEnvAt(t *testing.T, now time.Time) *env {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if _, err := st.SeedIfEmpty(false); err != nil {
		t.Fatal(err)
	}
	if err := st.SeedFleetIfMissing(); err != nil {
		t.Fatal(err)
	}
	s := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	cur := now
	s.now = func() time.Time { return cur }
	t.Cleanup(s.WaitReadings)
	if _, err := s.SeedScenarios(now); err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, h: s.Handler(), s: s, now: cur}
	s.now = func() time.Time { return e.now }
	return e
}

// 1. AX-07, AX-16, usertest #8, #9:
// "확인 대기"(isWaitingTrip) and "운행 중"(classifyOpenTrip: inUse / late / inProgress)
// must match across all 5 places on the same dataset:
// (1) 배차 현황 요약, (2) 예약 목록 요약, (3) 운행 기록 메뉴 숫자(overview),
// (4) 엑셀 받기 시트의 확인 대기·운행 중, (5) 통계(stats), plus 차량별 보기(ledger).
func TestUnifiedWaitingAndInUseAcrossAllFiveEndpoints(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 40, 0, 0, domain.KST)
	e := newDemoEnvAt(t, now)

	dp := e.get("/api/admin/dispatch?date=2026-12-21")
	dpSum := dp["summary"].(map[string]any)
	dpResSum := dp["reservationSummary"].(map[string]any)

	arMonth := e.get("/api/admin/reservations?month=2026-12")
	arSum := arMonth["summary"].(map[string]any)

	arToday := e.get("/api/admin/reservations?date=2026-12-21")
	arTodaySum := arToday["summary"].(map[string]any)

	ov := e.get("/api/admin/overview?month=2026-12&kind=corporate")
	ovTrips := ov["trips"].(map[string]any)
	ovReview := ov["review"].(map[string]any)

	pv := e.get("/api/admin/export/preview?form=logbook&month=2026-12")
	pvTrips := pv["trips"].(map[string]any)
	pvReview := pv["review"].(map[string]any)
	sheetsWaiting, sheetsInUse, sheetsLate := 0, 0, 0
	for _, rawSh := range pv["sheets"].([]any) {
		shm := rawSh.(map[string]any)
		sheetsWaiting += num(shm["waiting"])
		sheetsInUse += num(shm["inUse"])
		sheetsLate += num(shm["late"])
	}

	st := e.get("/api/stats?month=2026-12&kind=corporate")
	stTrips := st["trips"].(map[string]any)
	stReview := st["review"].(map[string]any)
	stSum := st["summary"].(map[string]any)

	lg := e.get("/api/admin/ledger?month=2026-12")
	ledgerWaiting := 0
	for _, rawV := range lg["vehicles"].([]any) {
		ledgerWaiting += num(rawV.(map[string]any)["waiting"])
	}

	// 확인 대기 counts finished trips only; overdue open trips (T11 on V03, T35 on V10)
	// are 반납 지연 on the dispatch board instead (same rule as the web's isWaitingTrip).
	adminTrips := getList(t, e, "/api/admin/trips?month=2026-12")
	manualWaiting := 0
	for _, tm := range adminTrips {
		if tm["status"] != "completed" || tm["reviewStatus"] == "confirmed" {
			continue
		}
		if tm["level"] == "check" || tm["level"] == "mismatch" {
			manualWaiting++
		}
	}
	if manualWaiting <= 0 {
		t.Fatalf("expected positive waiting trips, got %d", manualWaiting)
	}

	// 5-way "확인 대기" equality (+ ledger & admin/trips list).
	gotWaiting := map[string]int{
		"dispatch.summary.waiting":            num(dpSum["waiting"]),
		"dispatch.reservationSummary.waiting": num(dpResSum["waiting"]),
		"admin/reservations.summary.waiting":  num(arSum["waiting"]),
		"overview.review.waiting":             num(ovReview["waiting"]),
		"export/preview.unconfirmed":          num(pv["unconfirmed"]),
		"export/preview.review.waiting":       num(pvReview["waiting"]),
		"export/preview.sheets.waiting":       sheetsWaiting,
		"stats.review.waiting":                num(stReview["waiting"]),
		"stats.summary.waiting":               num(stSum["waiting"]),
		"stats.summary.unconfirmed":           num(stSum["unconfirmed"]),
		"ledger.vehicles.waiting":             ledgerWaiting,
	}
	for k, v := range gotWaiting {
		if v != manualWaiting {
			t.Fatalf("waiting mismatch at %s: got %d, want %d (all=%v)", k, v, manualWaiting, gotWaiting)
		}
	}

	// 5-way "운행 중"(inUse=1, late=2, inProgress=3) equality.
	wantInUse := num(dpSum["inUse"])
	wantLate := num(dpSum["late"])
	wantInProgress := num(dpSum["inProgress"])
	if wantInUse != 1 || wantLate != 2 || wantInProgress != 3 {
		t.Fatalf("expected demo open trips inUse=1 late=2 inProgress=3, got dispatch=%v", dpSum)
	}
	openChecks := []struct {
		name                string
		inUse, late, inProg int
	}{
		{"dispatch.summary", num(dpSum["inUse"]), num(dpSum["late"]), num(dpSum["inProgress"])},
		{"dispatch.reservationSummary", num(dpResSum["inUse"]), num(dpResSum["late"]), num(dpResSum["inProgress"])},
		{"admin/reservations?month", num(arSum["inUse"]), num(arSum["late"]), num(arSum["inProgress"])},
		{"admin/reservations?date", num(arTodaySum["inUse"]), num(arTodaySum["late"]), num(arTodaySum["inProgress"])},
		{"overview.trips", num(ovTrips["inUse"]), num(ovTrips["late"]), num(ovTrips["inProgress"])},
		{"export/preview.trips", num(pvTrips["inUse"]), num(pvTrips["late"]), num(pvTrips["inProgress"])},
		{"export/preview.sheets", sheetsInUse, sheetsLate, sheetsInUse + sheetsLate},
		{"stats.trips", num(stTrips["inUse"]), num(stTrips["late"]), num(stTrips["inProgress"])},
	}
	for _, c := range openChecks {
		if c.inUse != wantInUse || c.late != wantLate || c.inProg != wantInProgress {
			t.Fatalf("%s open-trip counts = (inUse=%d, late=%d, inProgress=%d), want (%d, %d, %d)",
				c.name, c.inUse, c.late, c.inProg, wantInUse, wantLate, wantInProgress)
		}
	}
}

// 2. AX-08, usertest #9:
// Corporate logbook export preview keeps 0-finished-row vehicles in sheets[]
// and never marks cars with in_use, late, gaps, waiting, or missing as "done".
func TestExportPreviewSheetsKeepZeroRowCarsAndNeverShowDoneWhenPending(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 40, 0, 0, domain.KST)
	e := newDemoEnvAt(t, now)

	// Register an active corporate vehicle with 0 trips in the month.
	c, vEmpty := e.do("POST", "/api/vehicles", map[string]any{
		"plateNo":  "11허1211",
		"model":    "투싼",
		"kind":     "corporate",
		"category": "SUV",
	})
	if c != 201 {
		t.Fatalf("create 0-trip corporate vehicle: %d %v", c, vEmpty)
	}
	vEmptyID := vEmpty["id"].(string)

	// The preview lists exactly the sheets of the downloaded file (QA: 12 vs 10).
	rec := e.raw("GET", "/api/admin/export?form=logbook&month=2026-12", nil)
	if rec.Code != 200 {
		t.Fatalf("export logbook: %d", rec.Code)
	}
	f, err := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	fileSheets := f.GetSheetList()

	pv := e.get("/api/admin/export/preview?form=logbook&month=2026-12")
	sheets := pv["sheets"].([]any)
	if len(sheets) != len(fileSheets) {
		t.Fatalf("preview has %d sheets, file %d: %v vs %v", len(sheets), len(fileSheets), sheets, fileSheets)
	}
	for i, raw := range sheets {
		if name := raw.(map[string]any)["name"]; name != fileSheets[i] {
			t.Fatalf("sheet %d: preview %v, file %q", i, name, fileSheets[i])
		}
	}

	byVeh := map[string]map[string]any{}
	for _, raw := range sheets {
		sh := raw.(map[string]any)
		vid, _ := sh["vehicleId"].(string)
		byVeh[vid] = sh
	}

	// V09: only an open multi-day trip (0 finished rows) → kept with rows=0, state="in_use".
	if sh := byVeh["V09"]; sh == nil || num(sh["rows"]) != 0 || sh["state"] != "in_use" || num(sh["inUse"]) != 1 {
		t.Fatalf("V09 sheet = %v, want rows=0 state=in_use inUse=1", byVeh["V09"])
	}
	// V10: only an overdue open trip (0 finished rows) → kept with rows=0, state="late", waiting=0
	// (an open trip is 반납 지연, not 확인 대기).
	if sh := byVeh["V10"]; sh == nil || num(sh["rows"]) != 0 || sh["state"] != "late" || num(sh["late"]) != 1 || num(sh["waiting"]) != 0 {
		t.Fatalf("V10 sheet = %v, want rows=0 state=late late=1 waiting=0", byVeh["V10"])
	}
	// V03: 1 confirmed finished trip + 1 overdue open trip → MUST NOT be "done"!
	if sh := byVeh["V03"]; sh == nil || sh["state"] != "late" || num(sh["late"]) != 1 || num(sh["waiting"]) != 0 {
		t.Fatalf("V03 sheet = %v, want state=late late=1 waiting=0", byVeh["V03"])
	}
	// V18 (스포티지): waiting=0 (info-only ORGANIZE_OVERDUE) but missing destination=1 → state="todo", NOT "done"!
	if sh := byVeh["V18"]; sh == nil || sh["state"] != "todo" || num(sh["missing"]) != 1 {
		t.Fatalf("V18 with missing destination must be state=todo, got %v", byVeh["V18"])
	}
	// V01 and V08 have unacknowledged ODO_GAP → state="todo", gaps > 0 (even if all trips were confirmed).
	for _, vid := range []string{"V01", "V08"} {
		sh := byVeh[vid]
		if sh == nil || sh["state"] != "todo" || num(sh["gaps"]) < 1 {
			t.Fatalf("%s with unacked gap must have state=todo and gaps>=1, got %v", vid, sh)
		}
	}
	// Confirm every finished trip on V08 without acknowledging its gap → still state="todo", NOT "done"!
	for _, tm := range getList(t, e, "/api/admin/trips?month=2026-12&vehicleId=V08") {
		if tm["status"] == "completed" {
			e.do("POST", "/api/admin/trips/"+tm["id"].(string)+"/confirm", map[string]any{"employeeId": "E06"})
		}
	}
	pvAfter := e.get("/api/admin/export/preview?form=logbook&month=2026-12")
	for _, raw := range pvAfter["sheets"].([]any) {
		sh := raw.(map[string]any)
		if sh["vehicleId"] == "V08" && sh["state"] == "done" {
			t.Fatalf("V08 with unacknowledged gap must never be marked done: %v", sh)
		}
	}
	// V04: all trips confirmed, 0 open, 0 gaps, 0 missing → state="done".
	if sh := byVeh["V04"]; sh == nil || sh["state"] != "done" {
		t.Fatalf("V04 clean confirmed vehicle must be state=done, got %v", byVeh["V04"])
	}
	// vEmptyID: 0 trips in month → an empty sheet (title and form only), in the
	// preview as in the file (서비스 주인 결정: 운행 없는 차도 시트).
	if sh := byVeh[vEmptyID]; sh == nil || num(sh["rows"]) != 0 || sh["state"] != "empty" {
		t.Fatalf("%s 0-trip vehicle must have an empty sheet, got %v", vEmptyID, byVeh[vEmptyID])
	}
	// Every corporate car not deleted has a sheet; personal cars do not.
	vs := getList(t, e, "/api/vehicles?includeInactive=true")
	corporate := 0
	for _, v := range vs {
		vid, _ := v["id"].(string)
		switch {
		case v["kind"] == "corporate":
			corporate++
			if byVeh[vid] == nil {
				t.Fatalf("corporate car %s (%v) has no sheet", vid, v["plateNo"])
			}
		case byVeh[vid] != nil:
			t.Fatalf("non-corporate car %s has a sheet: %v", vid, byVeh[vid])
		}
	}
	if len(sheets) != corporate {
		t.Fatalf("sheets %d, corporate cars %d", len(sheets), corporate)
	}
}

// 3. AX-02:
// Unrecorded odometer gaps (e.g. 8,105 → 48,210 = 40,105km) must NEVER be added
// into trip distance totals across overview, stats, ledger, export preview, or xlsx.
func TestOdometerGapNeverIncludedInDistanceTotals(t *testing.T) {
	e := newEnv(t) // e.now = 2026-12-19 13:00 KST; V04 lastOdo = 8105

	ovBefore := e.get("/api/admin/overview?month=2026-12&kind=corporate")
	stBefore := e.get("/api/stats?month=2026-12&kind=corporate")
	lgBefore := e.get("/api/admin/ledger/V04?month=2026-12")
	pvBefore := e.get("/api/admin/export/preview?form=logbook&month=2026-12")

	baseOvKm := num(ovBefore["totalKm"])
	baseStKm := num(stBefore["summary"].(map[string]any)["distanceKm"])
	baseLgKm := num(lgBefore["summary"].(map[string]any)["km"])
	basePvKm := num(pvBefore["totalKm"])

	// Create a completed trip 48,210 -> 48,262 (52km trip, 40,105km unrecorded gap).
	code, created := e.do("POST", "/api/trips", map[string]any{
		"vehicleId":             "V04",
		"employeeId":            "E02",
		"startOdo":              48210,
		"manualReason":          "테스트",
		"startedAt":             "2026-12-19T09:05:00+09:00",
		"endedAt":               "2026-12-19T09:18:00+09:00",
		"endOdo":                48262,
		"endPhotoMissingReason": "테스트",
		"destination":           "수원 협력사",
	})
	if code != 200 || num(created["distanceKm"]) != 52 || !has(created, "ODO_GAP") {
		t.Fatalf("create trip with 40,105km gap: code=%d trip=%v", code, created)
	}
	// Ensure no unapproved custom check code ("자릿수 오타 의심" etc.) was invented.
	for _, rawC := range created["checks"].([]any) {
		cm := rawC.(map[string]any)
		if strings.Contains(cm["reason"].(string), "자릿수") || strings.Contains(cm["code"].(string), "TYPO") {
			t.Fatalf("unexpected custom typo judgement invented against 17-final-scope.md: %v", cm)
		}
	}

	ovAfter := e.get("/api/admin/overview?month=2026-12&kind=corporate")
	stAfter := e.get("/api/stats?month=2026-12&kind=corporate")
	lgAfter := e.get("/api/admin/ledger/V04?month=2026-12")
	pvAfter := e.get("/api/admin/export/preview?form=logbook&month=2026-12")

	if got := num(ovAfter["totalKm"]) - baseOvKm; got != 52 {
		t.Fatalf("overview totalKm increased by %d, want 52 (gap leaked!)", got)
	}
	if got := num(stAfter["summary"].(map[string]any)["distanceKm"]) - baseStKm; got != 52 {
		t.Fatalf("stats distanceKm increased by %d, want 52 (gap leaked!)", got)
	}
	if got := num(lgAfter["summary"].(map[string]any)["km"]) - baseLgKm; got != 52 {
		t.Fatalf("ledger V04 km increased by %d, want 52 (gap leaked!)", got)
	}
	if num(lgAfter["summary"].(map[string]any)["gapKm"]) != 40105 {
		t.Fatalf("ledger V04 gapKm = %v, want 40105", lgAfter["summary"])
	}
	if got := num(pvAfter["totalKm"]) - basePvKm; got != 52 {
		t.Fatalf("export preview totalKm increased by %d, want 52 (gap leaked!)", got)
	}

	// Verify exported review xlsx subtotal only sums recorded trip distances.
	rec := e.raw("GET", "/api/admin/export?form=review&month=2026-12&kind=corporate", nil)
	if rec.Code != 200 {
		t.Fatalf("export review: %d", rec.Code)
	}
	f, err := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	totCell, _ := f.GetCellValue("목록", "I1", excelize.Options{RawCellValue: true})
	if totCell != itoa(basePvKm+52) {
		t.Fatalf("review xlsx I1 = %s, want %d", totCell, basePvKm+52)
	}
}

// 4 & 5. AX-32, AX-20, AX-03, usertest #4, #23, #24:
// Reservation list period (from/to & omitted=all), blockedBy prior unreturned driver,
// open-trip availability/conflict, and same-employee cross-vehicle overlap prevention.
func TestReservationsPeriodFilterBlockerAndCrossVehicleOverlap(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 40, 0, 0, domain.KST)
	e := newDemoEnvAt(t, now)
	internalID := regexp.MustCompile(`\b(T\d+|V\d+|R\d+)\b`)

	// Create a reservation in January 2027 to test omitted from/to vs filtered from/to.
	code, janRes := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId":   "V04",
		"employeeId":  "E05",
		"startAt":     "2027-01-05T10:00:00+09:00",
		"endAt":       "2027-01-05T12:00:00+09:00",
		"destination": "오창 사업장",
	})
	if code != 201 {
		t.Fatalf("create Jan reservation: %d %v", code, janRes)
	}
	allList := getList(t, e, "/api/reservations")
	decList := getList(t, e, "/api/reservations?from=2026-12-01&to=2026-12-31")
	janList := getList(t, e, "/api/reservations?from=2027-01-01&to=2027-01-31")
	if len(allList) != len(decList)+len(janList) || len(janList) != 1 {
		t.Fatalf("period filter mismatch: all=%d dec=%d jan=%d", len(allList), len(decList), len(janList))
	}

	// AX-20 / usertest #4: V03 is held by 최도윤's unreturned T11 (planned end 2026-12-19 15:00).
	// Active reservations on V03 must carry blockedBy with prior driver name & plannedEndAt.
	v03Res := getList(t, e, "/api/reservations?vehicleId=V03&status=active")
	if len(v03Res) == 0 {
		t.Fatalf("expected active reservation on V03 in demo scenario")
	}
	blk, _ := v03Res[0]["blockedBy"].(map[string]any)
	if blk == nil || blk["employeeName"] != "최도윤" || blk["plannedEndAt"] != "2026-12-19T15:00:00+09:00" ||
		blk["overdue"] != true || num(blk["lateMinutes"]) < 2500 {
		t.Fatalf("expected blockedBy on V03 active reservation, got %v", v03Res[0])
	}

	// AX-03 / usertest #23: V09 has an unreserved open multi-day trip until 2026-12-22 18:00.
	avail := e.get("/api/vehicles/V09/availability?from=2026-12-21T10:00:00%2B09:00&to=2026-12-21T12:00:00%2B09:00")
	if avail["available"] != false || avail["openTrip"] == nil || avail["conflict"] == nil || len(avail["reservations"].([]any)) == 0 {
		t.Fatalf("V09 availability must reflect open multi-day trip: %v", avail)
	}
	if c, body := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId":   "V09",
		"employeeId":  "E05",
		"startAt":     "2026-12-21T10:00:00+09:00",
		"endAt":       "2026-12-21T12:00:00+09:00",
		"destination": "판교",
	}); c != 409 || body["code"] != "RESERVATION_CONFLICT" {
		t.Fatalf("booking V09 during open multi-day trip must fail with 409, got %d %v", c, body)
	}

	// usertest #24: Same employee booking a different vehicle at overlapping time is rejected (409).
	c1, r1 := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId":   "V17",
		"employeeId":  "E05",
		"startAt":     "2026-12-23T14:00:00+09:00",
		"endAt":       "2026-12-23T15:00:00+09:00",
		"destination": "판교",
	})
	if c1 != 201 {
		t.Fatalf("first booking on V17: %d %v", c1, r1)
	}
	c2, r2 := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId":   "V04",
		"employeeId":  "E05",
		"startAt":     "2026-12-23T14:30:00+09:00",
		"endAt":       "2026-12-23T15:30:00+09:00",
		"destination": "수원",
	})
	if c2 != 409 || r2["code"] != "EMPLOYEE_RESERVATION_CONFLICT" {
		t.Fatalf("same-person overlapping reservation on another car must be 409 EMPLOYEE_RESERVATION_CONFLICT, got %d %v", c2, r2)
	}
	msg, _ := r2["message"].(string)
	if !strings.Contains(msg, "그랜저") || internalID.MatchString(msg) {
		t.Fatalf("expected conflict message naming 그랜저 without internal IDs, got %q", msg)
	}
	// Non-overlapping booking on another car by E05 succeeds, and PATCH into the overlapping slot fails.
	c3, r3 := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId":   "V04",
		"employeeId":  "E05",
		"startAt":     "2026-12-23T16:00:00+09:00",
		"endAt":       "2026-12-23T17:00:00+09:00",
		"destination": "수원",
	})
	if c3 != 201 {
		t.Fatalf("non-overlapping booking on V04: %d %v", c3, r3)
	}
	c4, r4 := e.do("PATCH", "/api/reservations/"+r3["id"].(string), map[string]any{
		"employeeId": "E05",
		"startAt":    "2026-12-23T14:15:00+09:00",
		"endAt":      "2026-12-23T15:15:00+09:00",
	})
	if c4 != 409 || r4["code"] != "EMPLOYEE_RESERVATION_CONFLICT" {
		t.Fatalf("PATCH into overlapping cross-vehicle slot must fail with 409, got %d %v", c4, r4)
	}
}

// 6. AX-04, usertest #15:
// organize suggestedDestination is populated ONLY when a linked reservation has
// a destination, never falling back to the driver's previous trip destination.
func TestOrganizeSuggestedDestinationOnlyFromReservation(t *testing.T) {
	e := newEnv(t) // E01 already has earlier completed trips with destinations (e.g. 판교 연구소).

	// 1. Unreserved trip with empty destination → suggestedDestination must be "".
	c, st := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId":    "V04",
		"employeeId":   "E01",
		"startOdo":     8105,
		"manualReason": "무예약 출발",
	})
	if c != 200 {
		t.Fatalf("unreserved start: %d %v", c, st)
	}
	e.now = e.now.Add(20 * time.Minute)
	c, ended := e.do("POST", "/api/trips/"+st["id"].(string)+"/end", map[string]any{
		"employeeId":            "E01",
		"endOdo":                8120,
		"endPhotoMissingReason": "도착",
		"destination":           "",
	})
	if c != 200 {
		t.Fatalf("unreserved end: %d %v", c, ended)
	}
	org := e.get("/api/trips/organize?employeeId=E01")
	foundUnreserved := false
	for _, raw := range org["pending"].([]any) {
		pm := raw.(map[string]any)
		if pm["id"] == st["id"] {
			foundUnreserved = true
			if pm["suggestedDestination"] != "" {
				t.Fatalf("unreserved pending trip must have empty suggestedDestination, got %q", pm["suggestedDestination"])
			}
		}
	}
	if !foundUnreserved {
		t.Fatalf("expected unreserved trip %v in pending: %v", st["id"], org["pending"])
	}

	// 2. Reserved trip with reservation destination "판교 연구소" (R05 on V01 for E01) → suggestedDestination == "판교 연구소".
	e.now = time.Date(2026, 12, 19, 13, 30, 0, 0, domain.KST)
	c, stRes := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId":     "V01",
		"employeeId":    "E01",
		"reservationId": "R05",
		"startOdo":      25143,
		"manualReason":  "예약 출발",
	})
	if c != 200 {
		t.Fatalf("reserved start: %d %v", c, stRes)
	}
	e.now = e.now.Add(30 * time.Minute)
	c, _ = e.do("POST", "/api/trips/"+stRes["id"].(string)+"/end", map[string]any{
		"employeeId":            "E01",
		"endOdo":                25170,
		"endPhotoMissingReason": "예약 도착",
		"destination":           "",
	})
	if c != 200 {
		t.Fatalf("reserved end: %d", c)
	}
	org2 := e.get("/api/trips/organize?employeeId=E01")
	foundReserved := false
	for _, raw := range org2["pending"].([]any) {
		pm := raw.(map[string]any)
		if pm["id"] == stRes["id"] {
			foundReserved = true
			if pm["suggestedDestination"] != "판교 연구소" {
				t.Fatalf("reserved pending trip must suggest reservation destination '판교 연구소', got %q", pm["suggestedDestination"])
			}
		}
	}
	if !foundReserved {
		t.Fatalf("expected reserved trip %v in pending: %v", stRes["id"], org2["pending"])
	}
}

// 7. usertest #1, #3, #13, #14, #66 & AX-46, AX-49, AX-62:
// Empty startOdo 400 validation, Vehicle.legalAlert, OPEN_TOO_LONG actual elapsed
// duration, next-day dispatch unreturned late bars, stats period requestedTo,
// who-drove stops + V09 destination, and EV maintenance guard.
func TestEmptyStartOdoVehicleLegalAlertElapsedOverdueAndNextDayDispatch(t *testing.T) {
	now := time.Date(2026, 12, 21, 9, 0, 0, 0, domain.KST)
	e := newDemoEnvAt(t, now)

	// usertest #1: Clearing startOdo after photo extraction must return 400 (never silently save AI value).
	_, ph := e.photo("V04", "start", 42, nil)
	for name, payload := range map[string]map[string]any{
		"explicit null with photo": {
			"vehicleId": "V04", "employeeId": "E02", "startPhotoId": ph["photoId"], "startOdo": nil,
		},
		"empty string with photo": {
			"vehicleId": "V04", "employeeId": "E02", "startPhotoId": ph["photoId"], "startOdo": "",
		},
		"driver UI cleared input (startEntryMs with done photo)": {
			"vehicleId": "V04", "employeeId": "E02", "startPhotoId": ph["photoId"], "startEntryMs": 1500,
		},
		"manual mode without startOdo": {
			"vehicleId": "V04", "employeeId": "E02", "manualReason": "계기판 안 보임",
		},
		"explicit null without photo": {
			"vehicleId": "V02", "employeeId": "E02", "startOdo": nil,
		},
	} {
		code, body := e.do("POST", "/api/trips/start", payload)
		if code != 400 || body["field"] != "startOdo" {
			t.Fatalf("%s: expected 400 field=startOdo, got %d %v", name, code, body)
		}
	}
	// Also reject explicit null startOdo on POST /api/trips, /end, /organize, and PATCH /api/admin/trips/{id}.
	if code, body := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V04", "employeeId": "E02", "startOdo": nil, "endOdo": 8200,
	}); code != 400 || body["field"] != "startOdo" {
		t.Fatalf("POST /api/trips null startOdo: %d %v", code, body)
	}
	if code, body := e.do("PATCH", "/api/admin/trips/T09", map[string]any{
		"employeeId": "E06", "startOdo": nil, "endOdo": 8105,
	}); code != 400 || body["field"] != "startOdo" {
		t.Fatalf("PATCH /api/admin/trips null startOdo: %d %v", code, body)
	}
	if code, res := e.do("POST", "/api/trips/organize", map[string]any{
		"employeeId": "E05",
		"items":      []any{map[string]any{"tripId": "T09", "startOdo": nil}},
	}); code != 200 || num(res["failed"]) != 1 {
		t.Fatalf("POST /api/trips/organize null startOdo: %d %v", code, res)
	}

	// usertest #3: V01 (K5, inspectionDueAt 2026-10-20) carries legalAlert with expired=true.
	v01 := e.get("/api/vehicles/V01")
	la, _ := v01["legalAlert"].(map[string]any)
	if la == nil || la["level"] != "overdue" || la["kind"] != "inspection" || la["label"] != "정기검사" || la["expired"] != true {
		t.Fatalf("V01 legalAlert = %v, want overdue expired inspection", v01["legalAlert"])
	}
	foundInList := false
	for _, vm := range getList(t, e, "/api/vehicles?includeInactive=true") {
		if vm["id"] == "V01" {
			foundInList = true
			if vm["legalAlert"] == nil {
				t.Fatalf("GET /api/vehicles V01 missing legalAlert: %v", vm)
			}
		}
	}
	if !foundInList {
		t.Fatal("V01 not found in GET /api/vehicles")
	}

	// usertest #13: T11 (R04 ended 2026-12-19 15:00) at 2026-12-21 09:00 is 1일 18시간 overdue.
	t11 := e.get("/api/trips/T11")
	gotReason := reasonOf(t11, "OPEN_TOO_LONG")
	if !strings.Contains(gotReason, "1일 18시간이 지났는데") || strings.Contains(gotReason, "30분이 지났는데") {
		t.Fatalf("T11 OPEN_TOO_LONG reason must reflect actual elapsed 1일 18시간, got %q", gotReason)
	}

	// usertest #14: Next-day dispatch (?date=2026-12-22) must retain unreturned overdue bars (V03 & V10).
	dpTomorrow := e.get("/api/admin/dispatch?date=2026-12-22")
	sumTomorrow := dpTomorrow["summary"].(map[string]any)
	if num(sumTomorrow["late"]) != 2 {
		t.Fatalf("tomorrow dispatch must retain 2 unreturned late trips, got summary=%v", sumTomorrow)
	}
	lateVehsTomorrow := map[string]bool{}
	for _, rawV := range dpTomorrow["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		for _, rawB := range vm["bars"].([]any) {
			bm := rawB.(map[string]any)
			if bm["state"] == "late" {
				lateVehsTomorrow[vm["vehicleId"].(string)] = true
			}
		}
	}
	if !lateVehsTomorrow["V03"] || !lateVehsTomorrow["V10"] {
		t.Fatalf("tomorrow dispatch bars missing overdue V03/V10: %v", lateVehsTomorrow)
	}

	// AX-46: stats period clamped to today exposes requestedTo and clampedToToday.
	st := e.get("/api/stats?month=2026-12&kind=corporate")
	per := st["period"].(map[string]any)
	if per["from"] != "2026-12-01" || per["to"] != "2026-12-21" || per["requestedTo"] != "2026-12-31" || per["clampedToToday"] != true {
		t.Fatalf("unexpected stats period clamping metadata: %v", per)
	}

	// AX-49 & AX-62: V09 multi-day trip has destination="대전 지사", and who-drove includes stops[].
	wd := e.get("/api/admin/who-drove?vehicleId=V09&at=2026-12-21T09:00:00%2B09:00")
	wdTrips := wd["trips"].([]any)
	if len(wdTrips) != 1 {
		t.Fatalf("who-drove V09 trips = %v", wdTrips)
	}
	wdt := wdTrips[0].(map[string]any)
	if wdt["destination"] != "대전 지사" || wdt["stops"] == nil {
		t.Fatalf("who-drove V09 expected destination='대전 지사' and non-nil stops, got %v", wdt)
	}

	// usertest #66: EV V03 (아이오닉 5) has no engine oil history and rejects engine oil maintenance POST.
	for _, mm := range getList(t, e, "/api/vehicles/V03/maintenance") {
		if mm["item"] == "엔진오일·필터" {
			t.Fatalf("EV V03 fixture must not contain 엔진오일·필터: %v", mm)
		}
	}
	if code, body := e.do("POST", "/api/vehicles/V03/maintenance", map[string]any{
		"date": "2026-12-21", "item": "엔진오일·필터", "cost": 80000,
	}); code != 400 || body["field"] != "item" {
		t.Fatalf("EV engine oil POST must be 400 field=item, got %d %v", code, body)
	}
}
