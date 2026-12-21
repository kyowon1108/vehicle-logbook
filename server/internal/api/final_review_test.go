package api

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"hash/crc32"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// TestWaitingCountInvariantAcrossPreviewSheetsLedgerOverviewAndStats locks the
// corporate waiting-count invariant mandated by 17-final-scope.md:
//
//	export preview warning(waiting) == preview.unconfirmed == preview.review.waiting
//	== sum(preview.sheets[].waiting) == sum(ledger.vehicles[].waiting)
//	== overview.review.waiting == stats.summary.unconfirmed == stats.review.waiting
//
// even when open overdue trips, completed trips without arrival odometer
// (excluded from logbook sheet rows, including on a vehicle with 0 logbook rows),
// unconfirmed ok/info trips, confirmed check trips, and cancelled trips coexist.
func TestWaitingCountInvariantAcrossPreviewSheetsLedgerOverviewAndStats(t *testing.T) {
	e := newEnv(t)
	if _, err := e.s.SeedScenarios(e.now); err != nil {
		t.Fatal(err)
	}
	// Create an extra corporate vehicle whose ONLY trip in 2026-12 has EndOdo==nil
	// (completed check/ODO_MISSING, so waiting=1 even though logbook rows=0).
	code, vZero := e.do("POST", "/api/vehicles", map[string]any{
		"plateNo": "91허9101", "model": "K5", "kind": "corporate", "category": "승용",
	})
	if code != http.StatusCreated {
		t.Fatalf("create vehicle: %d %v", code, vZero)
	}
	vZeroID := vZero["id"].(string)

	err := e.s.st.Do(func(tx *store.Tx) error {
		ended := "2026-12-19T12:10:00+09:00"
		missingEnd := &domain.Trip{
			ID: "T950", VehicleID: vZeroID, Kind: "corporate", PlateNo: "91허9101", Model: "K5",
			EmployeeID: "E02", EmployeeName: "김지호", Department: "영업2팀",
			Origin: "용인 본사", Destination: "수원 센터",
			StartedAt: "2026-12-19T11:10:00+09:00", EndedAt: &ended,
			StartOdo: domain.Ptr(1000), EndOdo: nil,
			StartOdoSource: domain.SourcePhoto, EndOdoSource: domain.SourcePhoto,
			EndReading: domain.ReadingFailed, Status: domain.TripCompleted, ReviewStatus: "unconfirmed",
			Checks: []domain.TripCheck{{Code: "ODO_MISSING", Level: "check", Reason: "도착 누적 주행거리가 비어 있습니다."}},
			Level:  "check",
		}
		if err := tx.PutTrip(missingEnd); err != nil {
			return err
		}
		// Unconfirmed clean (level=ok) completed trip: must NOT count as waiting.
		ended2 := "2026-12-19T10:00:00+09:00"
		cleanUnconf := &domain.Trip{
			ID: "T951", VehicleID: "V04", Kind: "corporate", PlateNo: "78라9012", Model: "쏘나타",
			EmployeeID: "E05", EmployeeName: "정하린", Department: "연구개발팀",
			Origin: "용인 본사", Destination: "판교 연구소",
			StartedAt: "2026-12-19T09:00:00+09:00", EndedAt: &ended2,
			StartOdo: domain.Ptr(8105), EndOdo: domain.Ptr(8135), DistanceKm: domain.Ptr(30),
			Status: domain.TripCompleted, ReviewStatus: "unconfirmed", Level: "ok",
		}
		return tx.PutTrip(cleanUnconf)
	})
	if err != nil {
		t.Fatal(err)
	}

	// Advance past 18:00 so open trips gain OPEN_TOO_LONG(check) — all endpoints must count them identically in waiting.
	e.now = time.Date(2026, 12, 19, 19, 30, 0, 0, domain.KST)

	pvLog := e.get("/api/admin/export/preview?form=logbook&month=2026-12")
	pvRev := e.get("/api/trips/export/preview?form=review&month=2026-12&kind=corporate")
	lg := e.get("/api/admin/ledger?month=2026-12")
	ov := e.get("/api/admin/overview?month=2026-12")
	st := e.get("/api/stats?month=2026-12&kind=corporate")

	warnWaiting := -1
	for _, rawW := range pvLog["warnings"].([]any) {
		wm := rawW.(map[string]any)
		if wm["code"] == "waiting" {
			warnWaiting = num(wm["count"])
		}
	}
	sheetsWaitingSum := 0
	sawZeroRowWaitingSheet := false
	for _, rawSh := range pvLog["sheets"].([]any) {
		shm := rawSh.(map[string]any)
		w := num(shm["waiting"])
		sheetsWaitingSum += w
		if shm["vehicleId"] == vZeroID && num(shm["rows"]) == 0 && w == 1 {
			sawZeroRowWaitingSheet = true
		}
	}
	if !sawZeroRowWaitingSheet {
		t.Fatalf("expected 0-row sheet for %s preserving waiting=1, got sheets=%v", vZeroID, pvLog["sheets"])
	}

	ledgerWaitingSum := 0
	for _, rawV := range lg["vehicles"].([]any) {
		ledgerWaitingSum += num(rawV.(map[string]any)["waiting"])
	}

	pvUnconf := num(pvLog["unconfirmed"])
	pvRevUnconf := num(pvRev["unconfirmed"])
	pvWaiting := num(pvLog["review"].(map[string]any)["waiting"])
	ovWaiting := num(ov["review"].(map[string]any)["waiting"])
	stUnconf := num(st["summary"].(map[string]any)["unconfirmed"])
	stWaiting := num(st["review"].(map[string]any)["waiting"])

	if warnWaiting <= 0 {
		t.Fatalf("expected positive waiting warning count, got %d", warnWaiting)
	}
	if warnWaiting != pvUnconf ||
		warnWaiting != pvRevUnconf ||
		warnWaiting != pvWaiting ||
		warnWaiting != sheetsWaitingSum ||
		warnWaiting != ledgerWaitingSum ||
		warnWaiting != ovWaiting ||
		warnWaiting != stUnconf ||
		warnWaiting != stWaiting {
		t.Fatalf("waiting invariant broken: warn=%d pv.unconfirmed=%d pvRev.unconfirmed=%d pv.review.waiting=%d sheetsSum=%d ledgerSum=%d overview=%d stats.unconfirmed=%d stats.waiting=%d",
			warnWaiting, pvUnconf, pvRevUnconf, pvWaiting, sheetsWaitingSum, ledgerWaitingSum, ovWaiting, stUnconf, stWaiting)
	}
}

