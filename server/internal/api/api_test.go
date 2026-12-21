package api

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

type env struct {
	t   *testing.T
	h   http.Handler
	now time.Time
	s   *Server
}

func newEnv(t *testing.T) *env {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.SeedIfEmpty(false); err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, now: time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)}
	s := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	s.now = func() time.Time { return e.now }
	t.Cleanup(s.WaitReadings) // before the store closes
	e.h, e.s = s.Handler(), s
	// The default asks for a start photo every time (TestDefaultStartPhotoAlways).
	// The tests written for the conditional policy keep running under it.
	e.do("PUT", "/api/admin/settings", map[string]any{"startPhotoPolicy": "conditional"})
	return e
}

func (e *env) do(method, path string, body any) (int, map[string]any) {
	var buf bytes.Buffer
	if body != nil {
		json.NewEncoder(&buf).Encode(body)
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func (e *env) upload(vehicleID, side string, shade uint8) map[string]any {
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	for i := range img.Pix {
		img.Pix[i] = shade
	}
	img.Set(0, 0, color.RGBA{shade, 1, 2, 255})
	var pic bytes.Buffer
	png.Encode(&pic, img)
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("photo", "odo.png")
	fw.Write(pic.Bytes())
	mw.WriteField("vehicleId", vehicleID)
	mw.WriteField("side", side)
	mw.Close()
	req := httptest.NewRequest("POST", "/api/odometer/extract", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	if rec.Code != 200 {
		e.t.Fatalf("extract: %d %s", rec.Code, rec.Body.String())
	}
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	return out
}

func codesOf(trip map[string]any) string {
	var cs []string
	for _, c := range trip["checks"].([]any) {
		cs = append(cs, c.(map[string]any)["code"].(string))
	}
	return strings.Join(cs, ",")
}

func TestTripFlow(t *testing.T) {
	e := newEnv(t)
	start := e.upload("V01", "start", 10)
	st, trip := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E01", "startOdo": 25143, "startPhotoId": start["photoId"],
		"origin": "용인 본사", "usage": "general",
	})
	if st != 200 || trip["status"] != "in_use" || trip["reservationId"] != "R05" {
		t.Fatalf("start: %d %v", st, trip)
	}
	id := trip["id"].(string)

	// Same person again → 409; another person on the same car → accepted.
	if st, body := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01", "startOdo": 1, "manualReason": "x"}); st != 409 || body["code"] != "VEHICLE_IN_USE" {
		t.Fatalf("same person: %d %v", st, body)
	}
	if st, body := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V01", "employeeId": "E02", "startOdo": 25200}); st != 400 || body["field"] != "manualReason" {
		t.Fatalf("manualReason required: %d %v", st, body)
	}

	e.now = e.now.Add(40 * time.Minute)
	if st, body := e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": "E01", "endOdo": 25150, "endPhotoId": start["photoId"]}); st != 400 || body["code"] != "SAME_PHOTO" {
		t.Fatalf("same photo: %d %v", st, body)
	}
	if st, body := e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": "E01", "endOdo": 25100}); st != 400 || body["code"] != "ODO_NOT_INCREASING" {
		t.Fatalf("odo: %d %v", st, body)
	}
	end := e.upload("V01", "end", 200)
	st, trip = e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": "E01", "endOdo": end["odoAi"].(map[string]any)["value"], "endPhotoId": end["photoId"], "destination": "판교"})
	if st != 200 || trip["status"] != "completed" || trip["level"] != "ok" {
		t.Fatalf("end: %d %v", st, trip)
	}
	if _, r := e.do("GET", "/api/reservations/R05", nil); r["status"] != "returned" || r["tripId"] != id {
		t.Fatalf("reservation: %v", r)
	}

	// Admin PATCH re-judges and resets review.
	e.do("POST", "/api/admin/trips/"+id+"/confirm", map[string]any{"employeeId": "E06"})
	st, trip = e.do("PATCH", "/api/admin/trips/"+id, map[string]any{"startOdo": 25143, "endOdo": 25143})
	if st != 200 || trip["reviewStatus"] != "unconfirmed" || !strings.Contains(codesOf(trip), "ZERO_DISTANCE") || !strings.Contains(codesOf(trip), "AI_EDITED") {
		t.Fatalf("patch: %d %v", st, trip)
	}

	// Equal odometer on arrival is saved and flagged (note 4).
	st, trip = e.do("POST", "/api/trips", map[string]any{"vehicleId": "V04", "employeeId": "E04", "startOdo": 8105, "manualReason": "사진 없음",
		"startedAt": "2026-12-19T03:00:00Z", "endOdo": 8105})
	if st != 200 || !strings.Contains(codesOf(trip), "ZERO_DISTANCE") || trip["startedAt"] != "2026-12-19T12:00:00+09:00" {
		t.Fatalf("one-shot: %d %v", st, trip)
	}
}

