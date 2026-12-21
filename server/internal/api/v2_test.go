package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
	"github.com/xuri/excelize/v2"
)

// envWith is newEnv with a chosen extractor; it also returns the data dir.
func envWith(t *testing.T, ex ai.Extractor) (*env, string) {
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.SeedIfEmpty(false); err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, now: time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)}
	s := New(st, ex, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	s.now = func() time.Time { return e.now }
	t.Cleanup(s.WaitReadings)
	e.h, e.s = s.Handler(), s
	return e, dir
}

// gateAI holds every reading until the test lets one through, then answers
// the next value (the last one repeats). No network.
type gateAI struct {
	gate   chan struct{}
	mu     sync.Mutex
	values []int
	n      int
}

func newGate(values ...int) *gateAI { return &gateAI{gate: make(chan struct{}), values: values} }

func (*gateAI) Name() string { return "gate" }
func (g *gateAI) Extract(ctx context.Context, _ []byte, _ string, _ ai.Hint) (ai.Result, error) {
	u := ai.Usage{Provider: "gate", Model: "m"}
	select {
	case <-g.gate:
	case <-ctx.Done():
		return ai.Result{Usage: u}, fmt.Errorf("%w: %v", ai.ErrFailed, ctx.Err())
	}
	g.mu.Lock()
	v := g.values[min(g.n, len(g.values)-1)]
	g.n++
	g.mu.Unlock()
	return ai.Result{OdoAi: domain.OdoAi{Value: &v, Confidence: "high", DisplayRead: "ODO"}, Usage: u}, nil
}

// release lets one waiting reading finish and waits until it is applied.
func (e *env) release(g *gateAI) {
	e.t.Helper()
	select {
	case g.gate <- struct{}{}:
	case <-time.After(5 * time.Second):
		e.t.Fatal("no reading waiting")
	}
	e.s.WaitReadings()
}

// photo uploads a distinct small picture; fields are extra form values.
func (e *env) photo(vehicleID, side string, shade uint8, fields map[string]string) (int, map[string]any) {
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
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (e *env) get(path string) map[string]any {
	e.t.Helper()
	code, out := e.do("GET", path, nil)
	if code != 200 {
		e.t.Fatalf("GET %s: %d %v", path, code, out)
	}
	return out
}

func num(v any) int {
	f, _ := v.(float64)
	return int(f)
}

func has(trip map[string]any, code string) bool {
	for _, c := range strings.Split(codesOf(trip), ",") {
		if c == code {
			return true
		}
	}
	return false
}

func reasonOf(trip map[string]any, code string) string {
	for _, c := range trip["checks"].([]any) {
		if m := c.(map[string]any); m["code"] == code {
			return m["reason"].(string)
		}
	}
	return ""
}

// ---------- POL-201: start check ----------

func TestStartCheck(t *testing.T) {
	e := newEnv(t) // 12/19 13:00
	c := e.get("/api/vehicles/V01/start-check?employeeId=E01")
	conds := c["conditions"].([]any)
	if c["photoRequired"] != true || len(conds) != 1 || conds[0].(map[string]any)["code"] != "hours_passed" ||
		conds[0].(map[string]any)["message"] != "직전 도착 뒤 12시간이 지났습니다. 출발 계기판을 찍어 주세요." ||
		num(c["carriedOdo"]) != 25143 || c["carriedFromTripId"] != "T02" || c["policy"] != "conditional" || num(c["conditionalHours"]) != 12 {
		t.Fatalf("V01: %v", c)
	}
	if c["reservationId"] != "R05" || c["returnDate"] != "2026-12-19" {
		t.Fatalf("own reservation: %v", c)
	}
	c = e.get("/api/vehicles/V03/start-check?employeeId=E01")
	prev := c["prevTrip"].(map[string]any)
	if prev["tripId"] != "T11" || prev["employeeId"] != "E04" || prev["open"] != true || num(prev["startOdo"]) != 15260 ||
		!strings.Contains(c["conditions"].([]any)[0].(map[string]any)["message"].(string), "12/19 11:00 출발 운행에 도착 기록이 없습니다") {
		t.Fatalf("V03: %v", c)
	}
	if c := e.get("/api/vehicles/V05/start-check?employeeId=E01"); c["policy"] != "always" || c["photoRequired"] != true {
		t.Fatalf("personal: %v", c)
	}
	// Vehicle responses carry the open trip (SEL-02).
	if v := e.get("/api/vehicles/V03"); v["openTrip"].(map[string]any)["tripId"] != "T11" || v["status"] != "in_use" {
		t.Fatalf("openTrip: %v", v)
	}
	if v := e.get("/api/vehicles/V01"); v["openTrip"] != nil || num(v["lastOdo"]) != 25143 {
		t.Fatalf("no open trip: %v", v)
	}
	// One hour after the last arrival nothing asks for a photo.
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	if c := e.get("/api/vehicles/V02/start-check?employeeId=E01"); c["photoRequired"] != false || num(c["carriedOdo"]) != 40108 {
		t.Fatalf("V02 at 18:00: %v", c)
	}
	// "always" and "minimal".
	e.do("PUT", "/api/admin/settings", map[string]any{"startPhotoPolicy": "always"})
	if c := e.get("/api/vehicles/V02/start-check?employeeId=E01"); c["photoRequired"] != true {
		t.Fatalf("always: %v", c)
	}
	e.now = time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)
	e.do("PUT", "/api/admin/settings", map[string]any{"startPhotoPolicy": "minimal"})
	if c := e.get("/api/vehicles/V01/start-check?employeeId=E01"); c["photoRequired"] != false {
		t.Fatalf("minimal skips hours: %v", c)
	}
	if code, _ := e.do("GET", "/api/vehicles/V99/start-check", nil); code != 404 {
		t.Fatalf("unknown car: %d", code)
	}
}