// TestUnifiedOverdueAcrossOpenTooLongDispatchAndOverview verifies that
// reservation endAt + 30min (when booked) and ReturnDay 18:00 (when unbooked)
// switch OPEN_TOO_LONG, dispatch "late", and overview overdue state at the exact
// same timestamps.
func TestUnifiedOverdueAcrossOpenTooLongDispatchAndOverview(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })

	now := time.Date(2026, 12, 20, 14, 0, 0, 0, domain.KST)
	srv := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	e := &env{t: t, now: now, s: srv}
	srv.now = func() time.Time { return e.now }
	e.h = srv.Handler()

	err = st.Do(func(tx *store.Tx) error {
		for _, emp := range []domain.Employee{
			{ID: "E01", Name: "한서진", Department: "영업1팀"},
			{ID: "E02", Name: "김지호", Department: "영업2팀"},
		} {
			cp := emp
			if err := tx.PutEmployee(&cp); err != nil {
				return err
			}
		}
		for _, v := range []domain.Vehicle{
			{ID: "V01", PlateNo: "11가1111", Model: "K5", Kind: "corporate", Status: "in_use"},
			{ID: "V02", PlateNo: "22나2222", Model: "쏘나타", Kind: "corporate", Status: "in_use"},
		} {
			cp := v
			if err := tx.PutVehicle(&cp); err != nil {
				return err
			}
		}
		r1, t1 := "R1", "T1"
		if err := tx.PutReservation(&domain.Reservation{
			ID: r1, VehicleID: "V01", EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
			StartAt: "2026-12-20T13:00:00+09:00", EndAt: "2026-12-20T15:00:00+09:00",
			Status: "in_use", TripID: &t1,
		}); err != nil {
			return err
		}
		if err := tx.PutTrip(&domain.Trip{
			ID: t1, VehicleID: "V01", Kind: "corporate", PlateNo: "11가1111", Model: "K5",
			EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
			StartedAt: "2026-12-20T13:05:00+09:00", StartOdo: domain.Ptr(10000),
			ReservationID: &r1, ReturnDate: "2026-12-20", Status: domain.TripInUse,
		}); err != nil {
			return err
		}
		return tx.PutTrip(&domain.Trip{
			ID: "T2", VehicleID: "V02", Kind: "corporate", PlateNo: "22나2222", Model: "쏘나타",
			EmployeeID: "E02", EmployeeName: "김지호", Department: "영업2팀",
			StartedAt: "2026-12-20T13:10:00+09:00", StartOdo: domain.Ptr(20000),
			ReturnDate: "2026-12-20", Status: domain.TripInUse,
		})
	})
	if err != nil {
		t.Fatal(err)
	}

	checkAt := func(h, m int, wantT1, wantT2 bool) {
		t.Helper()
		e.now = time.Date(2026, 12, 20, h, m, 0, 0, domain.KST)
		tr1 := e.get("/api/trips/T1")
		tr2 := e.get("/api/trips/T2")
		if has(tr1, "OPEN_TOO_LONG") != wantT1 || has(tr2, "OPEN_TOO_LONG") != wantT2 {
			t.Fatalf("%02d:%02d OPEN_TOO_LONG: T1=%v(want %v) T2=%v(want %v)", h, m, has(tr1, "OPEN_TOO_LONG"), wantT1, has(tr2, "OPEN_TOO_LONG"), wantT2)
		}

		dp := e.get("/api/admin/dispatch?date=2026-12-20")
		dispLate := map[string]bool{}
		for _, rawV := range dp["vehicles"].([]any) {
			vm := rawV.(map[string]any)
			dispLate[vm["vehicleId"].(string)] = vm["status"].(map[string]any)["kind"] == "late"
		}
		if dispLate["V01"] != wantT1 || dispLate["V02"] != wantT2 {
			t.Fatalf("%02d:%02d dispatch late: V01=%v(want %v) V02=%v(want %v)", h, m, dispLate["V01"], wantT1, dispLate["V02"], wantT2)
		}

		ov := e.get("/api/admin/overview?month=2026-12")
		ovOut := map[string]bool{}
		for _, rawO := range ov["outNow"].([]any) {
			om := rawO.(map[string]any)
			ovOut[om["tripId"].(string)] = om["overdue"] == true
		}
		if ovOut["T1"] != wantT1 || ovOut["T2"] != wantT2 {
			t.Fatalf("%02d:%02d overview outNow.overdue: T1=%v(want %v) T2=%v(want %v)", h, m, ovOut["T1"], wantT1, ovOut["T2"], wantT2)
		}
		hasResOverdue := len(ov["overdueReturns"].([]any)) == 1
		if hasResOverdue != wantT1 {
			t.Fatalf("%02d:%02d overview overdueReturns len=%d, wantT1=%v", h, m, len(ov["overdueReturns"].([]any)), wantT1)
		}
	}

	checkAt(15, 29, false, false) // before R1 endAt + 30m
	checkAt(15, 30, true, false)  // at R1 endAt + 30m
	checkAt(18, 0, true, false)   // at 18:00 on return day (not yet past 18:00)
	checkAt(18, 1, true, true)    // past 18:00 on return day
}

