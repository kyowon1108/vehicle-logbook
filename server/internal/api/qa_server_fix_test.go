package api

import (
	"strings"
	"testing"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

// optionOf finds a car in GET /api/reservations/options.
func optionOf(t *testing.T, out map[string]any, vehicleID string) map[string]any {
	t.Helper()
	for _, raw := range out["options"].([]any) {
		o := raw.(map[string]any)
		if o["vehicle"].(map[string]any)["id"] == vehicleID {
			return o
		}
	}
	t.Fatalf("no option for %s in %v", vehicleID, out)
	return nil
}

func vehicleJSON(t *testing.T, e *env, id string) map[string]any {
	t.Helper()
	return e.get("/api/vehicles/" + id)
}

// QA: a 정기검사 record moves the car's expiry, and alerts, the vehicle's
// inspectionDueAt/legalAlert and 새 예약 all see the same date.
func TestInspectionRecordMovesExpiryEverywhere(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	const opts = "/api/reservations/options?from=2026-12-22T09:00:00%2B09:00&to=2026-12-22T10:00:00%2B09:00"

	if o := optionOf(t, e.get(opts), "V01"); o["available"] != false || o["reason"] != optionInspectionExpired {
		t.Fatalf("K5 before the record: %v", o)
	}
	if v := vehicleJSON(t, e, "V01"); v["inspectionDueAt"] != "2026-11-12" || v["legalAlert"] == nil {
		t.Fatalf("K5 before: %v %v", v["inspectionDueAt"], v["legalAlert"])
	}

	// Default next expiry: 검사일 + 2년.
	code, rec := e.do("POST", "/api/vehicles/V01/maintenance", map[string]any{"date": "2026-12-21", "item": "정기검사", "cost": 38000})
	if code != 201 || rec["nextDueAt"] != "2028-12-21" {
		t.Fatalf("record: %d %v", code, rec)
	}
	v := vehicleJSON(t, e, "V01")
	if v["inspectionDueAt"] != "2028-12-21" {
		t.Fatalf("vehicle inspectionDueAt = %v", v["inspectionDueAt"])
	}
	if la, ok := v["legalAlert"].(map[string]any); ok && la["kind"] == "inspection" {
		t.Fatalf("legalAlert still inspection: %v", la)
	}
	rr := e.raw("GET", "/api/maintenance/alerts?vehicleId=V01", nil)
	if strings.Contains(rr.Body.String(), `"kind":"inspection"`) {
		t.Fatalf("inspection alert left: %s", rr.Body.String())
	}
	if o := optionOf(t, e.get(opts), "V01"); o["reason"] == optionInspectionExpired {
		t.Fatalf("K5 still blocked as 검사 만료: %v", o)
	}

	// Deleting the record puts the old date back.
	if code, _ := e.do("DELETE", "/api/maintenance/"+rec["id"].(string), nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if v := vehicleJSON(t, e, "V01"); v["inspectionDueAt"] != "2026-11-12" {
		t.Fatalf("after delete: %v", v["inspectionDueAt"])
	}
	if o := optionOf(t, e.get(opts), "V01"); o["reason"] != optionInspectionExpired {
		t.Fatalf("after delete the car is 검사 만료 again: %v", o)
	}

	// A chosen next expiry wins over the default.
	code, rec = e.do("POST", "/api/vehicles/V01/maintenance", map[string]any{"date": "2026-12-21", "item": "정기검사", "nextDueAt": "2027-12-31"})
	if code != 201 || rec["nextDueAt"] != "2027-12-31" {
		t.Fatalf("record with nextDueAt: %d %v", code, rec)
	}
	if v := vehicleJSON(t, e, "V01"); v["inspectionDueAt"] != "2027-12-31" {
		t.Fatalf("vehicle inspectionDueAt = %v, want the chosen date", v["inspectionDueAt"])
	}
	// 보험 갱신 moves insuranceDueAt (default + 1년).
	code, rec = e.do("POST", "/api/vehicles/V04/maintenance", map[string]any{"date": "2026-12-21", "item": "보험 갱신"})
	if code != 201 || rec["nextDueAt"] != "2027-12-21" {
		t.Fatalf("insurance record: %d %v", code, rec)
	}
	if v := vehicleJSON(t, e, "V04"); v["insuranceDueAt"] != "2027-12-21" {
		t.Fatalf("insuranceDueAt = %v", v["insuranceDueAt"])
	}
	// nextDueAt only for 정기검사·보험, and after the record day.
	if code, out := e.do("POST", "/api/vehicles/V01/maintenance", map[string]any{"item": "엔진오일·필터", "nextDueAt": "2027-01-01"}); code != 400 || out["field"] != "nextDueAt" {
		t.Fatalf("engine oil with nextDueAt: %d %v", code, out)
	}
	if code, out := e.do("POST", "/api/vehicles/V01/maintenance", map[string]any{"date": "2026-12-21", "item": "정기검사", "nextDueAt": "2026-12-01"}); code != 400 || out["field"] != "nextDueAt" {
		t.Fatalf("nextDueAt before the record day: %d %v", code, out)
	}
}

// QA: a car whose trip is past its planned return (반납 지연) is not free
// later on: new-booking options, the conflict check and availability treat
// the open trip as holding the car, and no "nearest free time" is offered.
func TestLateOpenTripHoldsCar(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	// V10 스타리아: T1003 planned back 12.20 18:00, still open.
	out := e.get("/api/reservations/options?from=2026-12-23T09:00:00%2B09:00&to=2026-12-23T10:00:00%2B09:00")
	o := optionOf(t, out, "V10")
	if o["available"] != false || o["reason"] != optionInUse {
		t.Fatalf("late V10 on 12.23: %v", o)
	}
	if r := o["reservation"].(map[string]any); r["id"] != "trip:T1003" {
		t.Fatalf("late V10 reservation: %v", r)
	}
	// V09 카니발: T903 is on schedule (back 12.22 18:00) → free on 12.23, busy on 12.22.
	if o := optionOf(t, out, "V09"); o["available"] != true {
		t.Fatalf("on-schedule V09 on 12.23: %v", o)
	}
	if o := optionOf(t, e.get("/api/reservations/options?from=2026-12-22T09:00:00%2B09:00&to=2026-12-22T10:00:00%2B09:00"), "V09"); o["reason"] != optionInUse {
		t.Fatalf("V09 on 12.22: %v", o)
	}

	code, body := e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V10", "employeeId": "E07", "startAt": "2026-12-23T09:00:00+09:00", "endAt": "2026-12-23T10:00:00+09:00",
	})
	if code != 409 || body["code"] != "RESERVATION_CONFLICT" {
		t.Fatalf("booking late V10: %d %v", code, body)
	}
	if c := body["conflict"].(map[string]any); c["suggestedStartAt"] != nil {
		t.Fatalf("late car must get no suggestion: %v", c)
	}
	// V03: late T304 and an active booking R303 on 12.23 09:00–12:00. The
	// booking is the conflict, but there is no free time to suggest.
	code, body = e.do("POST", "/api/reservations", map[string]any{
		"vehicleId": "V03", "employeeId": "E07", "startAt": "2026-12-23T10:00:00+09:00", "endAt": "2026-12-23T11:00:00+09:00",
	})
	if code != 409 {
		t.Fatalf("booking V03: %d %v", code, body)
	}
	if c := body["conflict"].(map[string]any); c["suggestedStartAt"] != nil {
		t.Fatalf("V03 with a late trip must get no suggestion: %v", c)
	}
	av := e.get("/api/vehicles/V10/availability?from=2026-12-23T09:00:00%2B09:00&to=2026-12-23T10:00:00%2B09:00")
	if av["available"] != false {
		t.Fatalf("availability V10: %v", av)
	}
	found := false
	for _, raw := range av["reservations"].([]any) {
		if raw.(map[string]any)["id"] == "trip:T1003" {
			found = true
		}
	}
	if !found {
		t.Fatalf("availability V10 should list the late trip: %v", av["reservations"])
	}
	// Once returned, the car is free again.
	if code, out := e.do("POST", "/api/admin/trips/T1003/close", map[string]any{"employeeId": "E06", "endOdo": 12560, "reason": "반납 확인", "endedAt": "2026-12-21T10:00:00+09:00"}); code != 200 {
		t.Fatalf("close T1003: %d %v", code, out)
	}
	if o := optionOf(t, e.get("/api/reservations/options?from=2026-12-23T09:00:00%2B09:00&to=2026-12-23T10:00:00%2B09:00"), "V10"); o["available"] != true {
		t.Fatalf("returned V10: %v", o)
	}
}