// A booking someone else held since the last arrival, with no trip for it.
func TestStartCheckUnrecordedReservation(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	// V02's last arrival 17:00; E05 booked 17:10–17:40 and never drove.
	r := domain.Reservation{ID: "R50", VehicleID: "V02", EmployeeID: "E05", EmployeeName: "예약자",
		StartAt: "2026-12-18T17:10:00+09:00", EndAt: "2026-12-18T17:40:00+09:00", Status: "active"}
	if err := e.s.st.Do(func(tx *store.Tx) error { return tx.PutReservation(&r) }); err != nil {
		t.Fatal(err)
	}
	c := e.get("/api/vehicles/V02/start-check?employeeId=E01")
	if c["photoRequired"] != true || !strings.Contains(fmt.Sprint(c["conditions"]), "12/18 17:10~17:40") {
		t.Fatalf("unrecorded reservation: %v", c)
	}
	// The holder's own start is not asked about their own booking.
	if c := e.get("/api/vehicles/V02/start-check?employeeId=E05"); strings.Contains(fmt.Sprint(c["conditions"]), "unrecorded_reservation") {
		t.Fatalf("own booking: %v", c)
	}
}

// ---------- FR-101, POL-212: start without a photo ----------

func TestStartWithoutPhoto(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	code, tr := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01", "origin": "본사"})
	if code != 200 || num(tr["startOdo"]) != 40108 || tr["startOdoSource"] != "carried" || tr["startPhotoPolicy"] != "conditional" ||
		len(tr["startPhotoConditions"].([]any)) != 0 || has(tr, "START_PHOTO_MISSING") || tr["organizeStatus"] != "in_use" {
		t.Fatalf("carried start: %d %v", code, tr)
	}
	// Someone else's open trip: 409 with the trip (POL-212).
	e.now = time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)
	code, body := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V03", "employeeId": "E02"})
	if code != 409 || body["code"] != "PREV_TRIP_OPEN" || body["prevTrip"].(map[string]any)["tripId"] != "T11" {
		t.Fatalf("prev open: %d %v", code, body)
	}
	// A condition asks for a photo: 409 with the conditions.
	code, body = e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V04", "employeeId": "E02"})
	if code != 409 || body["code"] != "START_PHOTO_REQUIRED" || len(body["conditions"].([]any)) == 0 {
		t.Fatalf("photo required: %d %v", code, body)
	}
	// Typed value without a photo needs the reason.
	if code, body := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105}); code != 400 || body["field"] != "manualReason" {
		t.Fatalf("reason: %d %v", code, body)
	}
	// Personal car: a value or a photo.
	if code, body := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V06", "employeeId": "E03"}); code != 400 || body["field"] != "startOdo" {
		t.Fatalf("personal: %d %v", code, body)
	}
	// Typed with a reason while a photo was required: START_PHOTO_MISSING.
	_, tr = e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "manualReason": "계기판 안 보임"})
	if tr["startOdoSource"] != "manual" || !has(tr, "START_PHOTO_MISSING") || fmt.Sprint(tr["startPhotoConditions"]) != "[hours_passed]" {
		t.Fatalf("manual: %v", tr)
	}
}

// ---------- POL-202, FR-112: the start photo closes the open trip ----------

func TestStartPhotoClosesPrevious(t *testing.T) {
	e := newEnv(t)
	_, ph := e.photo("V03", "start", 30, nil)
	code, b := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V03", "employeeId": "E01", "startPhotoId": ph["photoId"], "startOdo": 15300})
	if code != 200 || b["startOdoSource"] != "photo" || !strings.Contains(fmt.Sprint(b["startPhotoConditions"]), "prev_open") {
		t.Fatalf("start: %d %v", code, b)
	}
	a := e.get("/api/trips/T11")
	if a["status"] != "completed" || num(a["endOdo"]) != 15300 || a["endOdoSource"] != "next_start" || a["endedAt"] != b["startedAt"] ||
		a["closedBy"].(map[string]any)["employeeId"] != "E01" || a["closedBy"].(map[string]any)["tripId"] != b["id"] ||
		reasonOf(a, "CLOSED_BY_NEXT") != "도착 기록이 없어 다음 운행 출발 15,300km로 마무리했습니다." || a["needsSupplement"] != true || has(a, "MANUAL_ODO") {
		t.Fatalf("closed: %v", a)
	}
	if r := e.get("/api/reservations/R04"); r["status"] != "returned" {
		t.Fatalf("reservation: %v", r)
	}
	// The previous user sees it to supplement (FR-112).
	org := e.get("/api/trips/organize?employeeId=E04")
	if sup := org["supplement"].([]any); len(sup) != 1 || sup[0].(map[string]any)["id"] != "T11" {
		t.Fatalf("supplement list: %v", org)
	}
	if code, body := e.do("POST", "/api/trips/T11/supplement", map[string]any{"employeeId": "E01", "destination": "x"}); code != 403 || body["code"] != "NOT_OWNER" {
		t.Fatalf("other user: %d %v", code, body)
	}
	if code, body := e.do("POST", "/api/trips/T11/supplement", map[string]any{"employeeId": "E04", "destination": "고객사", "endedAt": "2026-12-19T13:30:00+09:00"}); code != 400 || body["code"] != "END_AFTER_NEXT_START" {
		t.Fatalf("after next start: %d %v", code, body)
	}
	code, a = e.do("POST", "/api/trips/T11/supplement", map[string]any{"employeeId": "E04", "destination": "고객사",
		"endedAt": "2026-12-19T12:40:00+09:00", "objection": "실제로는 15,280km에 반납"})
	if code != 200 || a["needsSupplement"] != false || a["destination"] != "고객사" || num(a["endOdo"]) != 15300 ||
		!strings.Contains(reasonOf(a, "END_DISPUTED"), "실제로는 15,280km에 반납") || a["organizeStatus"] != "done" {
		t.Fatalf("supplement: %d %v", code, a)
	}
	// The closing trip is cancelled: the closed one says so (POL-202).
	e.do("POST", "/api/trips/"+b["id"].(string)+"/cancel", map[string]any{"employeeId": "E01", "reason": "잘못 누름"})
	if a := e.get("/api/trips/T11"); !strings.Contains(reasonOf(a, "CLOSING_TRIP_CANCELLED"), "취소되었습니다") || a["endOdoSource"] != "next_start" {
		t.Fatalf("closer cancelled: %v", a)
	}
}

