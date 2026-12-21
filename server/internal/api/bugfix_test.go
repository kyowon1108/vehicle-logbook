package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"image"
	"image/png"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
	"github.com/xuri/excelize/v2"
)

// raw is like env.do but also returns the recorder (headers, body bytes).
func (e *env) raw(method, path string, body any) *httptest.ResponseRecorder {
	var buf bytes.Buffer
	if body != nil {
		json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	return rec
}

func (e *env) manualStart(vehicleID, employeeID string, odo int) map[string]any {
	code, t := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": vehicleID, "employeeId": employeeID, "startOdo": odo, "manualReason": "테스트", "origin": "본사",
	})
	if code != 200 {
		e.t.Fatalf("start %s: %d %v", vehicleID, code, t)
	}
	return t
}

// Bug 1: bulk confirm skips in-use trips; single confirm refuses them.
func TestConfirmSkipsInUse(t *testing.T) {
	e := newEnv(t)
	open := e.manualStart("V04", "E02", 8105)
	openID := open["id"].(string)

	rec := e.raw("GET", "/api/trips?status=completed&vehicleId=V01", nil)
	var done []map[string]any
	json.Unmarshal(rec.Body.Bytes(), &done)
	if len(done) == 0 {
		t.Fatal("no completed trip in seed")
	}
	doneID := done[0]["id"].(string)

	rec = e.raw("POST", "/api/admin/trips/confirm-bulk", map[string]any{"ids": []string{doneID, openID}, "employeeId": "E06"})
	if rec.Code != 200 {
		t.Fatalf("bulk: %d %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("X-Skipped-Ids"); got != openID {
		t.Fatalf("X-Skipped-Ids = %q, want %s", got, openID)
	}
	var out []map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	for _, tr := range out {
		want := "confirmed"
		if tr["id"] == openID {
			want = "unconfirmed"
		}
		if tr["reviewStatus"] != want {
			t.Errorf("%s reviewStatus = %v, want %s", tr["id"], tr["reviewStatus"], want)
		}
	}

	code, body := e.do("POST", "/api/admin/trips/"+openID+"/confirm", map[string]any{"employeeId": "E06"})
	if code != 409 || body["code"] != "TRIP_NOT_COMPLETED" {
		t.Fatalf("single confirm in-use: %d %v", code, body)
	}
}

// Bug 1b: a confirmed trip whose re-judgement raises a check is reopened.
func TestReopenIfFlagged(t *testing.T) {
	at := "2026-12-19T10:00:00+09:00"
	by := "E06"
	tr := domain.Trip{ReviewStatus: "confirmed", ConfirmedBy: &by, ConfirmedAt: &at,
		Checks: []domain.TripCheck{{Code: "ODO_BACKWARD", Level: rules.LevelMismatch}}}
	reopenIfFlagged(&tr)
	if tr.ReviewStatus != "unconfirmed" || tr.ConfirmedBy != nil || tr.ConfirmedAt != nil {
		t.Fatalf("not reopened: %+v", tr)
	}
	ok := domain.Trip{ReviewStatus: "confirmed", ConfirmedBy: &by, ConfirmedAt: &at, Checks: []domain.TripCheck{}}
	reopenIfFlagged(&ok)
	if ok.ReviewStatus != "confirmed" {
		t.Fatal("clean trip should stay confirmed")
	}
}

type failAI struct{ err error }

func (failAI) Name() string { return "fail" }
func (f failAI) Extract(context.Context, []byte, string, ai.Hint) (ai.Result, error) {
	return ai.Result{}, f.err
}

// Bug 3: a failed extraction still returns the stored photo id, and the trip
// keeps the photo (MANUAL_ODO, not START_PHOTO_MISSING).
func TestExtractFailureKeepsPhoto(t *testing.T) {
	for _, fe := range []struct {
		err  error
		code string
	}{{errors.New("boom"), "AI_FAILED"}, {ai.ErrTimeout, "AI_TIMEOUT"}} {
		st, err := store.Open(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { st.Close() })
		if _, err := st.SeedIfEmpty(false); err != nil {
			t.Fatal(err)
		}
		e := &env{t: t, now: time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)}
		s := New(st, failAI{fe.err}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
		s.now = func() time.Time { return e.now }
		t.Cleanup(s.WaitReadings)
		e.h, e.s = s.Handler(), s

		img := image.NewRGBA(image.Rect(0, 0, 4, 4))
		var pic bytes.Buffer
		png.Encode(&pic, img)
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		fw, _ := mw.CreateFormFile("photo", "odo.png")
		fw.Write(pic.Bytes())
		mw.WriteField("vehicleId", "V04")
		mw.WriteField("side", "start")
		mw.Close()
		req := httptest.NewRequest("POST", "/api/odometer/extract", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, req)
		if rec.Code != 200 {
			t.Fatalf("%s: extract %d %s", fe.code, rec.Code, rec.Body.String())
		}
		var ex map[string]any
		json.Unmarshal(rec.Body.Bytes(), &ex)
		pid, _ := ex["photoId"].(string)
		xe, _ := ex["extractError"].(map[string]any)
		if pid == "" || xe == nil || xe["code"] != fe.code {
			t.Fatalf("%s: response %v", fe.code, ex)
		}
		if odo := ex["odoAi"].(map[string]any); odo["value"] != nil {
			t.Fatalf("value should be null: %v", odo)
		}
		code, tr := e.do("POST", "/api/trips/start", map[string]any{
			"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "startPhotoId": pid, "origin": "본사",
		})
		if code != 200 {
			t.Fatalf("start with failed photo: %d %v", code, tr)
		}
		if tr["startPhotoUrl"] == nil {
			t.Fatal("photo dropped from trip")
		}
		cs := codesOf(tr)
		if strings.Contains(cs, "START_PHOTO_MISSING") || !strings.Contains(cs, "MANUAL_ODO") {
			t.Fatalf("checks = %s", cs)
		}
	}
}

// Bug 4: SUV and truck can be added.
func TestCreateVehicleCategories(t *testing.T) {
	e := newEnv(t)
	for i, c := range []struct{ in, want string }{{"SUV", "SUV"}, {"화물", "화물"}, {"승합", "승합"}, {"승용", "승용"}, {"경차", "경차"}, {"truck", "화물"}, {"", "승용"}} {
		plate := []string{"11가1111", "22나2222", "33다3333", "44라4444", "55마5555", "66바6666", "77사7777"}[i]
		code, v := e.do("POST", "/api/vehicles", map[string]any{"plateNo": plate, "model": "테스트", "kind": "corporate", "category": c.in})
		if code != 201 || v["category"] != c.want {
			t.Fatalf("category %q: %d %v", c.in, code, v)
		}
	}
	if code, _ := e.do("POST", "/api/vehicles", map[string]any{"plateNo": "88아8888", "model": "x", "kind": "corporate", "category": "버스"}); code != 400 {
		t.Fatalf("unknown category: %d", code)
	}
}

// Bug 5: expense account keeps its (판) prefix; accountTitle falls back to it.
func TestExpenseAccountPrefixSaved(t *testing.T) {
	e := newEnv(t)
	open := e.manualStart("V05", "E01", 25256)
	e.now = e.now.Add(time.Hour)
	code, tr := e.do("POST", "/api/trips/"+open["id"].(string)+"/end", map[string]any{
		"employeeId": "E01", "endOdo": 25300, "endPhotoMissingReason": "테스트", "destination": "고객사", "expenseAccount": "(판)여비교통비",
	})
	if code != 200 || tr["expenseAccount"] != "(판)여비교통비" || tr["accountTitle"] != "(판)여비교통비" {
		t.Fatalf("end: %d %v", code, tr)
	}
	if templateAccount("(판)여비교통비") != "여비교통비" || templateAccount("（제）복리후생비") != "복리후생비" {
		t.Fatal("prefix not stripped for Excel")
	}
}

// Bug 6: the personal export narrowed by employeeId holds one driver only.
func TestPersonalExportOneEmployee(t *testing.T) {
	e := newEnv(t)
	sheets := func(q string) int {
		rec := e.raw("GET", "/api/trips/export?"+q, nil)
		if rec.Code != 200 {
			t.Fatalf("export %s: %d %s", q, rec.Code, rec.Body.String())
		}
		f, err := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
		if err != nil {
			t.Fatal(err)
		}
		return len(f.GetSheetList()) - 1 // minus 목록
	}
	all := sheets("form=personal&from=2026-12-01&to=2026-12-19")
	one := sheets("form=personal&employeeId=E01&from=2026-12-01&to=2026-12-19")
	if all < 2 || one != 1 {
		t.Fatalf("employee sheets: all=%d E01=%d", all, one)
	}
}

// Someone else's personal car cannot be started.
func TestPersonalNotOwner(t *testing.T) {
	e := newEnv(t)
	code, body := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V05", "employeeId": "E03", "startOdo": 25256, "manualReason": "x",
	})
	if code != 403 || body["code"] != "PERSONAL_NOT_OWNER" || body["field"] != "vehicleId" {
		t.Fatalf("other's personal car: %d %v", code, body)
	}
	e.manualStart("V05", "E01", 25256) // owner is fine
}

