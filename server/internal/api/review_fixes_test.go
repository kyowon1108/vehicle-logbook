package api

// Checks for the code review fixes (docs/plan/review/code-review-antigravity.md):
// request ids after a failed first try, reading cancels racing a trip save,
// a no-wait upload whose answer never arrives, the quality split for
// TRIP/RANGE/NONE answers, the start check at a past time, stats, shutdown,
// CLOSE_FAILED after a correction, and the small server fixes.

import (
	"bytes"
	"context"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// The first try fails while copies with the same request id wait: exactly
// one copy runs again and the others get its answer (NFR-405).
func TestIdempotentRetryAfterFailureRunsOnce(t *testing.T) {
	e := newEnv(t)
	var mu sync.Mutex
	runs := 0
	started, release := make(chan struct{}), make(chan struct{})
	h := e.s.wrap(e.s.idempotent("review-test", func(w http.ResponseWriter, r *http.Request) error {
		mu.Lock()
		runs++
		n := runs
		mu.Unlock()
		if n == 1 {
			close(started)
			<-release
			return errf(http.StatusInternalServerError, "INTERNAL", "잠깐 실패")
		}
		time.Sleep(30 * time.Millisecond) // the other copies wait meanwhile
		writeJSON(w, http.StatusOK, map[string]int{"run": n})
		return nil
	}))
	send := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest("POST", "/api/review-test", nil)
		req.Header.Set("X-Request-Id", "same-id")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}
	first := make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- send() }()
	<-started
	copies := make(chan *httptest.ResponseRecorder, 3)
	for range 3 {
		go func() { copies <- send() }()
	}
	time.Sleep(100 * time.Millisecond) // the three are waiting on the first
	close(release)
	if r := <-first; r.Code != http.StatusInternalServerError {
		t.Fatalf("first: %d %s", r.Code, r.Body.String())
	}
	bodies, replays := map[string]int{}, 0
	for range 3 {
		r := <-copies
		if r.Code != 200 {
			t.Fatalf("copy: %d %s", r.Code, r.Body.String())
		}
		bodies[r.Body.String()]++
		if r.Header().Get("Idempotent-Replay") == "true" {
			replays++
		}
	}
	mu.Lock()
	defer mu.Unlock()
	if runs != 2 || len(bodies) != 1 || replays != 2 {
		t.Fatalf("runs=%d bodies=%v replays=%d", runs, bodies, replays)
	}
}

// cancelReading decides and cancels inside one store transaction, so a trip
// save that attaches the photo cannot land between its check and its
// cancel. The test holds the reading table, where the cancel looks up the
// job, and checks the store stays held (no save gets through) meanwhile.
func TestCancelReadingAtomicWithTripSave(t *testing.T) {
	g := newGate(25150)
	e, _ := envWith(t, g)
	_, ph := e.photo("V01", "start", 60, map[string]string{"wait": "false"})
	id := ph["photoId"].(string)

	e.s.readings.mu.Lock()
	unlocked := false
	unlock := func() {
		if !unlocked {
			unlocked = true
			e.s.readings.mu.Unlock()
		}
	}
	defer unlock()
	type cancelRes struct {
		kept bool
		err  error
	}
	cancelled := make(chan cancelRes, 1)
	go func() {
		_, kept, err := e.s.cancelReading(id)
		cancelled <- cancelRes{kept, err}
	}()
	// Wait until the cancel holds the store while it waits for the table.
	holding := false
	for i := 0; i < 100 && !holding; i++ {
		done := make(chan struct{})
		go func() {
			e.s.st.Do(func(*store.Tx) error { return nil })
			close(done)
		}()
		select {
		case <-done:
			time.Sleep(10 * time.Millisecond)
		case <-time.After(50 * time.Millisecond):
			holding = true
		}
	}
	if !holding {
		unlock()
		t.Fatal("the cancel does not decide inside the store transaction")
	}
	saved := make(chan int, 1)
	go func() {
		code, _ := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V01", "employeeId": "E02", "startPhotoId": id})
		saved <- code
	}()
	select {
	case code := <-saved:
		unlock()
		t.Fatalf("trip saved (%d) between the cancel's check and its cancel", code)
	case <-time.After(200 * time.Millisecond):
	}
	unlock()
	r := <-cancelled
	if r.err != nil || r.kept {
		t.Fatalf("cancel: kept=%v err=%v", r.kept, r.err)
	}
	if code := <-saved; code != 200 {
		t.Fatalf("save after the cancel: %d", code)
	}
	e.s.WaitReadings()
	if st := e.get("/api/photos/" + id + "/reading")["readStatus"]; st != "cancelled" {
		t.Fatalf("reading: %v", st)
	}
}