func TestStartPhotoCannotClose(t *testing.T) {
	e := newEnv(t)
	_, ph := e.photo("V03", "start", 31, nil)
	code, b := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V03", "employeeId": "E01", "startPhotoId": ph["photoId"], "startOdo": 15200})
	if code != 200 {
		t.Fatalf("start: %d %v", code, b)
	}
	a := e.get("/api/trips/T11")
	if a["status"] != "in_use" || a["closeBlock"].(map[string]any)["code"] != "start_smaller" ||
		!strings.Contains(reasonOf(a, "CLOSE_FAILED"), "15,200km가 이 운행 출발 15,260km보다 작아 닫지 못했습니다") || has(a, "OPEN_TOO_LONG") {
		t.Fatalf("not closed: %v", a)
	}
	// FR-113: the admin closes it; a second try sees the change.
	if code, body := e.do("POST", "/api/admin/trips/T11/close", map[string]any{"employeeId": "E06", "endOdo": 15290}); code != 400 || body["field"] != "reason" {
		t.Fatalf("reason: %d %v", code, body)
	}
	code, a = e.do("POST", "/api/admin/trips/T11/close", map[string]any{"employeeId": "E06", "endOdo": 15290, "reason": "사용자 확인"})
	if code != 200 || a["endOdoSource"] != "admin" || a["closedBy"].(map[string]any)["reason"] != "사용자 확인" ||
		reasonOf(a, "CLOSED_BY_ADMIN") != "담당자가 도착 15,290km로 마무리했습니다. 사유: 사용자 확인" || has(a, "CLOSE_FAILED") {
		t.Fatalf("admin close: %d %v", code, a)
	}
	code, body := e.do("POST", "/api/admin/trips/T11/close", map[string]any{"employeeId": "E06", "endOdo": 15291, "reason": "다시"})
	if code != 409 || body["code"] != "TRIP_CHANGED" || body["trip"].(map[string]any)["id"] != "T11" {
		t.Fatalf("changed: %d %v", code, body)
	}
}

// ---------- FR-106, FR-109, NFR-407: photo only, late readings ----------

func TestPhotoOnlyAndLateReading(t *testing.T) {
	g := newGate(25150, 25210)
	e, _ := envWith(t, g)
	code, ph := e.photo("V01", "start", 40, map[string]string{"wait": "false"})
	if code != 200 || ph["readStatus"] != "pending" || ph["photoId"] == nil {
		t.Fatalf("no-wait upload: %d %v", code, ph)
	}
	if r := e.get("/api/photos/" + ph["photoId"].(string) + "/reading"); r["readStatus"] != "pending" {
		t.Fatalf("status: %v", r)
	}
	code, tr := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V01", "employeeId": "E02", "startPhotoId": ph["photoId"]})
	if code != 200 || tr["startOdo"] != nil || tr["startReading"] != "pending" || has(tr, "ODO_MISSING") {
		t.Fatalf("photo-only start: %d %v", code, tr)
	}
	id := tr["id"].(string)
	// The driver gives up waiting; the photo is in a trip, so it goes on.
	if _, c := e.do("POST", "/api/photos/"+ph["photoId"].(string)+"/reading/cancel", nil); c["kept"] != true {
		t.Fatalf("kept: %v", c)
	}
	org := e.get("/api/trips/organize?employeeId=E02")
	if p := org["pending"].([]any); len(p) != 1 || p[0].(map[string]any)["id"] != id {
		t.Fatalf("running with no start value is listed: %v", org)
	}
	e.release(g)
	tr = e.get("/api/trips/" + id)
	if num(tr["startOdo"]) != 25150 || tr["startReading"] != "done" || tr["startOdoSource"] != "photo" {
		t.Fatalf("filled: %v", tr)
	}
	if r := e.get("/api/photos/" + ph["photoId"].(string) + "/reading"); r["readStatus"] != "done" || num(r["odoAi"].(map[string]any)["value"]) != 25150 {
		t.Fatalf("status done: %v", r)
	}
	// Arrival: photo only, value later; a person's value is never replaced.
	e.now = e.now.Add(time.Hour)
	_, ph2 := e.photo("V01", "end", 41, map[string]string{"wait": "false"})
	code, tr = e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": "E02", "endPhotoId": ph2["photoId"], "destination": "판교"})
	if code != 200 || tr["endOdo"] != nil || tr["endReading"] != "pending" || tr["organizeStatus"] != "pending" {
		t.Fatalf("photo-only end: %d %v", code, tr)
	}
	code, res := e.do("POST", "/api/trips/organize", map[string]any{"employeeId": "E02", "items": []any{map[string]any{"tripId": id, "endOdo": 25200}}})
	if code != 200 || num(res["saved"]) != 1 {
		t.Fatalf("typed first: %d %v", code, res)
	}
	e.release(g)
	tr = e.get("/api/trips/" + id)
	if num(tr["endOdo"]) != 25200 || num(tr["odoAi"].(map[string]any)["end"].(map[string]any)["value"]) != 25210 || !has(tr, "AI_EDITED") || tr["organizeStatus"] != "done" {
		t.Fatalf("person's value kept: %v", tr)
	}
}