// A trip entered with an earlier start time whose ODO runs past the next
// trip's start: the one mismatch is shown on the later trip only (it reads
// as going backward), not on both.
func TestBackdatedTripOdoOrder(t *testing.T) {
	e := newEnv(t)
	code, tr := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "manualReason": "x", "origin": "본사",
		"startedAt": "2026-11-19T09:00:00+09:00", "endedAt": "2026-11-19T11:00:00+09:00",
		"endOdo": 8145, "endPhotoMissingReason": "x", "destination": "고객사",
	})
	if code != 200 {
		t.Fatalf("create: %d %v", code, tr)
	}
	if strings.Contains(codesOf(tr), "ODO_ORDER") {
		t.Fatalf("backdated trip checks = %s", codesOf(tr))
	}
	rec := e.raw("GET", "/api/trips?vehicleId=V04", nil)
	var list []map[string]any
	json.Unmarshal(rec.Body.Bytes(), &list)
	// The earliest seeded V04 trip (next after the backdated one) now reads
	// as going backward.
	var next map[string]any
	for _, x := range list {
		if x["id"] == tr["id"] {
			continue
		}
		if next == nil || x["startedAt"].(string) < next["startedAt"].(string) {
			next = x
		}
	}
	if next == nil || !strings.Contains(codesOf(next), "ODO_BACKWARD") {
		t.Fatalf("next trip not re-judged: %v", next)
	}
}