func TestOwnerGuardEmptyEmployeeIdRejected(t *testing.T) {
	e := newEnv(t)
	_, tr := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "manualReason": "시연",
	})
	id := tr["id"].(string)

	for _, emp := range []string{"", "   "} {
		if code, body := e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": emp, "endOdo": 8120, "endPhotoMissingReason": "x"}); code != 400 || body["field"] != "employeeId" {
			t.Fatalf("end empty employeeId %q: %d %v", emp, code, body)
		}
		if code, body := e.do("POST", "/api/trips/"+id+"/cancel", map[string]any{"employeeId": emp, "reason": "취소"}); code != 400 || body["field"] != "employeeId" {
			t.Fatalf("cancel empty employeeId %q: %d %v", emp, code, body)
		}
	}
	if code, body := e.do("POST", "/api/trips/"+id+"/cancel", map[string]any{"employeeId": "E01", "reason": "타인"}); code != 403 || body["code"] != "NOT_OWNER" {
		t.Fatalf("cancel other employee: %d %v", code, body)
	}
	if code, _ := e.do("POST", "/api/trips/"+id+"/cancel", map[string]any{"employeeId": "E02", "reason": "본인 취소"}); code != 200 {
		t.Fatalf("cancel owner failed: %d", code)
	}
}