// A late arrival value below a photo start: ODO_REVERSED, back to organize.
func TestLateReadingReversed(t *testing.T) {
	g := newGate(25000)
	e, _ := envWith(t, g)
	code, tr := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V01", "employeeId": "E02", "startOdo": 25143, "manualReason": "사진 대신"})
	if code != 200 {
		t.Fatalf("start: %d %v", code, tr)
	}
	id := tr["id"].(string)
	e.now = e.now.Add(time.Hour)
	_, ph2 := e.photo("V01", "end", 43, map[string]string{"wait": "false"})
	_, tr = e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": "E02", "endPhotoId": ph2["photoId"], "destination": "판교"})
	if tr["organizeStatus"] != "pending" {
		t.Fatalf("waiting: %v", tr)
	}
	e.release(g)
	tr = e.get("/api/trips/" + id)
	if num(tr["endOdo"]) != 25000 || !has(tr, "ODO_REVERSED") || tr["organizeStatus"] != "pending" || tr["organizedAt"] != nil {
		t.Fatalf("reversed: %v", tr)
	}
}

func TestReadingCancelAndReplace(t *testing.T) {
	g := newGate(1000)
	e, _ := envWith(t, g)
	_, a := e.photo("V04", "start", 50, map[string]string{"wait": "false"})
	// The replaced reading is stopped before the new upload answers.
	_, b := e.photo("V04", "start", 51, map[string]string{"wait": "false", "replaces": a["photoId"].(string)})
	if r := e.get("/api/photos/" + a["photoId"].(string) + "/reading"); r["readStatus"] != "cancelled" {
		t.Fatalf("replaced: %v", r)
	}
	code, c := e.do("POST", "/api/photos/"+b["photoId"].(string)+"/reading/cancel", nil)
	if code != 200 || c["readStatus"] != "cancelled" || c["kept"] != false {
		t.Fatalf("cancel: %d %v", code, c)
	}
	if code, _ := e.do("GET", "/api/photos/PHNONE/reading", nil); code != 404 {
		t.Fatalf("unknown photo: %d", code)
	}
	cfg := e.get("/api/config/reading")
	if num(cfg["giveUpMs"]) != 30000 || num(cfg["serverTimeoutMs"]) != int(ai.Timeout()/time.Millisecond) {
		t.Fatalf("config: %v", cfg)
	}
}

// ---------- FR-108: organize several at once ----------

func TestOrganizeBatch(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	_, a := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01"})
	e.now = e.now.Add(time.Hour)
	_, a = e.do("POST", "/api/trips/"+a["id"].(string)+"/end", map[string]any{"employeeId": "E01", "endOdo": 40150})
	if a["organizeStatus"] != "pending" {
		t.Fatalf("no destination yet: %v", a)
	}
	org := e.get("/api/trips/organize?employeeId=E01")
	if num(org["count"]) != 1 || org["oldestEndedAt"] != a["endedAt"] {
		t.Fatalf("list: %v", org)
	}
	code, res := e.do("POST", "/api/trips/organize", map[string]any{"employeeId": "E01", "items": []any{
		map[string]any{"tripId": a["id"], "destination": "협력사", "stops": []string{"우체국"}},
		map[string]any{"tripId": "T03", "destination": "x"},
		map[string]any{"tripId": "T99", "destination": "x"},
	}})
	r := res["results"].([]any)
	if code != 200 || num(res["saved"]) != 1 || num(res["failed"]) != 2 || r[0].(map[string]any)["ok"] != true ||
		r[1].(map[string]any)["error"].(map[string]any)["code"] != "NOT_OWNER" || r[2].(map[string]any)["error"].(map[string]any)["code"] != "NOT_FOUND" {
		t.Fatalf("batch: %d %v", code, res)
	}
	tr := r[0].(map[string]any)["trip"].(map[string]any)
	if tr["organizeStatus"] != "done" || tr["organizedAt"] == nil || fmt.Sprint(tr["stops"]) != "[우체국]" || tr["waypoint"] != "우체국" {
		t.Fatalf("saved: %v", tr)
	}
	if code, body := e.do("POST", "/api/trips/organize", map[string]any{"employeeId": "E01"}); code != 400 || body["field"] != "items" {
		t.Fatalf("empty: %d %v", code, body)
	}
	if list := e.raw("GET", "/api/trips?organizeStatus=pending", nil); strings.Contains(list.Body.String(), a["id"].(string)) {
		t.Fatalf("filter: %s", list.Body.String())
	}
}

// POL-210 at read time.
func TestOrganizeOverdueAtRead(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	_, a := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01"})
	e.now = e.now.Add(time.Hour)
	_, a = e.do("POST", "/api/trips/"+a["id"].(string)+"/end", map[string]any{"employeeId": "E01", "endOdo": 40150})
	e.now = e.now.AddDate(0, 0, 3)
	tr := e.get("/api/trips/" + a["id"].(string))
	if reasonOf(tr, "ORGANIZE_OVERDUE") != "도착 후 3일이 지났는데 도착지가 비어 있습니다. 사용자에게 정리를 요청해 주세요." {
		t.Fatalf("overdue: %v", tr)
	}
}

// ---------- FR-105: correcting the start value ----------