func TestReservationConflict(t *testing.T) {
	e := newEnv(t)
	st, body := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V01", "employeeId": "E02", "startAt": "2026-12-19T14:30:00+09:00", "endAt": "2026-12-19T15:30:00+09:00",
	})
	if st != 409 || body["code"] != "RESERVATION_CONFLICT" {
		t.Fatalf("%d %v", st, body)
	}
	c := body["conflict"].(map[string]any)
	if c["reservation"].(map[string]any)["id"] != "R05" || c["suggestedStartAt"] != "2026-12-19T13:00:00+09:00" {
		t.Fatalf("conflict body: %v", c)
	}
	st, body = e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V01", "employeeId": "E02", "startAt": "2026-12-19T18:00:00+09:00", "endAt": "2026-12-19T19:00:00+09:00",
	})
	if st != 201 || body["status"] != "active" || body["department"] != "영업2팀" {
		t.Fatalf("%d %v", st, body)
	}
}

// 30 people book overlapping times on one car at once: exactly one wins.
func TestConcurrentReservations(t *testing.T) {
	e := newEnv(t)
	const n = 30
	codes := make([]int, n)
	ready := make(chan struct{})
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-ready
			start := time.Date(2026, 12, 22, 9, i, 0, 0, domain.KST)
			codes[i], _ = e.do("POST", "/api/reservations", map[string]any{
				"vehicleId": "V01", "employeeId": "E02", "startAt": domain.FormatTime(start), "endAt": domain.FormatTime(start.Add(time.Hour)),
			})
		}()
	}
	close(ready)
	wg.Wait()
	got := map[int]int{}
	for _, c := range codes {
		got[c]++
	}
	if got[201] != 1 || got[409] != n-1 {
		t.Fatalf("status counts: %v", got)
	}
}

func TestInUseReservationKeepsVehicleAndStart(t *testing.T) {
	e := newEnv(t) // R04: V03, in_use 11:00–15:00
	_, r := e.do("GET", "/api/reservations/R04", nil)
	if r["status"] != "in_use" {
		t.Fatalf("R04: %v", r)
	}
	patch := func(body map[string]any) (int, map[string]any) {
		body["employeeId"] = r["employeeId"]
		return e.do("PATCH", "/api/reservations/R04", body)
	}
	if st, b := patch(map[string]any{"vehicleId": "V04"}); st != 400 || b["field"] != "status" {
		t.Fatalf("vehicle: %d %v", st, b)
	}
	if st, b := patch(map[string]any{"startAt": "2026-12-19T13:30:00+09:00"}); st != 400 || b["field"] != "status" {
		t.Fatalf("start: %d %v", st, b)
	}
	// Extending the return while sending the same vehicle and start is fine.
	if st, b := patch(map[string]any{"vehicleId": r["vehicleId"], "startAt": r["startAt"], "endAt": "2026-12-19T16:00:00+09:00"}); st != 200 || b["endAt"] != "2026-12-19T16:00:00+09:00" {
		t.Fatalf("extend: %d %v", st, b)
	}
}

func TestOpenTooLongAtReadTime(t *testing.T) {
	e := newEnv(t)
	// T11 (V03, started 11:00, reservation R04 until 15:00) is fine at 13:00…
	if _, tr := e.do("GET", "/api/trips/T11", nil); codesOf(tr) != "" {
		t.Fatalf("13:00: %v", tr["checks"])
	}
	// …and flagged after 15:30 without any write.
	e.now = time.Date(2026, 12, 19, 15, 30, 0, 0, domain.KST)
	if _, tr := e.do("GET", "/api/trips/T11", nil); codesOf(tr) != "OPEN_TOO_LONG" || tr["level"] != "check" {
		t.Fatalf("15:30: %v", tr["checks"])
	}
}

func TestTemplateAccount(t *testing.T) {
	for in, want := range map[string]string{"(판)여비교통비": "여비교통비", "(제) 복리후생비": "복리후생비", "여비교통비": "여비교통비", "(경)통신비": "통신비"} {
		if got := templateAccount(in); got != want {
			t.Errorf("%q → %q", in, got)
		}
	}
}