func TestIdempotencyPanicUnblocksAndBodyKeyIsolation(t *testing.T) {
	e := newEnv(t)

	// 1. A panicking first attempt must clean up its in-flight entry and unblock waiters.
	started, release := make(chan struct{}), make(chan struct{})
	calls := 0
	h := e.s.idempotent("panic-op", func(w http.ResponseWriter, r *http.Request) error {
		calls++
		if calls == 1 {
			close(started)
			<-release
			panic("boom")
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "calls": calls})
		return nil
	})

	go func() {
		defer func() { _ = recover() }()
		req := httptest.NewRequest("POST", "/api/test", strings.NewReader(`{"employeeId":"E01"}`))
		req.Header.Set("X-Request-Id", "req-panic")
		h(httptest.NewRecorder(), req)
	}()
	<-started

	waiterDone := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		req := httptest.NewRequest("POST", "/api/test", strings.NewReader(`{"employeeId":"E01"}`))
		req.Header.Set("X-Request-Id", "req-panic")
		rec := httptest.NewRecorder()
		if err := h(rec, req); err != nil {
			t.Errorf("waiter error: %v", err)
		}
		waiterDone <- rec
	}()
	time.Sleep(40 * time.Millisecond)
	close(release)

	select {
	case rec := <-waiterDone:
		if rec.Code != http.StatusOK {
			t.Fatalf("waiter status = %d, body = %s", rec.Code, rec.Body.String())
		}
	case <-time.After(2 * time.Second):
		t.Fatal("waiter deadlocked after idempotent handler panic")
	}

	// 2. Same X-Request-Id with different employeeId/body must NOT replay across users.
	reqA := httptest.NewRequest("POST", "/api/trips", strings.NewReader(
		`{"vehicleId":"V04","employeeId":"E02","startOdo":8105,"endOdo":8115,"manualReason":"x","startedAt":"2026-12-19T09:00:00+09:00","endedAt":"2026-12-19T09:30:00+09:00","destination":"A"}`))
	reqA.Header.Set("Content-Type", "application/json")
	reqA.Header.Set("X-Request-Id", "shared-client-id")
	recA := httptest.NewRecorder()
	e.h.ServeHTTP(recA, reqA)

	reqB := httptest.NewRequest("POST", "/api/trips", strings.NewReader(
		`{"vehicleId":"V02","employeeId":"E01","startOdo":40108,"endOdo":40120,"manualReason":"x","startedAt":"2026-12-19T10:00:00+09:00","endedAt":"2026-12-19T10:30:00+09:00","destination":"B"}`))
	reqB.Header.Set("Content-Type", "application/json")
	reqB.Header.Set("X-Request-Id", "shared-client-id")
	recB := httptest.NewRecorder()
	e.h.ServeHTTP(recB, reqB)

	if recA.Code != 200 || recB.Code != 200 || recB.Header().Get("Idempotent-Replay") == "true" {
		t.Fatalf("different payload/user unexpectedly replayed: A=%d B=%d replay=%q", recA.Code, recB.Code, recB.Header().Get("Idempotent-Replay"))
	}
	var outA, outB map[string]any
	_ = json.Unmarshal(recA.Body.Bytes(), &outA)
	_ = json.Unmarshal(recB.Body.Bytes(), &outB)
	if outA["id"] == outB["id"] || outB["employeeId"] != "E01" {
		t.Fatalf("distinct payloads shared response: A=%v B=%v", outA, outB)
	}
}

func TestVehicleStatusProtectionDeleteInUseCreate201AndPlateValidation(t *testing.T) {
	e := newEnv(t)

	// Invalid plate rejected with 400 PLATE_INVALID.
	if code, body := e.do("POST", "/api/vehicles", map[string]any{
		"plateNo": "BAD-PLATE", "model": "K5", "kind": "corporate",
	}); code != 400 || body["code"] != "PLATE_INVALID" {
		t.Fatalf("invalid plate: %d %v", code, body)
	}

	// Valid plate returns 201 Created.
	code, created := e.do("POST", "/api/vehicles", map[string]any{
		"plateNo": "123가4567", "model": "그랜저", "kind": "corporate", "category": "승용",
	})
	if code != http.StatusCreated {
		t.Fatalf("createVehicle status = %d, want 201 (%v)", code, created)
	}
	vid := created["id"].(string)

	// Start a trip on the new vehicle so it becomes in_use.
	code, tr := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": vid, "employeeId": "E01", "startOdo": 100, "manualReason": "신규차",
	})
	if code != 200 {
		t.Fatalf("start on %s: %d %v", vid, code, tr)
	}
	tid := tr["id"].(string)

	// Editing model/category while passing status="available" or "in_use" must NOT downgrade in_use to available.
	for _, stVal := range []string{"available", "in_use"} {
		code, updated := e.do("PUT", "/api/vehicles/"+vid, map[string]any{
			"plateNo": "123가4567", "model": "그랜저 하이브리드", "kind": "corporate", "status": stVal, "category": "승용",
		})
		if code != 200 || updated["status"] != "in_use" {
			t.Fatalf("PUT vehicle while open trip (status=%q): %d %v", stVal, code, updated)
		}
	}

	// Deleting a vehicle while a trip is open must fail with 409 VEHICLE_IN_USE.
	if code, body := e.do("DELETE", "/api/vehicles/"+vid, nil); code != 409 || body["code"] != "VEHICLE_IN_USE" {
		t.Fatalf("DELETE in-use vehicle: %d %v", code, body)
	}

	// Ending the trip restores status="available", after which deletion succeeds.
	e.now = e.now.Add(30 * time.Minute)
	if code, _ := e.do("POST", "/api/trips/"+tid+"/end", map[string]any{
		"employeeId": "E01", "endOdo": 120, "endPhotoMissingReason": "완료", "destination": "본사",
	}); code != 200 {
		t.Fatalf("end trip: %d", code)
	}
	if v := e.get("/api/vehicles/" + vid); v["status"] != "available" {
		t.Fatalf("after trip end vehicle status = %v, want available", v["status"])
	}
	if code, _ := e.do("DELETE", "/api/vehicles/"+vid, nil); code != http.StatusNoContent {
		t.Fatalf("DELETE available vehicle: %d", code)
	}
}

