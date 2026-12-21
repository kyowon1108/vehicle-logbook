package api

import (
	"encoding/json"
	"fmt"
	"net/url"
	"reflect"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// S2: who-drove covering, nearest within ±3h, none outside ±3h, and optional vehicle filter.
func TestWhoDrove(t *testing.T) {
	e := newEnv(t)

	// 1. Covering trip + covering reservation (spaces in plate are ignored).
	cov := e.get("/api/admin/who-drove?plate=" + url.QueryEscape("12가 3456") + "&at=2026-12-18T14:20")
	if cov["vehicle"].(map[string]any)["id"] != "V01" {
		t.Fatalf("vehicle: %v", cov["vehicle"])
	}
	trips := cov["trips"].([]any)
	if len(trips) != 1 {
		t.Fatalf("covering trips: %v", trips)
	}
	tr0 := trips[0].(map[string]any)
	if tr0["tripId"] != "T02" || tr0["employeeName"] != "이수아" || tr0["match"] != "covering" ||
		tr0["startAt"] != "2026-12-18T14:00:00+09:00" || tr0["endAt"] != "2026-12-18T15:15:00+09:00" {
		t.Fatalf("covering trip item: %v", tr0)
	}
	res := cov["reservations"].([]any)
	if len(res) != 1 || res[0].(map[string]any)["id"] != "R03" {
		t.Fatalf("covering reservation: %v", res)
	}

	// 2. No covering trip, nearest within ±3h (T01 ended 10:30 = 1h30m away, T02 started 14:00 = 2h away) + R02 covering 12:00.
	near := e.get("/api/admin/who-drove?plate=" + url.QueryEscape("12가3456") + "&at=2026-12-18T12:00")
	nt := near["trips"].([]any)
	if len(nt) != 1 || nt[0].(map[string]any)["tripId"] != "T01" || nt[0].(map[string]any)["match"] != "nearest" {
		t.Fatalf("nearest trip: %v", nt)
	}
	if b, a := near["before"].(map[string]any), near["after"].(map[string]any); b["tripId"] != "T01" || a["tripId"] != "T02" || b["match"] != "before" || a["match"] != "after" {
		t.Fatalf("before/after at 12:00: %v %v", near["before"], near["after"])
	}
	if cov["before"] != nil || cov["after"] != nil {
		t.Fatalf("covering search has no before/after: %v %v", cov["before"], cov["after"])
	}
	nr := near["reservations"].([]any)
	if len(nr) != 1 || nr[0].(map[string]any)["id"] != "R02" || nr[0].(map[string]any)["employeeName"] != "김지호" {
		t.Fatalf("unrecorded reservation at 12:00: %v", nr)
	}

	// 3. Outside ±3h → empty arrays, never null.
	none := e.get("/api/admin/who-drove?plate=" + url.QueryEscape("12가3456") + "&at=2026-12-18T03:00")
	if len(none["trips"].([]any)) != 0 || len(none["reservations"].([]any)) != 0 {
		t.Fatalf("want empty outside ±3h: %v", none)
	}
	// ...but the closest later trip of that car is still given (no window).
	if none["before"] != nil || none["after"].(map[string]any)["tripId"] != "T01" {
		t.Fatalf("before/after at 03:00: %v %v", none["before"], none["after"])
	}

	// 4. Vehicle omitted → searches across all vehicles (vehicle: null).
	all := e.get("/api/admin/who-drove?at=2026-12-18T09:45")
	if all["vehicle"] != nil || len(all["trips"].([]any)) < 3 {
		t.Fatalf("all-vehicle search at 09:45: %v", all)
	}

	// 5. Missing or invalid at → 400 BAD_REQUEST on field "at".
	if code, body := e.do("GET", "/api/admin/who-drove?plate=12가3456", nil); code != 400 || body["field"] != "at" {
		t.Fatalf("missing at: %d %v", code, body)
	}
	if code, body := e.do("GET", "/api/admin/who-drove?at=not-a-date", nil); code != 400 || body["field"] != "at" {
		t.Fatalf("bad at: %d %v", code, body)
	}
}

// S3: record-requests grouping per employee, kind classification, and auto-closing on resolution.
func TestRecordRequestsGroupingAndAutoClose(t *testing.T) {
	e := newEnv(t)
	if ok, err := e.s.SeedScenarios(e.now); err != nil || !ok {
		t.Fatalf("seed scenarios: %v %v", ok, err)
	}

	// Collect seeded trips by vehicle to exercise all 5 kinds:
	// - V07 (E01): destination_empty
	// - V08 open-closed trip of E01: supplement
	// - V10 (E04): arrival_missing
	// - T90 (E04): mismatch
	// - V18 (E05): organize_overdue
	allTrips := []map[string]any{}
	json.Unmarshal(e.raw("GET", "/api/trips", nil).Body.Bytes(), &allTrips)
	var tDestEmpty, tSupplement, tArrivalMissing, tOverdue string
	for _, tr := range allTrips {
		switch tr["vehicleId"] {
		case "V07":
			tDestEmpty = tr["id"].(string)
		case "V08":
			if tr["needsSupplement"] == true {
				tSupplement = tr["id"].(string)
			}
		case "V10":
			tArrivalMissing = tr["id"].(string)
		case "V18":
			tOverdue = tr["id"].(string)
		}
	}
	if tDestEmpty == "" || tSupplement == "" || tArrivalMissing == "" || tOverdue == "" {
		t.Fatalf("missing scenario trips: dest=%q sup=%q arr=%q ovd=%q", tDestEmpty, tSupplement, tArrivalMissing, tOverdue)
	}

	code, created := e.do("POST", "/api/admin/record-requests", map[string]any{
		"tripIds": []string{tDestEmpty, tArrivalMissing, tSupplement, "T90", tOverdue},
		"note":    "12월 마감 전 기록을 채워 주세요.",
	})
	if code != 200 {
		t.Fatalf("create requests: %d %v", code, created)
	}
	reqs := created["requests"].([]any)
	// Grouped into 3 employees: E01 (2 items), E04 (2 items), E05 (1 item).
	if len(reqs) != 3 {
		t.Fatalf("want 3 employee groups, got %d: %v", len(reqs), reqs)
	}

	// Verify E01's open request on driver home endpoint.
	e01Open := e.get("/api/record-requests?employeeId=E01")["requests"].([]any)
	if len(e01Open) != 1 {
		t.Fatalf("E01 open requests: %v", e01Open)
	}
	r01 := e01Open[0].(map[string]any)
	if r01["resolvedAt"] != nil || len(r01["items"].([]any)) != 2 {
		t.Fatalf("E01 request: %v", r01)
	}
	kinds := map[string]string{}
	for _, raw := range r01["items"].([]any) {
		it := raw.(map[string]any)
		kinds[it["tripId"].(string)] = it["kind"].(string)
	}
	if kinds[tDestEmpty] != "destination_empty" || kinds[tSupplement] != "supplement" {
		t.Fatalf("E01 item kinds: %v", kinds)
	}

	// Resolve 1 of E01's 2 items (organize V07 destination): request stays open until both resolve.
	code, _ = e.do("POST", "/api/trips/organize", map[string]any{
		"employeeId": "E01",
		"items":      []any{map[string]any{"tripId": tDestEmpty, "destination": "수원 고객사"}},
	})
	if code != 200 {
		t.Fatalf("organize V07: %d", code)
	}
	if stillOpen := e.get("/api/record-requests?employeeId=E01")["requests"].([]any); len(stillOpen) != 1 {
		t.Fatalf("request should stay open while supplement remains: %v", stillOpen)
	}

	// Resolve E01's 2nd item (supplement V08) → request auto-closes (resolvedAt != nil).
	code, _ = e.do("POST", "/api/trips/"+tSupplement+"/supplement", map[string]any{
		"employeeId":  "E01",
		"destination": "평택 사업장",
	})
	if code != 200 {
		t.Fatalf("supplement V08: %d", code)
	}
	if after := e.get("/api/record-requests?employeeId=E01")["requests"].([]any); len(after) != 0 {
		t.Fatalf("E01 request should auto-close after both items filled: %v", after)
	}

	// Resolve E05's organize_overdue item and E04's arrival_missing + mismatch items.
	e.do("POST", "/api/trips/organize", map[string]any{
		"employeeId": "E05",
		"items":      []any{map[string]any{"tripId": tOverdue, "destination": "판교 연구소"}},
	})
	if after := e.get("/api/record-requests?employeeId=E05")["requests"].([]any); len(after) != 0 {
		t.Fatalf("E05 overdue request should auto-close: %v", after)
	}

	e.do("POST", "/api/admin/trips/"+tArrivalMissing+"/close", map[string]any{
		"employeeId": "E06", "endOdo": 67540, "reason": "반납 확인",
	})
	e.do("POST", "/api/admin/trips/T90/confirm", map[string]any{"employeeId": "E06"})
	if after := e.get("/api/record-requests?employeeId=E04")["requests"].([]any); len(after) != 0 {
		t.Fatalf("E04 request should auto-close: %v", after)
	}

	// Admin list shows all 3 requests with resolvedAt populated.
	adminList := e.get("/api/admin/record-requests?month=2026-12")["requests"].([]any)
	if len(adminList) != 3 {
		t.Fatalf("admin record-requests count = %d, want 3", len(adminList))
	}
	for _, raw := range adminList {
		if raw.(map[string]any)["resolvedAt"] == nil {
			t.Fatalf("expected resolvedAt on closed request: %v", raw)
		}
	}
}

// S4: overview, stats, and export/preview report the exact same counts, km, waiting, gaps, and basis.
func TestOverviewStatsAndExportPreviewAgree(t *testing.T) {
	e := newEnv(t)
	if ok, err := e.s.SeedScenarios(e.now); err != nil || !ok {
		t.Fatalf("seed scenarios: %v %v", ok, err)
	}
	// Add edge cases that historically caused drift across endpoints:
	// 1) A cancelled trip in December (must increment cancelled only, excluded everywhere else).
	_, stTrip := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V01", "employeeId": "E02", "startOdo": 25143, "manualReason": "테스트"})
	e.do("POST", "/api/trips/"+stTrip["id"].(string)+"/cancel", map[string]any{"employeeId": "E02", "reason": "일정 취소"})
	// 2) Confirm an existing check-level trip (T03: AI_EDITED) — must drop out of waiting on all three!
	e.do("POST", "/api/admin/trips/T03/confirm", map[string]any{"employeeId": "E06"})
	// 3) A completed corporate trip whose arrival reading failed (EndOdo == nil → ODO_MISSING).
	err := e.s.st.Do(func(tx *store.Tx) error {
		ended := "2026-12-19T12:30:00+09:00"
		tr := &domain.Trip{
			ID: "T999", VehicleID: "V04", Kind: "corporate", PlateNo: "78라9012", Model: "투싼",
			EmployeeID: "E05", EmployeeName: "정하린", Department: "연구개발팀",
			Origin: "용인 본사", Destination: "수원 센터",
			StartedAt: "2026-12-19T11:30:00+09:00", EndedAt: &ended,
			StartOdo: domain.Ptr(8105), EndOdo: nil,
			StartOdoSource: domain.SourceCarried, EndOdoSource: domain.SourcePhoto,
			EndReading: domain.ReadingFailed, Status: domain.TripCompleted, ReviewStatus: "unconfirmed",
			Checks: []domain.TripCheck{{Code: "ODO_MISSING", Level: "check", Reason: "도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요."}},
			Level:  "check",
		}
		return tx.PutTrip(tr)
	})
	if err != nil {
		t.Fatal(err)
	}
	// Advance clock past R04's scheduled return (15:00) so overdueReturns is populated too.
	e.now = time.Date(2026, 12, 19, 15, 45, 0, 0, domain.KST)

	// GET /api/admin/overview defaults kind to "corporate" (15-admin-rework-spec §3.1),
	// whereas /api/stats and /api/trips/export/preview?form=review without kind cover all vehicles.
	ovDefault := e.get("/api/admin/overview?month=2026-12")
	ovCorp := e.get("/api/admin/overview?month=2026-12&kind=corporate")
	if !reflect.DeepEqual(ovDefault["trips"], ovCorp["trips"]) ||
		!reflect.DeepEqual(ovDefault["review"], ovCorp["review"]) ||
		!reflect.DeepEqual(ovDefault["gaps"], ovCorp["gaps"]) ||
		num(ovDefault["totalKm"]) != num(ovCorp["totalKm"]) {
		t.Fatalf("overview default kind must match corporate:\ndefault=%v\ncorp=%v", ovDefault, ovCorp)
	}
	stAll := e.get("/api/stats?month=2026-12")
	pvReviewAll := e.get("/api/trips/export/preview?form=review&month=2026-12")
	if !reflect.DeepEqual(stAll["trips"], pvReviewAll["trips"]) ||
		!reflect.DeepEqual(stAll["review"], pvReviewAll["review"]) ||
		!reflect.DeepEqual(stAll["gaps"], pvReviewAll["gaps"]) {
		t.Fatalf("unfiltered stats vs review preview mismatch:\nst=%v\npv=%v", stAll, pvReviewAll)
	}

	for _, kind := range []string{"corporate", "personal"} {
		kParam := "&kind=" + kind
		ov := e.get("/api/admin/overview?month=2026-12" + kParam)
		st := e.get("/api/stats?from=2026-12-01&to=2026-12-31" + kParam)
		stMonth := e.get("/api/stats?month=2026-12" + kParam)
		pvReview := e.get("/api/trips/export/preview?form=review&month=2026-12" + kParam)

		if ov["basis"] != countingBasis || st["basis"] != countingBasis || pvReview["basis"] != countingBasis {
			t.Fatalf("kind=%q basis mismatch: ov=%v st=%v pv=%v", kind, ov["basis"], st["basis"], pvReview["basis"])
		}
		if !reflect.DeepEqual(st["trips"], stMonth["trips"]) || !reflect.DeepEqual(st["summary"], stMonth["summary"]) {
			t.Fatalf("kind=%q stats month vs from/to differed: %v vs %v", kind, st, stMonth)
		}
		if !reflect.DeepEqual(ov["trips"], st["trips"]) || !reflect.DeepEqual(ov["trips"], pvReview["trips"]) {
			t.Fatalf("kind=%q trips mismatch:\nov=%v\nst=%v\npv=%v", kind, ov["trips"], st["trips"], pvReview["trips"])
		}
		if !reflect.DeepEqual(ov["review"], st["review"]) || !reflect.DeepEqual(ov["review"], pvReview["review"]) {
			t.Fatalf("kind=%q review mismatch:\nov=%v\nst=%v\npv=%v", kind, ov["review"], st["review"], pvReview["review"])
		}
		if !reflect.DeepEqual(ov["gaps"], st["gaps"]) || !reflect.DeepEqual(ov["gaps"], pvReview["gaps"]) {
			t.Fatalf("kind=%q gaps mismatch:\nov=%v\nst=%v\npv=%v", kind, ov["gaps"], st["gaps"], pvReview["gaps"])
		}

		ovTrips := ov["trips"].(map[string]any)
		ovRev := ov["review"].(map[string]any)
		ovGaps := ov["gaps"].(map[string]any)
		stSum := st["summary"].(map[string]any)

		if num(ov["totalKm"]) != num(stSum["distanceKm"]) || num(ov["totalKm"]) != num(pvReview["totalKm"]) {
			t.Fatalf("kind=%q km mismatch: ov=%v st=%v pv=%v", kind, ov["totalKm"], stSum["distanceKm"], pvReview["totalKm"])
		}
		if num(ovTrips["done"]) != num(stSum["trips"]) {
			t.Fatalf("kind=%q done=%v vs stats.summary.trips=%v", kind, ovTrips["done"], stSum["trips"])
		}
		if num(pvReview["count"]) != num(ovTrips["total"]) {
			t.Fatalf("kind=%q review preview count=%v vs overview total=%v", kind, pvReview["count"], ovTrips["total"])
		}
		if num(ovRev["waiting"]) != num(stSum["waiting"]) ||
			num(ovRev["waiting"]) != num(stSum["waitingCount"]) ||
			num(ovRev["check"]) != num(stSum["checkCount"]) ||
			num(ovRev["mismatch"]) != num(stSum["mismatchCount"]) ||
			num(ovGaps["count"]) != num(stSum["gapCount"]) ||
			num(ovGaps["km"]) != num(stSum["gapKm"]) {
			t.Fatalf("kind=%q summary review/gap mismatch: ovRev=%v ovGaps=%v stSum=%v", kind, ovRev, ovGaps, stSum)
		}

		if kind == "corporate" {
			pvLogbook := e.get("/api/trips/export/preview?form=logbook&month=2026-12")
			if !reflect.DeepEqual(ov["trips"], pvLogbook["trips"]) ||
				!reflect.DeepEqual(ov["review"], pvLogbook["review"]) ||
				!reflect.DeepEqual(ov["gaps"], pvLogbook["gaps"]) {
				t.Fatalf("logbook preview scope mismatch: ov=%v pv=%v", ov, pvLogbook)
			}
			if num(pvLogbook["count"])+num(pvLogbook["excluded"]) != num(ovTrips["total"]) {
				t.Fatalf("logbook count(%v)+excluded(%v) != total(%v)", pvLogbook["count"], pvLogbook["excluded"], ovTrips["total"])
			}
			if num(pvLogbook["totalKm"]) != num(ov["totalKm"]) {
				t.Fatalf("logbook totalKm(%v) != overview totalKm(%v)", pvLogbook["totalKm"], ov["totalKm"])
			}
		}
	}

	// Verify overdueReturns, outNow, and USUAL_FAR in seeded data.
	ov := e.get("/api/admin/overview?month=2026-12")
	overdue := ov["overdueReturns"].([]any)
	if len(overdue) == 0 || overdue[0].(map[string]any)["reservationId"] != "R04" || num(overdue[0].(map[string]any)["minutesLate"]) != 45 {
		t.Fatalf("overdueReturns = %v", overdue)
	}
	if len(ov["outNow"].([]any)) < 3 {
		t.Fatalf("outNow = %v", ov["outNow"])
	}
	rt := ov["requestTargets"].(map[string]any)["byKind"].(map[string]any)
	for _, k := range []string{"arrival_missing", "destination_empty", "supplement", "organize_overdue", "mismatch"} {
		if num(rt[k]) < 1 {
			t.Errorf("expected at least 1 requestTarget of kind %s in seeded overview, got %v", k, rt)
		}
	}
}

// S5: export/preview?sheet= returns the exact same cells as the downloaded Excel workbook, caps at 50 rows, and lists warnings.
func TestExportPreviewTableMatchesExcel(t *testing.T) {
	e := newEnv(t)

	// 1. Logbook sheets: compare every cell against WriteLogbook rows (A5..L).
	fLog, _ := exportFile(t, e, "form=logbook&from=2026-12-01&to=2026-12-31")
	pLog0 := e.get("/api/trips/export/preview?form=logbook&from=2026-12-01&to=2026-12-31")
	if len(pLog0["warnings"].([]any)) == 0 {
		t.Fatalf("expected warnings on unconfirmed/excluded logbook scope: %v", pLog0)
	}
	for _, rawSh := range pLog0["sheets"].([]any) {
		shName := rawSh.(map[string]any)["name"].(string)
		pv := e.get("/api/trips/export/preview?form=logbook&from=2026-12-01&to=2026-12-31&sheet=" + url.QueryEscape(shName))
		tb := pv["table"].(map[string]any)
		if tb["sheet"] != shName {
			t.Fatalf("table.sheet = %v, want %s", tb["sheet"], shName)
		}
		rows := tb["rows"].([]any)
		cols := tb["columns"].([]any)
		if len(cols) != 12 || cols[8].(map[string]any)["align"] != "right" || cols[9].(map[string]any)["align"] != "left" {
			t.Fatalf("logbook columns: %v", cols)
		}
		for rIdx, rawRow := range rows {
			excelRow := 5 + rIdx
			cells := rawRow.([]any)
			for cIdx := 0; cIdx < 12; cIdx++ {
				colLetter := string(rune('A' + cIdx))
				want, err := fLog.GetCellValue(shName, fmt.Sprintf("%s%d", colLetter, excelRow))
				if err != nil {
					t.Fatal(err)
				}
				if got := cells[cIdx].(string); got != want {
					t.Errorf("logbook %s!%s%d: preview=%q excel=%q", shName, colLetter, excelRow, got, want)
				}
			}
		}
	}

	// 2. Review sheets (목록, 차량별, 사람별, 조건): compare every cell and totals against WriteReview.
	fRev, _ := exportFile(t, e, "form=review&from=2026-12-01&to=2026-12-31")
	for _, shName := range []string{"목록", "차량별", "사람별", "조건"} {
		pv := e.get("/api/trips/export/preview?form=review&from=2026-12-01&to=2026-12-31&sheet=" + url.QueryEscape(shName))
		tb := pv["table"].(map[string]any)
		allExcelRows, err := fRev.GetRows(shName)
		if err != nil {
			t.Fatal(err)
		}
		startIdx := 2 // row 1 = totals, row 2 = headers, row 3+ = data
		if shName == "조건" {
			startIdx = 1 // row 1 = headers, row 2+ = data
		}
		cols := tb["columns"].([]any)
		rows := tb["rows"].([]any)
		if len(rows) != len(allExcelRows)-startIdx {
			t.Fatalf("review %s row count: preview=%d excel=%d", shName, len(rows), len(allExcelRows)-startIdx)
		}
		for rIdx, rawRow := range rows {
			padded := make([]string, len(cols))
			copy(padded, allExcelRows[startIdx+rIdx])
			cells := rawRow.([]any)
			for cIdx := range cols {
				if cells[cIdx].(string) != padded[cIdx] {
					t.Errorf("review %s row %d col %d: preview=%q excel=%q", shName, rIdx, cIdx, cells[cIdx], padded[cIdx])
				}
			}
		}
		if shName != "조건" {
			totRow := make([]string, len(cols))
			copy(totRow, allExcelRows[0])
			totals := tb["totals"].([]any)
			for cIdx := range cols {
				// Excel cached formula values (<v>) omit thousands separators; compare normalized digits.
				gotNorm := strings.ReplaceAll(totals[cIdx].(string), ",", "")
				wantNorm := strings.ReplaceAll(totRow[cIdx], ",", "")
				if gotNorm != wantNorm {
					t.Errorf("review %s total col %d: preview=%q excel=%q", shName, cIdx, totals[cIdx], totRow[cIdx])
				}
			}
		}
	}

	// 2b. Personal sheets: compare preview table rows and totals against WritePersonal.
	fPer, _ := exportFile(t, e, "form=personal&from=2026-12-01&to=2026-12-31")
	pPer0 := e.get("/api/trips/export/preview?form=personal&from=2026-12-01&to=2026-12-31")
	for _, rawSh := range pPer0["sheets"].([]any) {
		shName := rawSh.(map[string]any)["name"].(string)
		pv := e.get("/api/trips/export/preview?form=personal&from=2026-12-01&to=2026-12-31&sheet=" + url.QueryEscape(shName))
		tb := pv["table"].(map[string]any)
		rows := tb["rows"].([]any)
		for rIdx, rawRow := range rows {
			excelRow := 10 + rIdx
			cells := rawRow.([]any)
			// Compare date (A), origin (F), destination (H), project (Q), memo (R).
			for _, pair := range []struct {
				idx int
				col string
			}{{0, "A"}, {5, "F"}, {7, "H"}, {16, "Q"}, {17, "R"}} {
				want, _ := fPer.GetCellValue(shName, fmt.Sprintf("%s%d", pair.col, excelRow))
				if cells[pair.idx].(string) != strings.TrimSpace(want) {
					t.Errorf("personal %s!%s%d: preview=%q excel=%q", shName, pair.col, excelRow, cells[pair.idx], want)
				}
			}
		}
	}

	// 3. 55 rows on one car → truncated at 50 rows while totals sum all 55 rows.
	err := e.s.st.Do(func(tx *store.Tx) error {
		base := time.Date(2026, 11, 1, 8, 0, 0, 0, domain.KST)
		for i := 0; i < 55; i++ {
			st := base.Add(time.Duration(i) * 4 * time.Hour)
			en := domain.FormatTime(st.Add(30 * time.Minute))
			sOdo, eOdo, dist := 50000+i*10, 50000+(i+1)*10, 10
			tr := &domain.Trip{
				ID: fmt.Sprintf("TB%02d", i+1), VehicleID: "V01", Kind: "corporate", PlateNo: "12가3456", Model: "K5",
				EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
				Origin: "본사", Destination: "현장",
				StartedAt: domain.FormatTime(st), EndedAt: &en,
				StartOdo: &sOdo, EndOdo: &eOdo, DistanceKm: &dist,
				Status: domain.TripCompleted, ReviewStatus: "confirmed", Level: "ok",
			}
			if err := tx.PutTrip(tr); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	pv55 := e.get("/api/trips/export/preview?form=logbook&month=2026-11&sheet=" + url.QueryEscape("12가3456"))
	tb55 := pv55["table"].(map[string]any)
	if num(tb55["totalRows"]) != 55 || tb55["truncated"] != true || len(tb55["rows"].([]any)) != 50 {
		t.Fatalf("50-row cap failed: totalRows=%v truncated=%v len=%d", tb55["totalRows"], tb55["truncated"], len(tb55["rows"].([]any)))
	}
	if tb55["totals"].([]any)[8].(string) != "550" {
		t.Fatalf("totals must sum all 55 rows (550 km), got %v", tb55["totals"])
	}
}

// S6: maintenance alerts carry group ("legal" | "consumable" | "unknown_base") and menu badge counts only legal check/mismatch.
func TestMaintenanceAlertsGroups(t *testing.T) {
	e := newEnv(t)
	// Add a corporate vehicle with high odometer and no maintenance records so unknown_base appears,
	// plus an info-level insurance due date (D-60) that must NOT count toward the legal badge.
	e.do("POST", "/api/vehicles", map[string]any{
		"plateNo": "99허9999", "model": "쏘나타", "kind": "corporate", "category": "승용",
	})
	var v99ID string
	var vs []map[string]any
	json.Unmarshal(e.raw("GET", "/api/vehicles", nil).Body.Bytes(), &vs)
	for _, v := range vs {
		if v["plateNo"] == "99허9999" {
			v99ID = v["id"].(string)
		}
	}
	e.do("PATCH", "/api/vehicles/"+v99ID+"/fleet", map[string]any{
		"registeredAt":   "2023-01-01",
		"insuranceDueAt": "2027-02-17", // D-60 → legal info
	})
	e.do("POST", "/api/trips", map[string]any{
		"vehicleId": v99ID, "employeeId": "E02", "startOdo": 41000, "endOdo": 41020,
		"manualReason": "초기 등록", "startedAt": "2026-12-18T09:00:00+09:00", "endedAt": "2026-12-18T09:30:00+09:00",
		"destination": "본사",
	})

	rec := e.raw("GET", "/api/maintenance/alerts", nil)
	var alerts []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &alerts); err != nil {
		t.Fatal(err)
	}
	groups := map[string]int{}
	legalUrgent := 0
	for _, a := range alerts {
		g, _ := a["group"].(string)
		groups[g]++
		if g == "legal" && (a["level"] == "mismatch" || a["level"] == "check") {
			legalUrgent++
		}
	}
	if groups["legal"] < 3 || groups["consumable"] < 1 || groups["unknown_base"] < 1 {
		t.Fatalf("expected all 3 alert groups, got %v (alerts=%v)", groups, alerts)
	}
	ov := e.get("/api/admin/overview?month=2026-12")
	if rec.Header().Get("X-Legal-Alert-Count") != fmt.Sprint(legalUrgent) || num(ov["legalAlertCount"]) != legalUrgent {
		t.Fatalf("legal badge count mismatch: header=%s overview=%v want=%d", rec.Header().Get("X-Legal-Alert-Count"), ov["legalAlertCount"], legalUrgent)
	}
}

// S7: reservation destination is suggested on start/end/organize/supplement, but stored only when saved by a person.
func TestSuggestedDestinationFromReservation(t *testing.T) {
	e := newEnv(t) // now = 2026-12-19 13:00; R05 is V01, E01, 14:00–16:00, destination "판교 연구소"
	ph := e.upload("V01", "start", 22)
	code, started := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E01", "startOdo": 25143, "startPhotoId": ph["photoId"],
	})
	if code != 200 || started["reservationId"] != "R05" {
		t.Fatalf("start linked to R05: %d %v", code, started)
	}
	tid := started["id"].(string)
	if started["destination"] != "" || started["suggestedDestination"] != "판교 연구소" {
		t.Fatalf("start suggestedDestination: %v", started)
	}
	// Stored DB document must still have empty destination and empty suggestedDestination.
	e.s.st.Do(func(tx *store.Tx) error {
		raw, _ := tx.Trip(tid)
		if raw.Destination != "" || raw.SuggestedDestination != "" {
			t.Fatalf("DB stored destination before person saved: %+v", raw)
		}
		return nil
	})

	// Next person closes this open trip with a start photo → needsSupplement: true, destination still "".
	e.now = e.now.Add(2 * time.Hour)
	phNext := e.upload("V01", "start", 23)
	code, next := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E02", "startOdo": 25190, "startPhotoId": phNext["photoId"],
	})
	if code != 200 {
		t.Fatalf("next start: %d %v", code, next)
	}
	org := e.get("/api/trips/organize?employeeId=E01")
	sup := org["supplement"].([]any)
	if len(sup) != 1 || sup[0].(map[string]any)["suggestedDestination"] != "판교 연구소" || sup[0].(map[string]any)["destination"] != "" {
		t.Fatalf("supplement suggestedDestination: %v", sup)
	}

	// Once the driver saves a destination via supplement, destination is stored and suggestedDestination clears.
	code, saved := e.do("POST", "/api/trips/"+tid+"/supplement", map[string]any{
		"employeeId": "E01", "destination": "판교 연구소",
	})
	if code != 200 || saved["destination"] != "판교 연구소" || saved["suggestedDestination"] != nil {
		t.Fatalf("after supplement save: %d %v", code, saved)
	}
}

