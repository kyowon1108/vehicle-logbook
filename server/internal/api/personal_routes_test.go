package api

// 개인차량 구간 거리 (FR-131~134, POL-206, 09-api.md §16). Fixtures:
// V05 is E01's personal car (last arrival T07 at 25,256km on 12/18), V01
// a corporate car; the clock is 2026-12-19 13:00. Places are made up.

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/geo"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
	"github.com/xuri/excelize/v2"
)

// newEnvGeo is newEnv with a road distance provider.
func newEnvGeo(t *testing.T, g geo.Provider) *env {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.SeedIfEmpty(false); err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, now: time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)}
	s := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir(), Geo: g})
	s.now = func() time.Time { return e.now }
	t.Cleanup(s.WaitReadings)
	e.h, e.s = s.Handler(), s
	e.do("PUT", "/api/admin/settings", map[string]any{"startPhotoPolicy": "conditional"})
	return e
}

// routeBody is a route trip on V05 for E01, 12/19 09:00–11:00.
func routeBody(reqID string, route map[string]any) map[string]any {
	return map[string]any{
		"requestId": reqID, "employeeId": "E01", "vehicleId": "V05", "route": route,
		"startedAt": "2026-12-19T09:00:00+09:00", "endedAt": "2026-12-19T11:00:00+09:00",
		"tripType": "외근", "clientName": "가상전자", "tollCost": 2800,
	}
}

func (e *env) trips(query string) []map[string]any {
	e.t.Helper()
	rec := e.raw("GET", "/api/trips?"+query, nil)
	if rec.Code != 200 {
		e.t.Fatalf("trips %s: %d %s", query, rec.Code, rec.Body.String())
	}
	var out []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		e.t.Fatal(err)
	}
	return out
}

func routesOf(e *env, emp string) []any {
	e.t.Helper()
	code, body := e.do("GET", "/api/employees/"+emp+"/routes", nil)
	if code != 200 {
		e.t.Fatalf("routes %s: %d %v", emp, code, body)
	}
	return body["routes"].([]any)
}