func TestBuildStartReservationValidationAndAdminCancelPreserved(t *testing.T) {
	e := newEnv(t) // R05 is V01, E01, 2026-12-19 14:00~16:00, status="active"

	// Wrong employee cannot claim E01's reservation R05.
	if code, body := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E02", "reservationId": "R05", "startOdo": 25143, "manualReason": "x",
	}); code != 403 || body["code"] != "NOT_OWNER" {
		t.Fatalf("other user's reservation: %d %v", code, body)
	}
	// Wrong vehicle cannot link V01's reservation R05.
	if code, body := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V04", "employeeId": "E01", "reservationId": "R05", "startOdo": 8105, "manualReason": "x",
	}); code != 400 || body["field"] != "reservationId" {
		t.Fatalf("wrong vehicle reservation: %d %v", code, body)
	}

	// Owner starts with R05 → reservation becomes in_use.
	code, tr := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E01", "reservationId": "R05", "startOdo": 25143, "manualReason": "출발",
	})
	if code != 200 || tr["reservationId"] != "R05" {
		t.Fatalf("owner start with R05: %d %v", code, tr)
	}
	tid := tr["id"].(string)

	// Admin cancels R05 while trip is running → status="cancelled_by_admin".
	if code, r := e.do("POST", "/api/admin/reservations/R05/cancel", map[string]any{
		"cancelledBy": "E06", "reason": "긴급 배차 조정",
	}); code != 200 || r["status"] != "cancelled_by_admin" {
		t.Fatalf("admin cancel reservation: %d %v", code, r)
	}

	// Ending the trip must NOT overwrite cancelled_by_admin with "returned".
	e.now = e.now.Add(30 * time.Minute)
	if code, _ := e.do("POST", "/api/trips/"+tid+"/end", map[string]any{
		"employeeId": "E01", "endOdo": 25160, "endPhotoMissingReason": "도착", "destination": "판교",
	}); code != 200 {
		t.Fatalf("end trip after admin reservation cancel: %d", code)
	}
	if r := e.get("/api/reservations/R05"); r["status"] != "cancelled_by_admin" {
		t.Fatalf("reservation status overwritten to %v, want cancelled_by_admin", r["status"])
	}
	// Starting another trip with a cancelled reservationId is rejected (400).
	if code, body := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E01", "reservationId": "R05", "startOdo": 25160, "manualReason": "재시도",
	}); code != 400 || body["field"] != "reservationId" {
		t.Fatalf("cancelled reservationId start: %d %v", code, body)
	}
}

func TestPersonalVehicleReservationRejected(t *testing.T) {
	e := newEnv(t) // V05 is personal

	if code, body := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V05", "employeeId": "E01",
		"startAt": "2026-12-20T09:00:00+09:00", "endAt": "2026-12-20T11:00:00+09:00",
	}); code != 400 || body["field"] != "vehicleId" {
		t.Fatalf("create personal reservation: %d %v", code, body)
	}
	if code, body := e.do("PATCH", "/api/reservations/R05", map[string]any{
		"employeeId": "E01", "vehicleId": "V05",
	}); code != 400 || body["field"] != "vehicleId" {
		t.Fatalf("move reservation to personal vehicle: %d %v", code, body)
	}
	if code, body := e.do("GET", "/api/vehicles/V05/availability?from=2026-12-20T09:00:00%2B09:00&to=2026-12-20T11:00:00%2B09:00", nil); code != 400 || body["field"] != "vehicleId" {
		t.Fatalf("availability on personal vehicle: %d %v", code, body)
	}
}

type fakeReceiptAI struct{ ai.Mock }

func (fakeReceiptAI) ExtractReceipt(_ context.Context, _ []byte, _ string) (ai.Receipt, error) {
	l := 31.5
	u := 1650
	amt := 51975
	return ai.Receipt{
		IsFuelStationReceipt: true,
		Items:                []ai.ReceiptItem{{Name: "휘발유", Liters: &l, UnitPriceKrw: &u, AmountKrw: &amt}},
		FinalPaidKrw:         &amt,
		TotalKrw:             &amt,
	}, nil
}