func TestStartCorrection(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	_, a := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01"})
	id := a["id"].(string)
	e.now = e.now.Add(time.Hour)
	code, a := e.do("POST", "/api/trips/"+id+"/end", map[string]any{"startOdo": 40150, "endOdo": 40180, "destination": "협력사", "employeeId": "E01"})
	if code != 200 || num(a["startOdoCarried"]) != 40108 || a["startOdoSource"] != "manual" ||
		reasonOf(a, "ODO_GAP") != "직전 도착 40,108km와 출발 40,150km 사이 42km의 기록이 없습니다. 그 시간 예약 없음." || len(a["edits"].([]any)) != 1 {
		t.Fatalf("corrected: %d %v", code, a)
	}
	if code, body := e.do("POST", "/api/trips/"+id+"/end", map[string]any{"endOdo": 1, "employeeId": "E02"}); code != 403 || body["code"] != "NOT_OWNER" {
		t.Fatalf("owner: %d %v", code, body)
	}
	// Below a carried start: saved, ODO_REVERSED.
	e.now = e.now.Add(time.Hour)
	_, b := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E02"})
	e.now = e.now.Add(time.Hour)
	code, b = e.do("POST", "/api/trips/"+b["id"].(string)+"/end", map[string]any{"employeeId": "E02", "endOdo": 40170, "destination": "x"})
	if code != 200 || !has(b, "ODO_REVERSED") || b["organizeStatus"] != "done" {
		t.Fatalf("below carried: %d %v", code, b)
	}
}

// ---------- FR-121..126, POL-204/205: trips of several days ----------

func TestMultiDayTrip(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	code, a := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01", "returnDate": "2026-12-20"})
	if code != 200 || a["returnDate"] != "2026-12-20" {
		t.Fatalf("start: %d %v", code, a)
	}
	id := a["id"].(string)
	e.now = time.Date(2026, 12, 19, 23, 0, 0, 0, domain.KST)
	if tr := e.get("/api/trips/" + id); has(tr, "OPEN_TOO_LONG") {
		t.Fatalf("before the return day: %v", tr)
	}
	if code, body := e.do("PATCH", "/api/trips/"+id, map[string]any{"employeeId": "E01", "returnDate": "2026-12-18"}); code != 400 || body["code"] != "RETURN_DATE_PAST" {
		t.Fatalf("past: %d %v", code, body)
	}
	code, a = e.do("PATCH", "/api/trips/"+id, map[string]any{"employeeId": "E01", "returnDate": "2026-12-21",
		"stops": []string{"대전", "세종"}, "fuels": []any{map[string]any{"liters": 40.0, "amount": 70000, "card": "corporate"}}})
	if code != 200 || a["returnDate"] != "2026-12-21" || len(a["returnDateHistory"].([]any)) != 1 || a["waypoint"] != "대전, 세종" {
		t.Fatalf("patch: %d %v", code, a)
	}
	many := make([]string, 11)
	for i := range many {
		many[i] = fmt.Sprint("곳", i)
	}
	if code, body := e.do("PATCH", "/api/trips/"+id, map[string]any{"employeeId": "E01", "stops": many}); code != 400 || body["code"] != "STOPS_LIMIT" {
		t.Fatalf("stops: %d %v", code, body)
	}
	e.now = time.Date(2026, 12, 22, 0, 1, 0, 0, domain.KST)
	if tr := e.get("/api/trips/" + id); reasonOf(tr, "OPEN_TOO_LONG") != "돌아오는 날(12/21 18:00)에서 6시간 1분이 지났는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요." {
		t.Fatalf("return day over: %v", tr)
	}
	// Arrive with a second fuel; 1,350km over 4 days is not LONG_TRIP.
	code, a = e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": "E01", "endOdo": 40108 + 1350, "destination": "본사",
		"fuels": []any{map[string]any{"liters": 40.0, "amount": 70000, "card": "corporate"}, map[string]any{"liters": 20.5, "amount": 36000, "card": "personal"}}})
	if code != 200 || len(a["fuels"].([]any)) != 2 || num(a["fuel"].(map[string]any)["amount"]) != 106000 || has(a, "LONG_TRIP") || a["waypoint"] != "대전, 세종" {
		t.Fatalf("end: %d %v", code, a)
	}
	if code, body := e.do("PATCH", "/api/trips/"+id, map[string]any{"employeeId": "E01", "returnDate": "2026-12-25"}); code != 409 || body["code"] != "TRIP_NOT_OPEN" {
		t.Fatalf("return day after arrival: %d %v", code, body)
	}
	// Stats read every fuel entry.
	st := e.get("/api/stats?from=2026-12-18&to=2026-12-18&vehicleId=V02")
	if num(st["summary"].(map[string]any)["fuelAmount"]) < 106000 || num(st["fuelByCard"].(map[string]any)["personal"].(map[string]any)["amount"]) < 36000 {
		t.Fatalf("stats: %v", st["summary"])
	}
	// Excel: one row, stops and fuels one per line (FR-124).
	rec := e.raw("GET", "/api/trips/export?form=logbook&from=2026-12-18&to=2026-12-18&vehicleId=V02", nil)
	f, err := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	found := false
	rows, _ := f.GetRows(f.GetSheetList()[0])
	for _, r := range rows {
		if len(r) > 10 && r[9] == "대전\n세종\n본사" {
			found = true
			if r[10] != "40.0 / 70,000\n20.5 / 36,000" || r[11] != "법인\n개인" {
				t.Fatalf("fuel cells %q %q", r[10], r[11])
			}
		}
	}
	if !found {
		t.Fatalf("multi-day row not found: %v", rows)
	}
}