// FR-131: list, save, save the same from·to again, delete; the 400s.
func TestRouteListCRUD(t *testing.T) {
	e := newEnv(t)
	if rs := routesOf(e, "E01"); len(rs) != 0 {
		t.Fatalf("empty list: %v", rs)
	}
	code, r := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": " 가상 본사 ", "to": "가상 사업장", "oneWayKm": 93})
	if code != 201 || r["id"] == nil || r["from"] != "가상 본사" || r["to"] != "가상 사업장" || num(r["oneWayKm"]) != 93 ||
		r["roadKm"] != nil || r["roadChecked"] != false || r["farFromRoad"] != false || r["lastUsedAt"] != nil {
		t.Fatalf("create: %d %v", code, r)
	}
	id := r["id"].(string)
	for _, k := range []string{"id", "from", "to", "oneWayKm", "roadKm", "roadChecked", "farFromRoad", "lastUsedAt"} {
		if _, ok := r[k]; !ok {
			t.Fatalf("route lacks %s: %v", k, r)
		}
	}
	if len(r) != 8 {
		t.Fatalf("route has extra fields: %v", r)
	}

	// Same from·to (spaces trimmed): the same route, oneWayKm replaced, 200.
	code, again := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": " 가상 사업장", "oneWayKm": 95})
	if code != 200 || again["id"] != id || num(again["oneWayKm"]) != 95 {
		t.Fatalf("save again: %d %v", code, again)
	}
	// The reverse direction is another route.
	code, back := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 사업장", "to": "가상 본사", "oneWayKm": 95})
	if code != 201 || back["id"] == id {
		t.Fatalf("reverse: %d %v", code, back)
	}
	rs := routesOf(e, "E01")
	if len(rs) != 2 || rs[0].(map[string]any)["id"] != back["id"] {
		t.Fatalf("list (latest saved first): %v", rs)
	}
	if rs := routesOf(e, "E03"); len(rs) != 0 {
		t.Fatalf("per person: E03 sees %v", rs)
	}

	for _, c := range []struct {
		body  map[string]any
		field string
		msg   string
	}{
		{map[string]any{"from": " ", "to": "가상 사업장", "oneWayKm": 10}, "from", "출발지를 입력해 주세요."},
		{map[string]any{"from": "가상 본사", "to": "", "oneWayKm": 10}, "to", "도착지를 입력해 주세요."},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장"}, "oneWayKm", "편도 거리를 입력해 주세요."},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 0}, "oneWayKm", "편도 거리는 1km 이상으로 입력해 주세요."},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": -3}, "oneWayKm", "편도 거리는 1km 이상으로 입력해 주세요."},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 1001}, "oneWayKm", "편도 거리는 1,000km 이하로 입력해 주세요."},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 12.5}, "oneWayKm", ""},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 10, "fromLat": 37.2}, "fromLng", ""},
	} {
		code, b := e.do("POST", "/api/employees/E01/routes", c.body)
		if code != 400 || b["code"] != "BAD_REQUEST" || b["field"] != c.field || (c.msg != "" && b["message"] != c.msg) {
			t.Fatalf("%v: %d %v", c.body, code, b)
		}
	}
	if code, b := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": "먼 곳", "oneWayKm": 1000}); code != 201 {
		t.Fatalf("1000km is allowed: %d %v", code, b)
	}
	if code, b := e.do("POST", "/api/employees/E99/routes", map[string]any{"from": "가", "to": "나", "oneWayKm": 1}); code != 404 || b["code"] != "NOT_FOUND" {
		t.Fatalf("unknown employee: %d %v", code, b)
	}
	if code, b := e.do("GET", "/api/employees/E99/routes", nil); code != 404 {
		t.Fatalf("unknown employee list: %d %v", code, b)
	}

	// Delete: 204; again or as someone else: 404. The id is not handed out again.
	if code, b := e.do("DELETE", "/api/employees/E03/routes/"+id, nil); code != 404 {
		t.Fatalf("delete as another person: %d %v", code, b)
	}
	rec := e.raw("DELETE", "/api/employees/E01/routes/"+id, nil)
	if rec.Code != 204 || rec.Body.Len() != 0 {
		t.Fatalf("delete: %d %s", rec.Code, rec.Body.String())
	}
	if code, _ := e.do("DELETE", "/api/employees/E01/routes/"+id, nil); code != 404 {
		t.Fatalf("delete twice: %d", code)
	}
	for _, x := range routesOf(e, "E01") {
		if x.(map[string]any)["id"] == id {
			t.Fatal("deleted route still listed")
		}
	}
	_, fresh := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93})
	if fresh["id"] == id {
		t.Fatalf("route id %s reused after delete", id)
	}
}

// FR-134, POL-206: with all four coordinates the road distance comes from
// the existing provider; farFromRoad above road×0.2+2. Without a provider
// or coordinates: roadKm null, roadChecked false.
func TestRouteRoadDistance(t *testing.T) {
	e := newEnvGeo(t, fakeGeo{km: 50})
	coords := func(b map[string]any) map[string]any {
		b["fromLat"], b["fromLng"], b["toLat"], b["toLng"] = 37.24, 127.17, 37.0, 127.1
		return b
	}
	code, r := e.do("POST", "/api/employees/E01/routes", coords(map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 62}))
	if code != 201 || num(r["roadKm"]) != 50 || r["roadChecked"] != true || r["farFromRoad"] != false {
		t.Fatalf("62 vs road 50: %d %v", code, r)
	}
	// 63 > 50×0.2+2 = 12 away. Saved again without coordinates: the road
	// distance stays.
	code, r = e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 63})
	if code != 200 || num(r["roadKm"]) != 50 || r["roadChecked"] != true || r["farFromRoad"] != true {
		t.Fatalf("63 vs road 50: %d %v", code, r)
	}
	code, r = e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 37})
	if r["farFromRoad"] != true {
		t.Fatalf("37 vs road 50: %d %v", code, r)
	}
	// Without coordinates nothing is looked up.
	_, plain := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": "다른 곳", "oneWayKm": 30})
	if plain["roadKm"] != nil || plain["roadChecked"] != false {
		t.Fatalf("no coordinates: %v", plain)
	}
	// No provider (lookup off): null even with coordinates.
	off := newEnv(t)
	_, r = off.do("POST", "/api/employees/E01/routes", coords(map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 62}))
	if r["roadKm"] != nil || r["roadChecked"] != false || r["farFromRoad"] != false {
		t.Fatalf("lookup off: %v", r)
	}
}