func TestFuelValidationAndReceiptAiPreserved(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.SeedIfEmpty(false); err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, now: time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)}
	srv := New(st, fakeReceiptAI{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	srv.now = func() time.Time { return e.now }
	e.h, e.s = srv.Handler(), srv

	// Negative or zero liters and negative amount must be rejected with 400.
	for _, badFuel := range []map[string]any{
		{"liters": 0.0, "amount": 10000, "card": "corporate"},
		{"liters": -5.0, "amount": 10000, "card": "corporate"},
		{"liters": 2500.0, "amount": 10000, "card": "corporate"},
		{"liters": 20.0, "amount": -100, "card": "corporate"},
	} {
		code, _ := e.do("POST", "/api/trips", map[string]any{
			"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "endOdo": 8125, "manualReason": "x",
			"startedAt": "2026-12-19T10:00:00+09:00", "endedAt": "2026-12-19T11:00:00+09:00",
			"destination": "판교", "fuels": []any{badFuel},
		})
		if code != 400 {
			t.Fatalf("bad fuel %v accepted with status %d", badFuel, code)
		}
	}

	// Upload receipt with read=1, then save trip with edited user numbers → aiLiters/aiAmount preserved!
	var pic bytes.Buffer
	_ = png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 8, 8)))
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("photo", "receipt.png")
	_, _ = fw.Write(pic.Bytes())
	_ = mw.WriteField("side", "receipt")
	_ = mw.WriteField("read", "1")
	_ = mw.Close()
	req := httptest.NewRequest("POST", "/api/photos", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("receipt upload: %d %s", rec.Code, rec.Body.String())
	}
	var up map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &up)
	rid := up["photoId"].(string)

	code, tr := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "endOdo": 8135, "manualReason": "x",
		"startedAt": "2026-12-19T10:00:00+09:00", "endedAt": "2026-12-19T11:00:00+09:00",
		"destination": "판교",
		"fuels":       []any{map[string]any{"liters": 32.0, "amount": 52000, "card": "corporate", "receiptPhotoId": rid}},
	})
	if code != 200 {
		t.Fatalf("create trip with receipt: %d %v", code, tr)
	}
	f0 := tr["fuels"].([]any)[0].(map[string]any)
	if f0["aiLiters"] != 31.5 || num(f0["aiAmount"]) != 51975 {
		t.Fatalf("expected aiLiters=31.5 aiAmount=51975 preserved on fuel, got %v", f0)
	}
}

func makeBombPNGHeader(w, h uint32) []byte {
	var b bytes.Buffer
	b.Write([]byte("\x89PNG\r\n\x1a\n"))
	var ihdr bytes.Buffer
	_ = binary.Write(&ihdr, binary.BigEndian, w)
	_ = binary.Write(&ihdr, binary.BigEndian, h)
	ihdr.Write([]byte{8, 2, 0, 0, 0})
	_ = binary.Write(&b, binary.BigEndian, uint32(ihdr.Len()))
	var chunk bytes.Buffer
	chunk.WriteString("IHDR")
	chunk.Write(ihdr.Bytes())
	b.Write(chunk.Bytes())
	_ = binary.Write(&b, binary.BigEndian, crc32.ChecksumIEEE(chunk.Bytes()))
	return b.Bytes()
}

func TestPhotoPixelBombPathTraversalInternalErrorHidingAndRemovedAdminImport(t *testing.T) {
	e := newEnv(t)

	// 1. POST /api/admin/import is removed (404).
	if code, _ := e.do("POST", "/api/admin/import", map[string]any{}); code != 404 {
		t.Fatalf("POST /api/admin/import status = %d, want 404", code)
	}

	// 2. Pixel bomb (> 40MP) rejected with 413 PHOTO_TOO_LARGE on /api/photos and /api/odometer/extract.
	for _, endpoint := range []string{"/api/photos", "/api/odometer/extract"} {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		fw, _ := mw.CreateFormFile("photo", "bomb.png")
		_, _ = fw.Write(makeBombPNGHeader(10_000, 10_000))
		_ = mw.WriteField("vehicleId", "V01")
		_ = mw.WriteField("side", "start")
		_ = mw.Close()
		req := httptest.NewRequest("POST", endpoint, &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, req)
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Fatalf("%s on 100MP PNG: got %d %s, want 413", endpoint, rec.Code, rec.Body.String())
		}
	}

	// 3. Path traversal in stored photo record blocked by getPhoto (returns 404).
	outsideFile := filepath.Join(filepath.Dir(e.s.cfg.UploadDir), "secret-outside.png")
	if err := os.WriteFile(outsideFile, []byte("secret"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Remove(outsideFile) })
	err := e.s.st.Do(func(tx *store.Tx) error {
		return tx.PutPhoto(&domain.Photo{
			ID:          "PHTRAVERSE",
			Path:        "../secret-outside.png",
			ContentType: "image/png",
		})
	})
	if err != nil {
		t.Fatal(err)
	}
	if rec := e.raw("GET", "/api/photos/PHTRAVERSE", nil); rec.Code != 404 || strings.Contains(rec.Body.String(), "secret") {
		t.Fatalf("path traversal not blocked: %d %s", rec.Code, rec.Body.String())
	}

	// 4. Unexpected internal error must not leak raw error text to HTTP client.
	wrapped := e.s.wrap(func(w http.ResponseWriter, r *http.Request) error {
		return errors.New("bolt://internal/secret/path: disk io failure")
	})
	rec := httptest.NewRecorder()
	wrapped(rec, httptest.NewRequest("GET", "/api/internal-fail", nil))
	if rec.Code != 500 || strings.Contains(rec.Body.String(), "bolt://") || strings.Contains(rec.Body.String(), "disk io failure") {
		t.Fatalf("internal error leaked details: %d %s", rec.Code, rec.Body.String())
	}
}