// QA: record request labels say the task, name the trip's car, and a
// re-taken arrival photo saved from 정리 closes the request.
func TestRecordRequestTaskLabelAndPhotoResolves(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	_, mine := e.do("GET", "/api/record-requests?employeeId=E03", nil)
	reqs := mine["requests"].([]any)
	if len(reqs) != 1 {
		t.Fatalf("E03 open requests: %v", reqs)
	}
	it := reqs[0].(map[string]any)["items"].([]any)[0].(map[string]any)
	if it["tripId"] != "T807" || it["label"] != "12.15 쏘나타 계기판 숫자를 확인해 주세요" {
		t.Fatalf("item %v", it)
	}
	ph := e.upload("V08", "end", 90)
	code, res := e.do("POST", "/api/trips/organize", map[string]any{"employeeId": "E03", "items": []any{
		map[string]any{"tripId": "T807", "endPhotoId": ph["photoId"], "endOdo": 30881},
	}})
	if code != 200 || num(res["saved"]) != 1 {
		t.Fatalf("organize with photo: %d %v", code, res)
	}
	trip := res["results"].([]any)[0].(map[string]any)["trip"].(map[string]any)
	if trip["endPhotoUrl"] != "/api/photos/"+ph["photoId"].(string) {
		t.Fatalf("photo not attached: %v", trip["endPhotoUrl"])
	}
	edits := trip["edits"].([]any)
	last := edits[len(edits)-1].(map[string]any)
	if !strings.Contains(strings.Join(toStrings(last["fields"]), ","), "endPhoto") {
		t.Fatalf("edit fields %v", last)
	}
	_, mine = e.do("GET", "/api/record-requests?employeeId=E03", nil)
	if n := len(mine["requests"].([]any)); n != 0 {
		t.Fatalf("request should close after the photo: %v", mine)
	}

	// A new 반납 요청 on a running trip says "반납해 주세요".
	code, out := e.do("POST", "/api/admin/record-requests", map[string]any{"tripIds": []string{"T1003"}})
	if code != 200 {
		t.Fatalf("create: %d %v", code, out)
	}
	ri := out["requests"].([]any)[0].(map[string]any)["items"].([]any)[0].(map[string]any)
	if ri["kind"] != "arrival_missing" || !strings.HasSuffix(ri["label"].(string), "반납해 주세요") {
		t.Fatalf("return request item %v", ri)
	}
}