// FR-132: one call, one trip. No odometer values, sources "route",
// distance = one way × (2 for a round trip), organized, no checks; the
// saved route's lastUsedAt moves.
func TestRouteTripCreate(t *testing.T) {
	e := newEnv(t)
	_, rt := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93})
	rid := rt["id"].(string)

	code, tr := e.do("POST", "/api/trips", routeBody("route-1", map[string]any{
		"routeId": rid, "from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93, "roundTrip": true}))
	if code != 200 {
		t.Fatalf("create: %d %v", code, tr)
	}
	route, _ := tr["route"].(map[string]any)
	if tr["startOdo"] != nil || tr["endOdo"] != nil || tr["startOdoSource"] != "route" || tr["endOdoSource"] != "route" ||
		num(tr["distanceKm"]) != 186 || tr["origin"] != "가상 본사" || tr["destination"] != "가상 사업장" ||
		route == nil || route["routeId"] != rid || num(route["oneWayKm"]) != 93 || route["roundTrip"] != true ||
		tr["organizeStatus"] != "done" || tr["status"] != "completed" || len(tr["checks"].([]any)) != 0 || tr["level"] != "ok" ||
		tr["kind"] != "personal" || num(tr["tollCost"]) != 2800 || tr["clientName"] != "가상전자" {
		t.Fatalf("round trip: %v", tr)
	}
	if got := routesOf(e, "E01")[0].(map[string]any); got["lastUsedAt"] != domain.FormatTime(e.now) {
		t.Fatalf("lastUsedAt: %v", got)
	}

	// One way, without a routeId: allowed, routeId null.
	b := routeBody("route-2", map[string]any{"from": "가상 사업장", "to": "가상 본사", "oneWayKm": 93})
	b["startedAt"], b["endedAt"] = "2026-12-19T11:30:00+09:00", "2026-12-19T12:40:00+09:00"
	code, one := e.do("POST", "/api/trips", b)
	if code != 200 || num(one["distanceKm"]) != 93 || one["route"].(map[string]any)["routeId"] != nil ||
		one["route"].(map[string]any)["roundTrip"] != false {
		t.Fatalf("one way: %d %v", code, one)
	}
	// The stored trip reads the same.
	if got := e.get("/api/trips/" + tr["id"].(string)); num(got["distanceKm"]) != 186 || got["route"] == nil {
		t.Fatalf("stored: %v", got)
	}
}

// Refusals: corporate car, odometer values or photos or reasons with a
// route, another person's car, bad route fields, missing times.
func TestRouteTripRejects(t *testing.T) {
	e := newEnv(t)
	route := map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93}
	expect := func(name string, b map[string]any, status int, code, field string) {
		t.Helper()
		got, body := e.do("POST", "/api/trips", b)
		if got != status || body["code"] != code || body["field"] != field {
			t.Fatalf("%s: %d %v", name, got, body)
		}
	}
	corp := routeBody("", route)
	corp["vehicleId"] = "V01"
	expect("corporate", corp, 400, "ROUTE_PERSONAL_ONLY", "vehicleId")

	for field, v := range map[string]any{"startOdo": 25256, "endOdo": 25300, "startPhotoId": "P1", "endPhotoId": "P2",
		"manualReason": "계기판 안 봄", "endPhotoMissingReason": "사진 없음"} {
		b := routeBody("", route)
		b[field] = v
		expect(field, b, 400, "ROUTE_NO_ODO", field)
	}
	other := routeBody("", route)
	other["employeeId"] = "E03"
	expect("other's car", other, 403, "PERSONAL_NOT_OWNER", "vehicleId")

	for _, c := range []struct {
		route map[string]any
		field string
	}{
		{map[string]any{"from": "", "to": "가상 사업장", "oneWayKm": 93}, "route.from"},
		{map[string]any{"from": "가상 본사", "to": " ", "oneWayKm": 93}, "route.to"},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 0}, "route.oneWayKm"},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 1001}, "route.oneWayKm"},
		{map[string]any{"from": "가상 본사", "to": "가상 사업장"}, "route.oneWayKm"},
		{map[string]any{"routeId": "RT77", "from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93}, "route.routeId"},
	} {
		expect(c.field, routeBody("", c.route), 400, "BAD_REQUEST", c.field)
	}
	noEnd := routeBody("", route)
	delete(noEnd, "endedAt")
	expect("no endedAt", noEnd, 400, "BAD_REQUEST", "endedAt")
	reversed := routeBody("", route)
	reversed["endedAt"] = "2026-12-19T08:00:00+09:00"
	expect("reversed", reversed, 400, "TIME_REVERSED", "endedAt")
	future := routeBody("", route)
	future["startedAt"], future["endedAt"] = "2026-12-19T14:00:00+09:00", "2026-12-19T15:00:00+09:00"
	expect("future", future, 400, "TIME_IN_FUTURE", "startedAt")

	if n := len(e.trips("vehicleId=V05&from=2026-12-19&to=2026-12-19")); n != 0 {
		t.Fatalf("refused requests saved %d trips", n)
	}
}