func TestCancelledReviewBlockedStopsRejudgeRecordRequestDispatchAndDateLimits(t *testing.T) {
	e := newEnv(t)
	if _, err := e.s.SeedScenarios(e.now); err != nil {
		t.Fatal(err)
	}

	// 1. Cancelled trip cannot be confirmed or unconfirmed.
	_, stTrip := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E02", "startOdo": 25143, "manualReason": "취소용",
	})
	cid := stTrip["id"].(string)
	e.do("POST", "/api/trips/"+cid+"/cancel", map[string]any{"employeeId": "E02", "reason": "취소"})
	for _, action := range []string{"confirm", "unconfirm"} {
		if code, body := e.do("POST", "/api/admin/trips/"+cid+"/"+action, map[string]any{"employeeId": "E06"}); code != 400 || body["field"] != "status" {
			t.Fatalf("cancelled trip %s: %d %v", action, code, body)
		}
	}

	// 2. Editing stops on one trip rejudges USUAL_FAR on another corporate trip to the same destination.
	// In SeedScenarios: T01 + 3 V17 trips (45, 46, 46km) give 4 single-day without-stops samples to "평택 사업장",
	// and V17's 132km trip has USUAL_FAR. Adding stops to two of the V17 normal trips drops clean samples to 2 (< 3),
	// so USUAL_FAR on the 132km outlier must disappear immediately via rejudgeEdited!
	v17Trips := getList(t, e, "/api/trips?vehicleId=V17")
	var normalIDs []string
	var farID string
	for _, tr := range v17Trips {
		if tr["destination"] != "평택 사업장" {
			continue
		}
		if has(tr, "USUAL_FAR") {
			farID = tr["id"].(string)
		} else if num(tr["distanceKm"]) < 60 {
			normalIDs = append(normalIDs, tr["id"].(string))
		}
	}
	if len(normalIDs) < 2 || farID == "" {
		t.Fatalf("expected V17 normal & outlier trips, got normal=%v far=%q", normalIDs, farID)
	}
	for _, nid := range normalIDs[:2] {
		raw := e.get("/api/trips/" + nid)
		code, _ := e.do("PATCH", "/api/trips/"+nid, map[string]any{
			"employeeId": raw["employeeId"], "stops": []string{"경유지"},
		})
		if code != 200 {
			t.Fatalf("PATCH stops on %s: %d", nid, code)
		}
	}
	if afterFar := e.get("/api/trips/" + farID); has(afterFar, "USUAL_FAR") {
		t.Fatalf("expected USUAL_FAR on %s to clear after stops reduced samples < 3, got %v", farID, afterFar["checks"])
	}

	// 3. record_requests (mismatch on T90): editing unrelated fuels does NOT auto-close; editing objection DOES close.
	if code, _ := e.do("POST", "/api/admin/record-requests", map[string]any{"tripIds": []string{"T90"}}); code != 200 {
		t.Fatalf("create record-request on T90: %d", code)
	}
	if code, _ := e.do("PATCH", "/api/trips/T90", map[string]any{
		"employeeId": "E04", "fuels": []any{map[string]any{"liters": 10.0, "amount": 17000, "card": "corporate"}},
	}); code != 200 {
		t.Fatalf("PATCH fuels on T90: %d", code)
	}
	if reqs := e.get("/api/record-requests?employeeId=E04")["requests"].([]any); len(reqs) != 1 {
		t.Fatalf("unrelated fuel edit must not resolve mismatch request, got %v", reqs)
	}
	if code, _ := e.do("POST", "/api/admin/trips/T90/confirm", map[string]any{"employeeId": "E06"}); code != 200 {
		t.Fatalf("confirm T90: %d", code)
	}
	if reqs := e.get("/api/record-requests?employeeId=E04")["requests"].([]any); len(reqs) != 0 {
		t.Fatalf("confirming T90 must resolve mismatch request, got %v", reqs)
	}

	// 4. dispatch: acked gaps disappear from dispatch.vehicles[].gaps, and pending-arrival-reading trip is returned_untidy.
	dpBefore := e.get("/api/admin/dispatch?date=2026-12-19")
	var v08Gap map[string]any
	for _, rawV := range dpBefore["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		if vm["vehicleId"] == "V08" && len(vm["gaps"].([]any)) == 1 {
			v08Gap = vm["gaps"].([]any)[0].(map[string]any)
		}
	}
	if v08Gap == nil {
		t.Fatalf("expected 1 gap on V08 in dispatch before ack: %v", dpBefore["vehicles"])
	}
	if code, _ := e.do("POST", "/api/admin/ledger/V08/gaps/ack", map[string]any{
		"month": "2026-12", "afterTripId": v08Gap["afterTripId"], "beforeTripId": v08Gap["beforeTripId"], "employeeId": "E06",
	}); code != 200 {
		t.Fatalf("ack V08 gap: %d", code)
	}
	dpAfter := e.get("/api/admin/dispatch?date=2026-12-19")
	for _, rawV := range dpAfter["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		if vm["vehicleId"] == "V08" && len(vm["gaps"].([]any)) != 0 {
			t.Fatalf("acked gap still shown on dispatch V08: %v", vm["gaps"])
		}
	}

	// Add a completed trip today on V04 whose EndOdo is nil (EndReading=pending) with non-empty Destination → returned_untidy.
	err := e.s.st.Do(func(tx *store.Tx) error {
		en := "2026-12-19T12:50:00+09:00"
		return tx.PutTrip(&domain.Trip{
			ID: "T980", VehicleID: "V04", Kind: "corporate", PlateNo: "78라9012", Model: "쏘나타",
			EmployeeID: "E05", EmployeeName: "정하린", Department: "연구개발팀",
			Origin: "본사", Destination: "판교 연구소",
			StartedAt: "2026-12-19T12:15:00+09:00", EndedAt: &en,
			StartOdo: domain.Ptr(8135), EndOdo: nil, EndReading: domain.ReadingPending,
			Status: domain.TripCompleted,
		})
	})
	if err != nil {
		t.Fatal(err)
	}
	dpPending := e.get("/api/admin/dispatch?date=2026-12-19")
	for _, rawV := range dpPending["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		if vm["vehicleId"] == "V04" && vm["status"].(map[string]any)["kind"] != "returned_untidy" {
			t.Fatalf("V04 with nil EndOdo (pending reading) must be returned_untidy, got %v", vm["status"])
		}
	}

	// 5. Date span > 1 year (366 days) rejected across query endpoints, and /api/stats clamps `to` to today.
	for _, path := range []string{
		"/api/trips?from=2025-01-01&to=2026-12-31",
		"/api/reservations?from=2025-01-01&to=2026-12-31",
		"/api/stats?from=2025-01-01&to=2026-12-31",
		"/api/trips/export?form=review&from=2025-01-01&to=2026-12-31",
		"/api/trips/export/preview?form=review&from=2025-01-01&to=2026-12-31",
	} {
		if code, _ := e.do("GET", path, nil); code != 400 {
			t.Fatalf("GET %s (>1y span) status = %d, want 400", path, code)
		}
	}
	// At e.now = 2026-12-19, /api/stats?month=2026-12 clamps period.to to 2026-12-19 (14 business days, not 23).
	stCur := e.get("/api/stats?month=2026-12")
	period := stCur["period"].(map[string]any)
	if period["to"] != "2026-12-19" || num(period["businessDays"]) != 14 {
		t.Fatalf("stats month clamp to today failed: %v", period)
	}

	// 6. Out-of-range coordinates rejected with 400.
	if code, body := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V04", "employeeId": "E02", "startOdo": 8135, "endOdo": 8150, "manualReason": "x",
		"startedAt": "2026-12-19T10:00:00+09:00", "endedAt": "2026-12-19T10:30:00+09:00",
		"destination": "판교", "originLat": 95.0, "originLng": 127.0,
	}); code != 400 || body["field"] != "originLat" {
		t.Fatalf("out-of-range originLat: %d %v", code, body)
	}
	if code, body := e.do("POST", "/api/employees/E01/routes", map[string]any{
		"from": "본사", "to": "지사", "oneWayKm": 20,
		"fromLat": 37.5, "fromLng": 127.0, "toLat": 37.0, "toLng": 190.0,
	}); code != 400 || body["field"] != "toLng" {
		t.Fatalf("out-of-range route toLng: %d %v", code, body)
	}
}