// S8: API error messages and trip check reasons do not expose internal IDs (T01, V01, R05).
func TestApiMessagesHideInternalIDs(t *testing.T) {
	e := newEnv(t)
	internalID := regexp.MustCompile(`\b(T\d+|V\d+|R\d+)\b`)

	// 1. Reservation conflict (overlaps R05).
	code, resErr := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V01", "employeeId": "E02",
		"startAt": "2026-12-19T14:30:00+09:00", "endAt": "2026-12-19T15:30:00+09:00",
	})
	if code != 409 || internalID.MatchString(resErr["message"].(string)) {
		t.Fatalf("RESERVATION_CONFLICT leaked ID: %v", resErr)
	}

	// 2. Confirming an open trip (T11).
	code, confErr := e.do("POST", "/api/admin/trips/T11/confirm", map[string]any{"employeeId": "E06"})
	if code != 409 || internalID.MatchString(confErr["message"].(string)) {
		t.Fatalf("TRIP_NOT_COMPLETED leaked ID: %v", confErr)
	}

	// 3. Starting another trip while E04 is already driving T11.
	code, useErr := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V04", "employeeId": "E04", "startOdo": 8105, "manualReason": "테스트",
	})
	if code != 409 || internalID.MatchString(useErr["message"].(string)) {
		t.Fatalf("VEHICLE_IN_USE leaked ID: %v", useErr)
	}

	// 4. Time-overlapping trip created via POST /api/trips.
	code, ovTrip := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V01", "employeeId": "E02", "startOdo": 25010, "endOdo": 25030, "manualReason": "테스트",
		"startedAt": "2026-12-18T09:00:00+09:00", "endedAt": "2026-12-18T10:00:00+09:00", "destination": "판교",
	})
	if code != 200 || !strings.Contains(reasonOf(ovTrip, "TIME_OVERLAP"), "같은 날 08:30 K5 운행과 시간이 겹칩니다") {
		t.Fatalf("TIME_OVERLAP reason: %d %v", code, ovTrip)
	}
	for _, raw := range ovTrip["checks"].([]any) {
		reason := raw.(map[string]any)["reason"].(string)
		if m := internalID.FindString(reason); m != "" {
			t.Errorf("check reason leaked ID %q: %q", m, reason)
		}
	}
}