// NFR-405: the same requestId gives the same trip; two calls for two days
// (or twice the same day) with their own ids give two trips, neither
// flagged.
func TestRouteTripRequestID(t *testing.T) {
	e := newEnv(t)
	route := map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93, "roundTrip": true}
	rec := e.raw("POST", "/api/trips", routeBody("day-1", route))
	var a map[string]any
	json.Unmarshal(rec.Body.Bytes(), &a)
	rec2 := e.raw("POST", "/api/trips", routeBody("day-1", route))
	var b map[string]any
	json.Unmarshal(rec2.Body.Bytes(), &b)
	if rec.Code != 200 || a["id"] == nil || b["id"] != a["id"] || rec2.Header().Get("Idempotent-Replay") != "true" {
		t.Fatalf("replay: %d %v / %v %v", rec.Code, a, b, rec2.Header())
	}
	// The same day again with another id: accepted, no flag on either.
	code, c := e.do("POST", "/api/trips", routeBody("day-1-again", route))
	if code != 200 || c["id"] == a["id"] || len(c["checks"].([]any)) != 0 {
		t.Fatalf("same day twice: %d %v", code, c)
	}
	list := e.trips("vehicleId=V05&from=2026-12-19&to=2026-12-19")
	if len(list) != 2 {
		t.Fatalf("trips: %d", len(list))
	}
	for _, tr := range list {
		if len(tr["checks"].([]any)) != 0 {
			t.Fatalf("flagged: %v", tr)
		}
	}
}