// A trip with an empty value has no Excel row.
func TestExportSkipsEmptyValues(t *testing.T) {
	g := newGate(1)
	e, _ := envWith(t, g)
	_, ph := e.photo("V01", "start", 60, map[string]string{"wait": "false"})
	_, a := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V01", "employeeId": "E02", "startPhotoId": ph["photoId"]})
	e.now = e.now.Add(time.Hour)
	e.do("POST", "/api/trips/"+a["id"].(string)+"/end", map[string]any{"employeeId": "E02", "endOdo": 25200, "destination": "판교"})
	rec := e.raw("GET", "/api/trips/export?form=logbook&from=2026-12-19&to=2026-12-19&vehicleId=V01", nil)
	if rec.Code != 200 {
		t.Fatalf("export: %d %s", rec.Code, rec.Body.String())
	}
	f, _ := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	rows, _ := f.GetRows(f.GetSheetList()[0])
	for _, r := range rows {
		if len(r) > 9 && r[9] == "판교" {
			t.Fatalf("empty start value exported: %v", r)
		}
	}
	e.release(g)
}

// ---------- FR-141, POL-214, NFR-405: 다녀온 기록 ----------

func TestOneShotRecord(t *testing.T) {
	e := newEnv(t)
	body := map[string]any{"vehicleId": "V03", "employeeId": "E01", "endOdo": 15400, "destination": "고객사",
		"startedAt": "2026-12-19T12:00:00+09:00", "endedAt": "2026-12-19T12:50:00+09:00"}
	code, res := e.do("POST", "/api/trips", body)
	if code != 409 || res["code"] != "START_ODO_REQUIRED" || res["field"] != "startOdo" || res["prevTrip"].(map[string]any)["tripId"] != "T11" ||
		!strings.Contains(res["message"].(string), "출발값을 이어받지 못했습니다") {
		t.Fatalf("open trip: %d %v", code, res)
	}
	body["startOdo"] = 15330
	body["requestId"] = "quick-1"
	rec := e.raw("POST", "/api/trips", body)
	var a map[string]any
	json.Unmarshal(rec.Body.Bytes(), &a)
	if rec.Code != 200 || a["startOdoSource"] != "manual" || a["returnDate"] != "2026-12-19" {
		t.Fatalf("saved: %d %v", rec.Code, a)
	}
	rec2 := e.raw("POST", "/api/trips", body)
	var b map[string]any
	json.Unmarshal(rec2.Body.Bytes(), &b)
	if b["id"] != a["id"] || rec2.Header().Get("Idempotent-Replay") != "true" {
		t.Fatalf("replay: %v %v", a["id"], b["id"])
	}
	// The open trip is not closed by a quick record.
	if tr := e.get("/api/trips/T11"); tr["status"] != "in_use" {
		t.Fatalf("T11: %v", tr)
	}
	// Carried value accepted when nothing asks for a photo.
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	code, c := e.do("POST", "/api/trips", map[string]any{"vehicleId": "V02", "employeeId": "E01", "startOdo": 40108, "endOdo": 40120,
		"startedAt": "2026-12-18T17:10:00+09:00", "endedAt": "2026-12-18T17:40:00+09:00", "destination": "우체국"})
	if code != 200 || c["startOdoSource"] != "carried" || has(c, "START_PHOTO_MISSING") {
		t.Fatalf("carried quick: %d %v", code, c)
	}
}

// NFR-405: the request id survives a restart.
func TestIdempotencyAfterRestart(t *testing.T) {
	dir := t.TempDir()
	open := func() (*env, *store.Store) {
		st, err := store.Open(dir)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := st.SeedIfEmpty(false); err != nil {
			t.Fatal(err)
		}
		e := &env{t: t, now: time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)}
		s := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
		s.now = func() time.Time { return e.now }
		e.h, e.s = s.Handler(), s
		return e, st
	}
	body := map[string]any{"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "manualReason": "x", "endOdo": 8120,
		"startedAt": "2026-12-19T11:00:00+09:00", "endedAt": "2026-12-19T11:30:00+09:00", "requestId": "same"}
	e1, st1 := open()
	_, a := e1.do("POST", "/api/trips", body)
	st1.Close()
	e2, st2 := open()
	defer st2.Close()
	rec := e2.raw("POST", "/api/trips", body)
	var b map[string]any
	json.Unmarshal(rec.Body.Bytes(), &b)
	if a["id"] == nil || b["id"] != a["id"] || rec.Header().Get("Idempotent-Replay") != "true" {
		t.Fatalf("after restart: %v vs %v", a["id"], b["id"])
	}
	list := e2.raw("GET", "/api/trips?vehicleId=V04", nil)
	if n := strings.Count(list.Body.String(), `"startedAt":"2026-12-19T11:00:00+09:00"`); n != 1 {
		t.Fatalf("saved %d times", n)
	}
}

// ---------- FR-114 ----------

func TestSettingsV2(t *testing.T) {
	e := newEnv(t)
	s := e.get("/api/admin/settings")
	if s["startPhotoPolicy"] != "conditional" || num(s["conditionalHours"]) != 12 || num(s["longTripDailyKm"]) != 700 || num(s["longTripKm"]) != 700 || num(s["organizeDays"]) != 3 {
		t.Fatalf("defaults: %v", s)
	}
	if code, body := e.do("PUT", "/api/admin/settings", map[string]any{"conditionalHours": 0}); code != 400 || body["field"] != "conditionalHours" ||
		body["message"] != "출발 사진 조건 시간은(는) 1~72 사이로 입력해 주세요." {
		t.Fatalf("range: %d %v", code, body)
	}
	_, s = e.do("PUT", "/api/admin/settings", map[string]any{"longTripKm": 650, "organizeDays": 5})
	if num(s["longTripDailyKm"]) != 650 || num(s["longTripKm"]) != 650 || num(s["organizeDays"]) != 5 || s["startPhotoPolicy"] != "conditional" {
		t.Fatalf("saved: %v", s)
	}
	if code, _ := e.do("PUT", "/api/admin/settings", map[string]any{"startPhotoPolicy": "sometimes"}); code != 400 {
		t.Fatalf("policy: %d", code)
	}
}