// The default policy asks for a start photo at every start (the assignment's
// "register a photo at start and at arrival"). When the photo cannot be
// taken, a typed value with a reason starts the trip and it is flagged.
func TestDefaultStartPhotoAlways(t *testing.T) {
	e := newEnv(t)
	e.do("PUT", "/api/admin/settings", map[string]any{"startPhotoPolicy": domain.DefaultSettings.StartPhotoPolicy})
	if domain.DefaultSettings.StartPhotoPolicy != domain.PolicyAlways {
		t.Fatalf("default policy: %s", domain.DefaultSettings.StartPhotoPolicy)
	}
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	c := e.get("/api/vehicles/V02/start-check?employeeId=E01")
	if c["policy"] != "always" || c["photoRequired"] != true {
		t.Fatalf("start check: %v", c)
	}
	if code, body := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01"}); code != 409 || body["code"] != "START_PHOTO_REQUIRED" {
		t.Fatalf("no photo: %d %v", code, body)
	}
	code, tr := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01", "startOdo": 40108, "manualReason": "카메라 고장"})
	if code != 200 || num(tr["startOdo"]) != 40108 || tr["startPhotoPolicy"] != "always" {
		t.Fatalf("typed start: %d %v", code, tr)
	}
	t.Logf("typed start checks: %v source=%v", tr["checks"], tr["startOdoSource"])
}