// POL-206: the next odometer trip on the car continues from the last
// odometer arrival; lastOdo does not move; the start check does not pick
// the route trip; a route trip overlapping the person's own trip is
// flagged, and ROUTE_FAR comes from the saved route's road distance.
func TestRouteTripJudgement(t *testing.T) {
	e := newEnvGeo(t, fakeGeo{km: 50})
	lastOdo := func() int { return num(e.get("/api/vehicles/V05")["lastOdo"]) }
	if lastOdo() != 25256 {
		t.Fatalf("fixture lastOdo %d", lastOdo())
	}
	code, tr := e.do("POST", "/api/trips", routeBody("j-1", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93, "roundTrip": true}))
	if code != 200 || len(tr["checks"].([]any)) != 0 {
		t.Fatalf("route trip: %d %v", code, tr)
	}
	if lastOdo() != 25256 {
		t.Fatalf("lastOdo moved to %d", lastOdo())
	}
	c := e.get("/api/vehicles/V05/start-check?employeeId=E01")
	if c["prevTrip"] != nil || num(c["carriedOdo"]) != 25256 || c["carriedFromTripId"] != "T07" {
		t.Fatalf("start check after a route trip: %v", c)
	}

	// The next odometer trip on V05 from 25,256: nothing to say.
	code, next := e.do("POST", "/api/trips", map[string]any{"requestId": "j-2", "vehicleId": "V05", "employeeId": "E01",
		"startOdo": 25256, "endOdo": 25280, "manualReason": "테스트", "destination": "가상 매장",
		"startedAt": "2026-12-19T11:30:00+09:00", "endedAt": "2026-12-19T12:30:00+09:00"})
	if code != 200 || has(next, "ODO_GAP") || has(next, "ODO_BACKWARD") || has(next, "TIME_OVERLAP") {
		t.Fatalf("next odometer trip: %d %v", code, next)
	}
	if lastOdo() != 25280 {
		t.Fatalf("lastOdo after the odometer trip %d", lastOdo())
	}
	// The route trip was not touched by it.
	if got := e.get("/api/trips/" + tr["id"].(string)); len(got["checks"].([]any)) != 0 || got["startOdo"] != nil {
		t.Fatalf("route trip after the next trip: %v", got)
	}

	// Overlap with the person's own odometer trip (T01 on V01, 12/18
	// 08:30–10:30): flagged on the route trip.
	ov := routeBody("j-3", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 20})
	ov["startedAt"], ov["endedAt"] = "2026-12-18T09:00:00+09:00", "2026-12-18T10:00:00+09:00"
	code, o := e.do("POST", "/api/trips", ov)
	if code != 200 || !has(o, "TIME_OVERLAP") || !strings.Contains(reasonOf(o, "TIME_OVERLAP"), "같은 날 08:30 K5 운행과 시간이 겹칩니다") || strings.Contains(reasonOf(o, "TIME_OVERLAP"), "T01") {
		t.Fatalf("overlap: %d %v", code, o)
	}
	if got := e.get("/api/trips/T01"); has(got, "TIME_OVERLAP") {
		t.Fatalf("T01 flagged: %v", got)
	}

	// ROUTE_FAR: the saved route has a road distance of 50km.
	_, saved := e.do("POST", "/api/employees/E01/routes", map[string]any{"from": "가상 본사", "to": "먼 사업장", "oneWayKm": 63,
		"fromLat": 37.24, "fromLng": 127.17, "toLat": 37.0, "toLng": 127.1})
	far := routeBody("j-4", map[string]any{"routeId": saved["id"], "from": "가상 본사", "to": "먼 사업장", "oneWayKm": 63})
	far["startedAt"], far["endedAt"] = "2026-12-17T17:00:00+09:00", "2026-12-17T18:00:00+09:00"
	code, f := e.do("POST", "/api/trips", far)
	if code != 200 || !has(f, "ROUTE_FAR") || reasonOf(f, "ROUTE_FAR") != "넣은 편도 63km가 도로 거리 50km와 13km 차이 납니다." ||
		num(f["routeKm"]) != 50 || f["level"] != "check" {
		t.Fatalf("ROUTE_FAR: %d %v", code, f)
	}
	near := routeBody("j-5", map[string]any{"from": "가상 본사", "to": "먼 사업장", "oneWayKm": 62})
	near["startedAt"], near["endedAt"] = "2026-12-16T17:00:00+09:00", "2026-12-16T18:00:00+09:00"
	if code, n := e.do("POST", "/api/trips", near); code != 200 || has(n, "ROUTE_FAR") || num(n["routeKm"]) != 50 {
		t.Fatalf("62km, found by from·to: %d %v", code, n)
	}
}

// A route trip refuses odometer values afterwards too: admin edit, admin
// close, organize. Other edits still work.
func TestRouteTripNoOdoLater(t *testing.T) {
	e := newEnv(t)
	_, tr := e.do("POST", "/api/trips", routeBody("n-1", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93}))
	id := tr["id"].(string)
	if code, b := e.do("PATCH", "/api/admin/trips/"+id, map[string]any{"startOdo": 25256, "endOdo": 25300, "employeeId": "E06"}); code != 400 || b["code"] != "ROUTE_NO_ODO" {
		t.Fatalf("admin edit: %d %v", code, b)
	}
	if code, b := e.do("POST", "/api/admin/trips/"+id+"/close", map[string]any{"endOdo": 25300, "reason": "x", "employeeId": "E06"}); code != 400 || b["code"] != "ROUTE_NO_ODO" {
		t.Fatalf("admin close: %d %v", code, b)
	}
	_, org := e.do("POST", "/api/trips/organize", map[string]any{"employeeId": "E01", "items": []map[string]any{
		{"tripId": id, "endOdo": 25300},
		{"tripId": id, "destination": "가상 협력사"},
	}})
	res := org["results"].([]any)
	if r0 := res[0].(map[string]any); r0["ok"] != false || r0["error"].(map[string]any)["code"] != "ROUTE_NO_ODO" {
		t.Fatalf("organize odometer: %v", r0)
	}
	if r1 := res[1].(map[string]any); r1["ok"] != true || r1["trip"].(map[string]any)["destination"] != "가상 협력사" ||
		num(r1["trip"].(map[string]any)["distanceKm"]) != 93 {
		t.Fatalf("organize destination: %v", r1)
	}
}