// NFR-402: fixture trips (stored before v2) read with the derived fields.
func TestOldTripsRead(t *testing.T) {
	e := newEnv(t)
	tr := e.get("/api/trips/T01")
	if tr["startOdoSource"] != "photo" || tr["endOdoSource"] != "photo" || tr["startPhotoPolicy"] != "always" || tr["returnDate"] != "2026-12-18" ||
		tr["stops"] == nil || tr["fuels"] == nil || tr["organizeStatus"] != "done" || tr["needsSupplement"] != false {
		t.Fatalf("old trip: %v", tr)
	}
	if tr := e.get("/api/trips/T10"); tr["startOdoSource"] != "manual" {
		t.Fatalf("old manual start: %v", tr)
	}
}

// Demo trips for the screens (09-api.md §12).
func TestSeedScenarios(t *testing.T) {
	e := newEnv(t)
	ok, err := e.s.SeedScenarios(e.now)
	if err != nil || !ok {
		t.Fatalf("seed: %v %v", ok, err)
	}
	if again, _ := e.s.SeedScenarios(e.now); again {
		t.Fatal("seeded twice")
	}
	org := e.get("/api/trips/organize?employeeId=E01")
	var pendingCars, supCars []string
	for _, p := range org["pending"].([]any) {
		pendingCars = append(pendingCars, p.(map[string]any)["vehicleId"].(string))
	}
	for _, p := range org["supplement"].([]any) {
		supCars = append(supCars, p.(map[string]any)["vehicleId"].(string))
	}
	if fmt.Sprint(pendingCars) != "[V07]" || fmt.Sprint(supCars) != "[V08]" {
		t.Fatalf("organize: %v %v", pendingCars, supCars)
	}
	if v := e.get("/api/vehicles/V09"); v["openTrip"].(map[string]any)["returnDate"] != e.now.AddDate(0, 0, 1).Format("2006-01-02") {
		t.Fatalf("multi-day: %v", v)
	}
	c := e.get("/api/vehicles/V10/start-check?employeeId=E01")
	if c["prevTrip"].(map[string]any)["returnDatePassed"] != true || c["photoRequired"] != true {
		t.Fatalf("open trip: %v", c)
	}
}