func toStrings(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}

// A start sent with origin "" takes the 출발지 the car starts from most
// (company cars come back to the office), not where the last trip ended.
func TestStartOriginFallsBackToUsualOrigin(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	_, veh := e.do("GET", "/api/vehicles/V02", nil)
	want, _ := veh["usualOrigin"].(string)
	if want == "" || want == veh["lastDestination"] {
		t.Fatalf("usualOrigin = %q (lastDestination %v)", want, veh["lastDestination"])
	}
	ph := e.upload("V02", "start", 70)
	code, trip := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V02", "employeeId": "E07", "startOdo": 40110, "startPhotoId": ph["photoId"], "origin": "",
	})
	if code != 200 {
		t.Fatalf("start: %d %v", code, trip)
	}
	if trip["origin"] != want {
		t.Fatalf("origin = %v, want the usual 출발지 %q", trip["origin"], want)
	}
}

func TestUsualOriginMostUsedThenCompany(t *testing.T) {
	w := &world{vehicles: map[string]domain.Vehicle{
		"V1": {ID: "V1", Kind: "corporate"}, "V2": {ID: "V2", Kind: "corporate"}, "V3": {ID: "V3", Kind: "corporate"},
	}}
	add := func(id, veh, origin, at string) {
		w.trips = append(w.trips, domain.Trip{ID: id, VehicleID: veh, Origin: origin, StartedAt: at, Status: domain.TripCompleted})
	}
	add("T1", "V1", "본사", "2026-12-01T09:00:00+09:00")
	add("T2", "V1", "판교 연구소", "2026-12-02T09:00:00+09:00")
	add("T3", "V1", "본사", "2026-12-03T09:00:00+09:00")
	add("T4", "V1", "판교 연구소", "2026-12-04T09:00:00+09:00")
	add("T5", "V1", "본사", "2026-12-05T09:00:00+09:00")
	add("T6", "V2", "수원 센터", "2026-12-06T09:00:00+09:00")
	if got := w.usualOrigin("V1"); got != "본사" {
		t.Fatalf("V1 usual = %q, want 본사", got)
	}
	if got := w.usualOrigin("V2"); got != "수원 센터" {
		t.Fatalf("V2 usual = %q, want its own 수원 센터", got)
	}
	if got := w.usualOrigin("V3"); got != "본사" {
		t.Fatalf("V3 (no trips) = %q, want the company's 본사", got)
	}
}