// POL-207, contract §4: the route trip goes on the personal 정산서 (its
// distance on its row) and the review list (sources "구간 거리", 편도·왕복),
// not on the 운행기록부.
func TestRouteTripExport(t *testing.T) {
	e := newEnv(t)
	route := map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93, "roundTrip": true}
	_, round := e.do("POST", "/api/trips", routeBody("x-1", route))
	b := routeBody("x-2", map[string]any{"from": "가상 본사", "to": "가상 창고", "oneWayKm": 41})
	b["startedAt"], b["endedAt"] = "2026-12-19T11:30:00+09:00", "2026-12-19T12:30:00+09:00"
	_, oneWay := e.do("POST", "/api/trips", b)

	// 정산서 (one employee → the template sheet).
	f, _ := exportFile(t, e, "form=personal&employeeId=E01&from=2026-12-19&to=2026-12-19")
	sheet := f.GetSheetList()[0]
	rows, err := f.GetRows(sheet)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]string{}
	for _, r := range rows[9:] { // data from row 10
		if len(r) > 8 && r[7] != "" {
			got[r[7]] = strings.TrimSpace(r[8]) // H 도착지 → I 소요거리 (the template pads numbers)
		}
	}
	if got["가상 사업장"] != "186" || got["가상 창고"] != "41" {
		t.Fatalf("정산서 rows (destination → km): %v", got)
	}
	if p := getPreview(t, e, "form=personal&employeeId=E01&from=2026-12-19&to=2026-12-19"); p.Count != 2 || p.TotalKm != 227 || p.Excluded != 0 {
		t.Fatalf("정산서 preview: %+v", p)
	}

	// 검토용 목록.
	rf, _ := exportFile(t, e, "form=review&vehicleIds=V05&from=2026-12-19&to=2026-12-19")
	header, list := listRows(t, rf)
	idCol, kmCol := colIndex(t, header, "운행 ID"), colIndex(t, header, "주행거리")
	ss, es, rt := colIndex(t, header, "출발 출처"), colIndex(t, header, "도착 출처"), colIndex(t, header, "편도·왕복")
	so, eo := colIndex(t, header, "출발 누적 주행거리"), colIndex(t, header, "도착 누적 주행거리")
	seen := map[string]string{}
	for _, r := range list {
		switch r[idCol] {
		case round["id"], oneWay["id"]:
			if r[ss] != "구간 거리" || r[es] != "구간 거리" || r[so] != "" || r[eo] != "" {
				t.Fatalf("review row sources: %v", r)
			}
			seen[r[idCol]] = r[kmCol] + "/" + r[rt]
		}
	}
	if seen[round["id"].(string)] != "186/왕복" || seen[oneWay["id"].(string)] != "41/편도" {
		t.Fatalf("review rows (km/편도·왕복): %v", seen)
	}
	if rt != 40 { // AO
		t.Fatalf("편도·왕복 is column %d, want AO", rt)
	}
	// The preview shows the same column.
	pv := getPreview(t, e, "form=review&vehicleIds=V05&from=2026-12-19&to=2026-12-19")
	found := false
	for i, c := range pv.Head.Columns {
		if c != "편도·왕복" {
			continue
		}
		for _, r := range pv.Head.Rows {
			found = found || (i < len(r) && (r[i] == "왕복" || r[i] == "편도"))
		}
	}
	if !found {
		t.Fatalf("preview lacks 편도·왕복 values: %+v", pv.Head)
	}
	// An odometer personal trip leaves the column blank.
	all, _ := exportFile(t, e, "form=review&vehicleIds=V05&from=2026-12-18&to=2026-12-18")
	for _, v := range column(t, all, "편도·왕복") {
		if v != "" {
			t.Fatalf("odometer trip 편도·왕복 %q", v)
		}
	}

	// 운행기록부: never (corporate by default; a personal one is excluded).
	lb, _ := exportFile(t, e, "form=logbook&from=2026-12-19&to=2026-12-19")
	if bytes.Contains(sheetText(t, lb), []byte("가상 사업장")) {
		t.Fatal("route trip on the 운행기록부")
	}
	if p := getPreview(t, e, "form=logbook&kind=personal&vehicleIds=V05&from=2026-12-19&to=2026-12-19"); p.Count != 0 || p.Excluded != 2 {
		t.Fatalf("personal logbook preview: %+v", p)
	}
}