// photoRequest is a POST /api/odometer/extract request like e.photo's.
func photoRequest(vehicleID, side string, shade uint8, fields map[string]string) *http.Request {
	img := image.NewRGBA(image.Rect(0, 0, 5, 7))
	for i := range img.Pix {
		img.Pix[i] = shade
	}
	var pic bytes.Buffer
	png.Encode(&pic, img)
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("photo", "odo.png")
	fw.Write(pic.Bytes())
	mw.WriteField("vehicleId", vehicleID)
	mw.WriteField("side", side)
	for k, v := range fields {
		mw.WriteField(k, v)
	}
	mw.Close()
	req := httptest.NewRequest("POST", "/api/odometer/extract", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	return req
}

// A no-wait upload whose request is gone before the answer: nobody can know
// the photo id, so its reading stops. An answer that gets out keeps its
// reading going.
func TestDroppedNoWaitUploadStopsReading(t *testing.T) {
	g := newGate(1000)
	e, _ := envWith(t, g)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := photoRequest("V04", "start", 70, map[string]string{"wait": "false"}).WithContext(ctx)
	e.h.ServeHTTP(httptest.NewRecorder(), req)
	done := make(chan struct{})
	go func() { e.s.WaitReadings(); close(done) }()
	select {
	case <-done: // stopped; the gate never opened
	case <-time.After(5 * time.Second):
		t.Fatal("the reading went on after the request was gone")
	}
	_, ph := e.photo("V04", "start", 71, map[string]string{"wait": "false"})
	if ph["readStatus"] != "pending" {
		t.Fatalf("answered upload: %v", ph)
	}
	e.release(g)
	if r := e.get("/api/photos/" + ph["photoId"].(string) + "/reading"); r["readStatus"] != "done" {
		t.Fatalf("answered upload reading: %v", r)
	}
}

// The registered odometer has no date: a start check at a past time, with
// the car driven after it, does not carry it (it may be a later value).
func TestStartCheckPastTimeSkipsRegisteredValue(t *testing.T) {
	e := newEnv(t) // V04: registered 8,105; trips T09 12/17 08:00–08:45 (→8,080) and T10 12/18 (→8,105)
	c := e.get("/api/vehicles/V04/start-check?employeeId=E02&at=2026-12-16T09:00:00%2B09:00")
	if c["carriedOdo"] != nil || c["photoRequired"] != true || !strings.Contains(codesList(c), "no_history") {
		t.Fatalf("before any trip: %v", c)
	}
	if c := e.get("/api/vehicles/V04/start-check?employeeId=E02&at=2026-12-17T09:00:00%2B09:00"); num(c["carriedOdo"]) != 8080 || c["carriedFromTripId"] != "T09" {
		t.Fatalf("after T09: %v", c)
	}
	// 다녀온 기록 at that past time takes no made-up start value.
	code, body := e.do("POST", "/api/trips", map[string]any{"vehicleId": "V04", "employeeId": "E02",
		"startedAt": "2026-12-16T09:00:00+09:00", "endedAt": "2026-12-16T10:00:00+09:00", "endOdo": 8050, "endPhotoMissingReason": "x", "destination": "가상 장소"})
	if code != 409 || body["code"] != "START_ODO_REQUIRED" {
		t.Fatalf("past one-shot trip: %d %v", code, body)
	}
	// A car never driven still carries its registered value, now or before.
	v := domain.Vehicle{ID: "V90", PlateNo: "99가9999", Model: "가상차", Kind: "corporate", Status: "available", LastOdo: domain.Ptr(5000)}
	if err := e.s.st.Do(func(tx *store.Tx) error { return tx.PutVehicle(&v) }); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{"", "&at=2026-12-01T09:00:00%2B09:00"} {
		if c := e.get("/api/vehicles/V90/start-check?employeeId=E02" + q); num(c["carriedOdo"]) != 5000 || strings.Contains(codesList(c), "no_history") {
			t.Fatalf("never driven %q: %v", q, c)
		}
	}
}

func codesList(c map[string]any) string {
	var out []string
	for _, x := range c["conditions"].([]any) {
		out = append(out, x.(map[string]any)["code"].(string))
	}
	return strings.Join(out, ",")
}

// Stats: a weekend start day is not a weekday in use (the utilization's
// denominator has no weekends), and fuel with no card is in neither card,
// as on the review list.
func TestStatsWeekendStartAndCardless(t *testing.T) {
	e := newEnv(t)
	trip := func(id, start, end string, so, eo int, fuels []domain.Fuel) domain.Trip {
		return domain.Trip{ID: id, VehicleID: "V04", Kind: "corporate", EmployeeID: "E02", EmployeeName: "가상", StartedAt: start, EndedAt: &end,
			StartOdo: domain.Ptr(so), EndOdo: domain.Ptr(eo), Status: domain.TripCompleted, ReviewStatus: "unconfirmed", Fuels: fuels}
	}
	trips := []domain.Trip{
		// Thu 11/5 → Fri 11/6: two weekdays.
		trip("T80", "2026-11-05T09:00:00+09:00", "2026-11-06T10:00:00+09:00", 7000, 7100,
			[]domain.Fuel{{Liters: domain.Ptr(20.0), Amount: domain.Ptr(34000), Card: "corporate"}}),
		// Sat 11/7: no weekday; its fuel has no card.
		trip("T81", "2026-11-07T09:00:00+09:00", "2026-11-07T10:00:00+09:00", 7100, 7120,
			[]domain.Fuel{{Amount: domain.Ptr(50000)}}),
	}
	if err := e.s.st.Do(func(tx *store.Tx) error {
		for i := range trips {
			if err := tx.PutTrip(&trips[i]); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	out := e.get("/api/stats?from=2026-11-02&to=2026-11-08&vehicleId=V04")
	var v map[string]any
	for _, x := range out["vehicles"].([]any) {
		if m := x.(map[string]any); m["vehicleId"] == "V04" {
			v = m
		}
	}
	if v == nil || num(v["trips"]) != 2 || num(v["activeDays"]) != 2 {
		t.Fatalf("vehicle: %v", v)
	}
	vc := v["fuelByCard"].(map[string]any)
	if num(v["fuelAmount"]) != 84000 || num(vc["corporate"]) != 34000 || num(vc["personal"]) != 0 {
		t.Fatalf("vehicle fuel: %v", v)
	}
	fc := out["fuelByCard"].(map[string]any)
	corp, pers := fc["corporate"].(map[string]any), fc["personal"].(map[string]any)
	if num(corp["count"]) != 1 || num(corp["amount"]) != 34000 || num(pers["count"]) != 0 || num(pers["amount"]) != 0 {
		t.Fatalf("fuel by card: %v", fc)
	}
}

// Shutdown: readings of photos in no trip and vehicle-state calls stop at
// once and record it; a reading of a photo in a trip goes on.
func TestStopLooseReadings(t *testing.T) {
	g := newGate(25150)
	e, _ := envWith(t, g)
	_, kept := e.photo("V01", "start", 80, map[string]string{"wait": "false"})
	if code, tr := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V01", "employeeId": "E02", "startPhotoId": kept["photoId"]}); code != 200 {
		t.Fatalf("start: %d %v", code, tr)
	}
	_, loose := e.photo("V04", "start", 81, map[string]string{"wait": "false"})
	looseJob := e.s.readings.get(loose["photoId"].(string))
	e.s.StopLooseReadings()
	if looseJob == nil {
		t.Fatal("no loose job")
	}
	select {
	case <-looseJob.done:
	case <-time.After(5 * time.Second):
		t.Fatal("loose reading not stopped")
	}
	if r := e.get("/api/photos/" + loose["photoId"].(string) + "/reading"); r["readStatus"] != "cancelled" {
		t.Fatalf("loose: %v", r)
	}
	if r := e.get("/api/photos/" + kept["photoId"].(string) + "/reading"); r["readStatus"] != "pending" {
		t.Fatalf("kept stopped too: %v", r)
	}
	e.release(g)
	if r := e.get("/api/photos/" + kept["photoId"].(string) + "/reading"); r["readStatus"] != "done" {
		t.Fatalf("kept: %v", r)
	}
}

// CLOSE_FAILED is judged with today's values: correcting the later trip's
// start re-tells it, and once it is no longer smaller the block is gone.
func TestCloseFailedFollowsCorrection(t *testing.T) {
	e := newEnv(t)
	_, ph := e.photo("V03", "start", 31, nil)
	code, b := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V03", "employeeId": "E01", "startPhotoId": ph["photoId"], "startOdo": 15200})
	if code != 200 {
		t.Fatalf("start: %d %v", code, b)
	}
	bid := b["id"].(string)
	if code, out := e.do("PATCH", "/api/admin/trips/"+bid, map[string]any{"startOdo": 15210, "employeeId": "E06"}); code != 200 {
		t.Fatalf("patch: %d %v", code, out)
	}
	if a := e.get("/api/trips/T11"); !strings.Contains(reasonOf(a, "CLOSE_FAILED"), "15,210km가 이 운행 출발 15,260km보다 작아") {
		t.Fatalf("still smaller: %v", a)
	}
	if code, out := e.do("PATCH", "/api/admin/trips/"+bid, map[string]any{"startOdo": 15300, "employeeId": "E06"}); code != 200 {
		t.Fatalf("patch: %d %v", code, out)
	}
	a := e.get("/api/trips/T11")
	if has(a, "CLOSE_FAILED") || !strings.Contains(reasonOf(a, "OPEN_TOO_LONG"), "다음 운행(") {
		t.Fatalf("resolved: %v", a)
	}
}

// Small server fixes: a negative value is reported on its own field, and a
// trip closed by a person in charge or by the next start gets organizedAt
// once its record is complete.
func TestNegativeOdoFieldAndOrganizedAt(t *testing.T) {
	e := newEnv(t)
	if code, out := e.do("PATCH", "/api/admin/trips/T01", map[string]any{"startOdo": 25000, "endOdo": -1}); code != 400 || out["field"] != "endOdo" {
		t.Fatalf("patch end: %d %v", code, out)
	}
	if code, out := e.do("POST", "/api/admin/trips/T11/close", map[string]any{"employeeId": "E06", "startOdo": -5, "endOdo": 15290, "reason": "x"}); code != 400 || out["field"] != "startOdo" {
		t.Fatalf("close start: %d %v", code, out)
	}

	open := func(id, start string, odo int) {
		tr := domain.Trip{ID: id, VehicleID: "V02", Kind: "corporate", EmployeeID: "E01", EmployeeName: "가상", StartedAt: start,
			StartOdo: domain.Ptr(odo), StartOdoSource: domain.SourceManual, ManualReason: "x", Destination: "가상 고객사",
			Status: domain.TripInUse, ReviewStatus: "unconfirmed"}
		if err := e.s.st.Do(func(tx *store.Tx) error { return tx.PutTrip(&tr) }); err != nil {
			t.Fatal(err)
		}
	}
	open("T95", "2026-12-19T09:00:00+09:00", 40108)
	code, a := e.do("POST", "/api/admin/trips/T95/close", map[string]any{"employeeId": "E06", "endOdo": 40150, "reason": "확인", "endedAt": "2026-12-19T11:00:00+09:00"})
	if code != 200 || a["organizedAt"] == nil || a["organizeStatus"] != "done" {
		t.Fatalf("admin close: %d %v", code, a)
	}
	open("T96", "2026-12-19T11:30:00+09:00", 40150)
	_, ph := e.photo("V02", "start", 90, nil)
	if code, b := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E02", "startPhotoId": ph["photoId"], "startOdo": 40200}); code != 200 {
		t.Fatalf("next start: %d %v", code, b)
	}
	if c := e.get("/api/trips/T96"); c["endOdoSource"] != "next_start" || c["organizedAt"] == nil || c["organizeStatus"] != "done" {
		t.Fatalf("closed by next start: %v", c)
	}
}

// Trip ids compare by number where order decides: T99 before T100.
func TestNumericTripIDs(t *testing.T) {
	if !domain.IDLess("T99", "T100") || domain.IDLess("T100", "T99") || !domain.IDLess("T01", "T02") || !domain.IDLess("RT9", "RT10") ||
		domain.IDLess("T5", "T5") || !domain.IDLess("M2", "T1") {
		t.Fatal("IDLess")
	}
}

// 고쳤는지 on the review list needs a read value and the saved value on the
// same side; a read start with no start value saved stays blank.
func TestReviewEditedNeedsBothValues(t *testing.T) {
	wd := &world{employees: map[string]domain.Employee{}}
	tr := domain.Trip{ID: "T1", VehicleID: "V01", Kind: "corporate", StartedAt: "2026-12-19T09:00:00+09:00",
		OdoAi: domain.OdoAiPair{Start: &domain.OdoAi{Value: domain.Ptr(420), DisplayRead: "TRIP"}}}
	if r := reviewTrip(tr, wd, nil); r.Edited != nil {
		t.Fatalf("nothing to compare: %v", *r.Edited)
	}
	tr.StartOdo = domain.Ptr(42100)
	tr.UserEdited = true
	if r := reviewTrip(tr, wd, nil); r.Edited == nil || !*r.Edited {
		t.Fatalf("typed over a read value: %v", r.Edited)
	}
}

// slowFirstRead holds the first odometer read until hold closes (started
// closes when it begins); subsequent reads return value immediately.
type slowFirstRead struct {
	value         int
	hold, started chan struct{}
	n             atomic.Int32
}

func (*slowFirstRead) Name() string { return "slow" }

func (r *slowFirstRead) Extract(ctx context.Context, _ []byte, _ string, _ ai.Hint) (ai.Result, error) {
	if r.n.Add(1) == 1 {
		close(r.started)
		select {
		case <-r.hold:
		case <-ctx.Done():
			return ai.Result{}, ctx.Err()
		}
	}
	v := r.value
	return ai.Result{OdoAi: domain.OdoAi{Value: &v, Confidence: "high", DisplayRead: "ODO"}}, nil
}

// The same picture saved on a trip while this copy was read: the copy is
// reported as a duplicate when its reading ends.
func TestDuplicateCheckedWhenReadingEnds(t *testing.T) {
	fake := &slowFirstRead{value: 8200, hold: make(chan struct{}), started: make(chan struct{})}
	e, _ := envWith(t, fake)
	_, a := e.photo("V04", "start", 50, map[string]string{"wait": "false"})
	if a["readStatus"] != "pending" {
		t.Fatalf("first copy: %v", a)
	}
	// The first copy holds the slow read; the second (same bytes) is read
	// at once.
	<-fake.started
	_, b := e.photo("V04", "start", 50, nil)
	if b["duplicateTripId"] != nil {
		t.Fatalf("second copy: %v", b)
	}
	code, tr := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V04", "employeeId": "E02", "startPhotoId": b["photoId"]})
	if code != 200 {
		t.Fatalf("start: %d %v", code, tr)
	}
	job := e.s.readings.get(a["photoId"].(string))
	close(fake.hold)
	<-job.done
	e.s.WaitReadings()
	if job.out.DuplicateTripID == nil || *job.out.DuplicateTripID != tr["id"] {
		t.Fatalf("answer duplicate %v, want %v", job.out.DuplicateTripID, tr["id"])
	}
	if got := fake.n.Load(); got != 2 {
		t.Fatalf("expected exactly 2 odometer extract calls (no extra state call), got %d", got)
	}
}

// A reading whose result cannot be stored answers as the store has the
// photo (still reading, no value), not with a value nobody saved.
func TestReadingAnswerWhenStoreFails(t *testing.T) {
	g := newGate(1000)
	e, _ := envWith(t, g)
	_, ph := e.photo("V04", "start", 60, map[string]string{"wait": "false"})
	job := e.s.readings.get(ph["photoId"].(string))
	e.s.st.Close()
	close(g.gate)
	<-job.done
	if job.out.OdoAi.Value != nil || job.out.ExtractError != nil {
		t.Fatalf("answer %+v", job.out)
	}
}