func TestFillRecordOdo(t *testing.T) {
	ip := func(v int) *int { return &v }
	sp := func(v string) *string { return &v }
	v := domain.Vehicle{ID: "V1", LastOdo: ip(20200)}
	trips := []domain.Trip{
		{ID: "T1", VehicleID: "V1", StartedAt: "2026-12-10T09:00:00+09:00", EndedAt: sp("2026-12-10T10:00:00+09:00"), StartOdo: ip(20000), EndOdo: ip(20050)},
		{ID: "T2", VehicleID: "V1", StartedAt: "2026-12-18T09:00:00+09:00", EndedAt: sp("2026-12-18T10:00:00+09:00"), StartOdo: ip(20100), EndOdo: ip(20200)},
	}
	recs := fillRecordOdo([]domain.MaintenanceRecord{
		{ID: "M1", VehicleID: "V1", Date: "2026-12-12", Item: "엔진오일·필터"},
		{ID: "M2", VehicleID: "V1", Date: "2026-12-01", Item: "엔진오일·필터"},
		{ID: "M3", VehicleID: "V1", Date: "2026-12-12", Item: "엔진오일·필터", Odo: ip(1)},
	}, trips, v)
	if *recs[0].Odo != 20050 || recs[1].Odo != nil || *recs[2].Odo != 1 {
		t.Fatalf("odo = %v %v %v", recs[0].Odo, recs[1].Odo, recs[2].Odo)
	}
	none := fillRecordOdo([]domain.MaintenanceRecord{{ID: "M1", Date: "2026-12-12"}}, nil, domain.Vehicle{ID: "V9"})
	if none[0].Odo != nil {
		t.Fatal("unknown odo should stay nil")
	}
}

// Review 26: a car in maintenance cannot be booked (create or move a booking onto it).
func TestReservationRejectsMaintenanceVehicle(t *testing.T) {
	e := newEnv(t)
	st, v := e.do("GET", "/api/vehicles/V02", nil)
	if st != 200 {
		t.Fatalf("get V02: %d %v", st, v)
	}
	st, body := e.do("PUT", "/api/vehicles/V02", map[string]any{
		"plateNo": v["plateNo"], "model": v["model"], "kind": v["kind"], "category": v["category"], "status": "maintenance",
	})
	if st != 200 || body["status"] != "maintenance" {
		t.Fatalf("set maintenance: %d %v", st, body)
	}
	st, body = e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V02", "employeeId": "E02", "startAt": "2026-12-22T10:00:00+09:00", "endAt": "2026-12-22T11:00:00+09:00",
	})
	if st != 409 || body["code"] != "VEHICLE_UNAVAILABLE" {
		t.Fatalf("create on maintenance car: %d %v", st, body)
	}
	st, body = e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V03", "employeeId": "E02", "startAt": "2026-12-22T10:00:00+09:00", "endAt": "2026-12-22T11:00:00+09:00",
	})
	if st != 201 {
		t.Fatalf("create on V03: %d %v", st, body)
	}
	st, body = e.do("PATCH", "/api/reservations/"+body["id"].(string), map[string]any{"employeeId": "E02", "vehicleId": "V02"})
	if st != 409 || body["code"] != "VEHICLE_UNAVAILABLE" {
		t.Fatalf("move onto maintenance car: %d %v", st, body)
	}
}