// FR-115: editing startedAt/endedAt on photo trips (organize, supplement,
// driver patch, admin patch) validates order/future and re-judges neighbours.
func TestEditTripTimesAndRejudgeNeighbours(t *testing.T) {
	e := newEnv(t) // 2026-12-19 13:00 KST

	// Create three consecutive photo trips on V02 after its seeded 12/18 17:00 arrival (40,108km):
	// A: 08:00~09:00 (40,108 -> 40,120), B: 09:30~10:30 (40,120 -> 40,150), C: 11:00~12:00 (40,150 -> 40,180).
	mkPhotoTrip := func(shade uint8, emp, sAt, eAt string, sOdo, eOdo int, dest string) string {
		_, ps := e.photo("V02", "start", shade, nil)
		e.now = domain.MustTime(sAt)
		code, st := e.do("POST", "/api/trips/start", map[string]any{
			"vehicleId": "V02", "employeeId": emp, "startPhotoId": ps["photoId"], "startOdo": sOdo, "startedAt": sAt,
		})
		if code != 200 {
			t.Fatalf("start %s: %d %v", sAt, code, st)
		}
		id := st["id"].(string)
		_, pe := e.photo("V02", "end", shade+1, nil)
		e.now = domain.MustTime(eAt)
		code, en := e.do("POST", "/api/trips/"+id+"/end", map[string]any{
			"employeeId": emp, "endPhotoId": pe["photoId"], "endOdo": eOdo, "endedAt": eAt, "destination": dest,
		})
		if code != 200 {
			t.Fatalf("end %s: %d %v", eAt, code, en)
		}
		return id
	}

	idA := mkPhotoTrip(40, "E01", "2026-12-19T08:00:00+09:00", "2026-12-19T09:00:00+09:00", 40108, 40120, "판교")
	idB := mkPhotoTrip(44, "E01", "2026-12-19T09:30:00+09:00", "2026-12-19T10:30:00+09:00", 40120, 40150, "")
	idC := mkPhotoTrip(48, "E02", "2026-12-19T11:00:00+09:00", "2026-12-19T12:00:00+09:00", 40150, 40180, "수원")
	e.now = time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)

	// Confirm A and C before editing B.
	e.do("POST", "/api/admin/trips/"+idA+"/confirm", map[string]any{"employeeId": "E06"})
	e.do("POST", "/api/admin/trips/"+idC+"/confirm", map[string]any{"employeeId": "E06"})

	// Validation on organize: future time (400 TIME_IN_FUTURE) and reversed time (400 TIME_REVERSED).
	orgCall := func(item map[string]any) map[string]any {
		code, res := e.do("POST", "/api/trips/organize", map[string]any{
			"employeeId": "E01",
			"items":      []any{item},
		})
		if code != 200 {
			t.Fatalf("organize http: %d %v", code, res)
		}
		return res["results"].([]any)[0].(map[string]any)
	}
	if r := orgCall(map[string]any{"tripId": idB, "endedAt": "2026-12-19T13:30:00+09:00"}); r["ok"] != false ||
		r["error"].(map[string]any)["code"] != "TIME_IN_FUTURE" {
		t.Fatalf("future organize: %v", r)
	}
	if r := orgCall(map[string]any{"tripId": idB, "startedAt": "2026-12-19T10:30:00+09:00", "endedAt": "2026-12-19T10:00:00+09:00"}); r["ok"] != false ||
		r["error"].(map[string]any)["code"] != "TIME_REVERSED" {
		t.Fatalf("reversed organize: %v", r)
	}
	// Open trip refuses endedAt on organize with TRIP_NOT_ENDED.
	if code, r := e.do("PATCH", "/api/trips/T11", map[string]any{"employeeId": "E04", "endedAt": "2026-12-19T12:00:00+09:00"}); code != 409 || r["code"] != "TRIP_NOT_ENDED" {
		t.Fatalf("open endedAt: %d %v", code, r)
	}

	// Move B to overlap A (08:30~09:20): saved, and A gains TIME_OVERLAP + reopens review,
	// while C (previously following B, now following A 40,120 -> 40,150) gains ODO_GAP!
	r := orgCall(map[string]any{
		"tripId":      idB,
		"startedAt":   "2026-12-19T08:30:00+09:00",
		"endedAt":     "2026-12-19T09:20:00+09:00",
		"destination": "광교",
	})
	if r["ok"] != true {
		t.Fatalf("overlap organize save: %v", r)
	}
	trA := e.get("/api/trips/" + idA)
	trB := e.get("/api/trips/" + idB)
	if !has(trB, "TIME_OVERLAP") || !has(trA, "TIME_OVERLAP") || trA["reviewStatus"] != "unconfirmed" {
		t.Fatalf("A/B overlap expected: A=%v B=%v", trA, trB)
	}
	if !strings.Contains(fmt.Sprint(trB["edits"]), "startedAt") || !strings.Contains(fmt.Sprint(trB["edits"]), "endedAt") {
		t.Fatalf("edits missing time fields: %v", trB["edits"])
	}

	// Move B past C via admin PATCH (12:10~12:40): A's TIME_OVERLAP clears, C (40,150 after A's 40,120) gets ODO_GAP,
	// and B (40,120 after C's 40,180) gets ODO_BACKWARD.
	code, adm := e.do("PATCH", "/api/admin/trips/"+idB, map[string]any{
		"employeeId": "E06",
		"startedAt":  "2026-12-19T12:10:00+09:00",
		"endedAt":    "2026-12-19T12:40:00+09:00",
	})
	if code != 200 || !has(adm, "ODO_BACKWARD") {
		t.Fatalf("admin time-only patch: %d %v", code, adm)
	}
	trA = e.get("/api/trips/" + idA)
	trC := e.get("/api/trips/" + idC)
	if has(trA, "TIME_OVERLAP") {
		t.Fatalf("A overlap should clear: %v", trA)
	}
	if !has(trC, "ODO_GAP") || trC["reviewStatus"] != "unconfirmed" {
		t.Fatalf("C should get ODO_GAP and reopen: %v", trC)
	}

	// Admin PATCH validation: TIME_REVERSED and TIME_IN_FUTURE.
	if code, errB := e.do("PATCH", "/api/admin/trips/"+idB, map[string]any{
		"employeeId": "E06", "startedAt": "2026-12-19T12:50:00+09:00", "endedAt": "2026-12-19T12:40:00+09:00",
	}); code != 400 || errB["code"] != "TIME_REVERSED" {
		t.Fatalf("admin reversed: %d %v", code, errB)
	}
	if code, errB := e.do("PATCH", "/api/admin/trips/"+idB, map[string]any{
		"employeeId": "E06", "endedAt": "2026-12-19T13:20:00+09:00",
	}); code != 400 || errB["code"] != "TIME_IN_FUTURE" {
		t.Fatalf("admin future: %d %v", code, errB)
	}

	// Restore B to 09:30~10:30 via driver PATCH: both B and C return to clean continuity.
	code, restored := e.do("PATCH", "/api/trips/"+idB, map[string]any{
		"employeeId": "E01",
		"startedAt":  "2026-12-19T09:30:00+09:00",
		"endedAt":    "2026-12-19T10:30:00+09:00",
	})
	if code != 200 || has(restored, "ODO_BACKWARD") || has(restored, "TIME_OVERLAP") {
		t.Fatalf("driver patch restore: %d %v", code, restored)
	}
	if trC = e.get("/api/trips/" + idC); has(trC, "ODO_GAP") {
		t.Fatalf("C gap should clear after restore: %v", trC)
	}

	// Supplement path also accepts startedAt + endedAt edits with validation.
	_, phClose := e.photo("V03", "start", 52, nil)
	code, closer := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V03", "employeeId": "E01", "startPhotoId": phClose["photoId"], "startOdo": 15310,
	})
	if code != 200 {
		t.Fatalf("close T11: %d %v", code, closer)
	}
	if code, errS := e.do("POST", "/api/trips/T11/supplement", map[string]any{
		"employeeId": "E04", "destination": "고객사",
		"startedAt": "2026-12-19T12:45:00+09:00", "endedAt": "2026-12-19T12:30:00+09:00",
	}); code != 400 || errS["code"] != "TIME_REVERSED" {
		t.Fatalf("supplement reversed: %d %v", code, errS)
	}
	code, sup := e.do("POST", "/api/trips/T11/supplement", map[string]any{
		"employeeId": "E04", "destination": "고객사",
		"startedAt": "2026-12-19T10:45:00+09:00", "endedAt": "2026-12-19T12:30:00+09:00",
	})
	if code != 200 || sup["startedAt"] != "2026-12-19T10:45:00+09:00" || sup["endedAt"] != "2026-12-19T12:30:00+09:00" ||
		!strings.Contains(fmt.Sprint(sup["edits"]), "startedAt") {
		t.Fatalf("supplement both times: %d %v", code, sup)
	}
}