func sheetText(t *testing.T, f *excelize.File) []byte {
	t.Helper()
	var b bytes.Buffer
	for _, sh := range f.GetSheetList() {
		rows, err := f.GetRows(sh)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rows {
			b.WriteString(strings.Join(r, "\t") + "\n")
		}
	}
	return b.Bytes()
}

// Screens and numbers that read trips keep working with route trips (no
// odometer values): lists, vehicle, fleet, stats, organize, dashboards.
func TestRouteTripViews(t *testing.T) {
	e := newEnv(t)
	_, tr := e.do("POST", "/api/trips", routeBody("v-1", map[string]any{"from": "가상 본사", "to": "가상 사업장", "oneWayKm": 93, "roundTrip": true}))
	for _, p := range []string{"/api/vehicles", "/api/vehicles/V05", "/api/vehicles/V05/start-check?employeeId=E01",
		"/api/trips?employeeId=E01", "/api/trips/" + tr["id"].(string), "/api/trips/organize?employeeId=E01",
		"/api/stats?from=2026-12-01&to=2026-12-19", "/api/stats?kind=personal&from=2026-12-01&to=2026-12-19",
		"/api/maintenance/alerts"} {
		if rec := e.raw("GET", p, nil); rec.Code != 200 {
			t.Fatalf("%s: %d %s", p, rec.Code, rec.Body.String())
		}
	}
	// The route trip is not on the organize list.
	org := e.get("/api/trips/organize?employeeId=E01")
	for _, p := range org["pending"].([]any) {
		if p.(map[string]any)["id"] == tr["id"] {
			t.Fatal("route trip on the organize list")
		}
	}
	// Stats count it with its distance.
	before := statsKm(t, e, "V05", "from=2026-12-01&to=2026-12-18")
	after := statsKm(t, e, "V05", "from=2026-12-01&to=2026-12-19")
	if after-before != 186 {
		t.Fatalf("stats V05 km %d → %d", before, after)
	}
}

func statsKm(t *testing.T, e *env, vehicleID, query string) int {
	t.Helper()
	st := e.get("/api/stats?" + query)
	for _, v := range st["vehicles"].([]any) {
		if m := v.(map[string]any); m["vehicleId"] == vehicleID {
			return num(m["distanceKm"])
		}
	}
	return 0
}

// The demo data: one route and three trips on it (fictional), organized,
// unflagged, in time order of their use; added once.
func TestSeedRouteScenario(t *testing.T) {
	e := newEnv(t)
	if ok, err := e.s.SeedScenarios(e.now); err != nil || !ok {
		t.Fatalf("seed %v %v", ok, err)
	}
	rs := routesOf(e, "E01")
	if len(rs) != 1 {
		t.Fatalf("routes %v", rs)
	}
	r := rs[0].(map[string]any)
	if r["from"] != "용인 본사" || r["to"] != "평택 협력사" || num(r["oneWayKm"]) != 56 || r["roadKm"] != nil || r["lastUsedAt"] == nil {
		t.Fatalf("route %v", r)
	}
	var kms []string
	for _, tr := range e.trips("vehicleId=V05&from=2026-12-14&to=2026-12-15") {
		if tr["startOdoSource"] != "route" {
			continue
		}
		if tr["organizeStatus"] != "done" || len(tr["checks"].([]any)) != 0 || tr["startOdo"] != nil {
			t.Fatalf("seed trip %v", tr)
		}
		kms = append(kms, fmt.Sprint(num(tr["distanceKm"])))
	}
	if strings.Join(kms, ",") != "56,56,112" { // newest first
		t.Fatalf("seed trip km %v", kms)
	}
	if lastOdo := num(e.get("/api/vehicles/V05")["lastOdo"]); lastOdo != 25256 {
		t.Fatalf("seed moved lastOdo to %d", lastOdo)
	}
	if again, _ := e.s.SeedScenarios(e.now); again {
		t.Fatal("seeded twice")
	}
	if n := len(routesOf(e, "E01")); n != 1 {
		t.Fatalf("routes after second seed %d", n)
	}
}
