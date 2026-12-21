package api

// 사용자 시험에서 나온 핵심 흐름 결함: 빈 구간 요청 대상, 조용히 닫히는 요청,
// 도착 일시, 0분 운행.

import (
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
)

// firstGap finds an unacknowledged 기록 없는 구간 in the worksite month.
func firstGap(t *testing.T, e *env) map[string]any {
	t.Helper()
	_, list := e.do("GET", "/api/admin/ledger?month=2026-12", nil)
	for _, raw := range list["vehicles"].([]any) {
		v := raw.(map[string]any)
		if num(v["gaps"]) == 0 {
			continue
		}
		_, led := e.do("GET", "/api/admin/ledger/"+v["vehicleId"].(string)+"?month=2026-12", nil)
		for _, r := range led["rows"].([]any) {
			row := r.(map[string]any)
			if row["type"] == "gap" && row["ack"] == nil {
				return row
			}
		}
	}
	t.Fatal("no 기록 없는 구간 in the worksite data")
	return nil
}

func TestGapRequestChoosesTargetAndClosesWhenRecorded(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	gap := firstGap(t, e)
	before := gap["beforeTripId"].(string)
	cands := gap["candidates"].([]any)
	if len(cands) < 2 || gap["defaultEmployeeId"] == "" || gap["from"] == "" || gap["to"] == "" {
		t.Fatalf("gap row needs candidates, a default and its time span: %v", gap)
	}
	roles := map[string]string{}
	for _, c := range cands {
		m := c.(map[string]any)
		roles[m["role"].(string)] = m["employeeId"].(string)
	}
	if roles["next"] == "" || roles["prev"] == "" {
		t.Fatalf("candidates must name the drivers before and after: %v", cands)
	}
	if res := roles["reservation"]; res != "" && gap["defaultEmployeeId"] != res {
		t.Fatalf("default must be who booked the car in the gap: %v", gap)
	}

	// The same gap from the trip side (확인할 것 · 운행 상세).
	code, byTrip := e.do("GET", "/api/admin/trips/"+before+"/gap", nil)
	if code != 200 || byTrip["afterTripId"] != gap["afterTripId"] || num(byTrip["km"]) != num(gap["km"]) {
		t.Fatalf("trip gap: %d %v", code, byTrip)
	}
	if code, _ := e.do("GET", "/api/admin/trips/"+gap["afterTripId"].(string)+"/gap", nil); code != 404 {
		t.Fatalf("a trip without a gap before it: %d", code)
	}

	// Ask the earlier driver, not the one who recorded the later trip.
	target := roles["prev"]
	code, out := e.do("POST", "/api/admin/record-requests", map[string]any{
		"gap":        map[string]any{"vehicleId": gap["vehicleId"], "afterTripId": gap["afterTripId"], "beforeTripId": before},
		"employeeId": target,
		"note":       "운행을 기록해 주세요",
	})
	if code != 200 {
		t.Fatalf("gap request: %d %v", code, out)
	}
	req := out["requests"].([]any)[0].(map[string]any)
	if req["employeeId"] != target {
		t.Fatalf("request went to %v, want %s", req["employeeId"], target)
	}
	_, mine := e.do("GET", "/api/record-requests?employeeId="+target, nil)
	var item map[string]any
	for _, r := range mine["requests"].([]any) {
		for _, it := range r.(map[string]any)["items"].([]any) {
			m := it.(map[string]any)
			if m["kind"] == "gap_fill" {
				item = m
			}
		}
	}
	if item == nil || !strings.HasSuffix(item["label"].(string), "운행을 기록해 주세요") || item["state"] != "requested" {
		t.Fatalf("driver's gap task: %v", item)
	}
	// The ledger row shows who was asked.
	_, again := e.do("GET", "/api/admin/trips/"+before+"/gap", nil)
	if rq, _ := again["request"].(map[string]any); rq == nil || rq["employeeId"] != target || again["requestedAt"] == nil {
		t.Fatalf("gap row request: %v", again)
	}

	// The driver records the trip in the gap.
	from := domain.MustTime(gap["from"].(string))
	to := domain.MustTime(gap["to"].(string))
	if to.Sub(from) < 30*time.Minute {
		t.Fatalf("gap too short for the test: %v → %v", from, to)
	}
	code, trip := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": gap["vehicleId"], "employeeId": target,
		"startedAt": domain.FormatTime(from.Add(10 * time.Minute)), "endedAt": domain.FormatTime(to.Add(-10 * time.Minute)),
		"startOdo": num(gap["fromOdo"]), "endOdo": num(gap["toOdo"]), "destination": "평택 사업장",
	})
	if code != 200 {
		t.Fatalf("record the gap trip: %d %v", code, trip)
	}
	_, mine = e.do("GET", "/api/record-requests?employeeId="+target, nil)
	for _, r := range mine["requests"].([]any) {
		for _, it := range r.(map[string]any)["items"].([]any) {
			if it.(map[string]any)["kind"] == "gap_fill" {
				t.Fatalf("the gap request must close once the trip is recorded: %v", r)
			}
		}
	}
	if code, _ := e.do("GET", "/api/admin/trips/"+before+"/gap", nil); code != 404 {
		t.Fatalf("gap still there after recording: %d", code)
	}
}

func TestGapSkipConfirmsTripWaitingOnlyOnGap(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	gap := firstGap(t, e)
	before := gap["beforeTripId"].(string)
	_, tr := e.do("GET", "/api/admin/trips/"+before, nil)
	onlyGap := true
	for _, c := range tr["checks"].([]any) {
		m := c.(map[string]any)
		if (m["level"] == "check" || m["level"] == "mismatch") && m["code"] != "ODO_GAP" {
			onlyGap = false
		}
	}
	code, _ := e.do("POST", "/api/admin/ledger/"+gap["vehicleId"].(string)+"/gaps/ack", map[string]any{
		"month": "2026-12", "afterTripId": gap["afterTripId"], "beforeTripId": before,
	})
	if code != 200 {
		t.Fatalf("ack: %d", code)
	}
	_, tr = e.do("GET", "/api/admin/trips/"+before, nil)
	if onlyGap && tr["reviewStatus"] != "confirmed" {
		t.Fatalf("이상 없음 on a trip waiting only on the gap must settle it: %v", tr["reviewStatus"])
	}
	if !onlyGap && tr["reviewStatus"] == "confirmed" {
		t.Fatalf("a trip with other reasons stays waiting")
	}
}

// requestedTrip asks the driver of a finished corporate trip about it.
func requestedTrip(t *testing.T, e *env) map[string]any {
	t.Helper()
	for _, tr := range getList(t, e, "/api/admin/trips?kind=corporate") {
		if tr["endedAt"] == nil || tr["status"] == "cancelled" || tr["startOdoSource"] == "route" || tr["endOdo"] == nil || tr["destination"] == "" ||
			tr["level"] == "ok" || tr["reviewStatus"] == "confirmed" {
			continue
		}
		code, out := e.do("POST", "/api/admin/record-requests", map[string]any{"tripIds": []string{tr["id"].(string)}, "note": "들른 곳이 있으면 적어 주세요"})
		if code != 200 {
			t.Fatalf("request: %d %v", code, out)
		}
		return tr
	}
	t.Fatal("no finished trip")
	return nil
}

func organizeResult0(t *testing.T, out map[string]any) map[string]any {
	t.Helper()
	return out["results"].([]any)[0].(map[string]any)
}

func TestRequestedTripEmptySaveRefusedReplyKept(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	tr := requestedTrip(t, e)
	id, emp := tr["id"].(string), tr["employeeId"].(string)
	level := tr["level"]

	// Nothing changed (the 도착지 sent back as it was) and no reply.
	_, out := e.do("POST", "/api/trips/organize", map[string]any{"employeeId": emp, "items": []any{
		map[string]any{"tripId": id, "destination": tr["destination"]},
	}})
	r0 := organizeResult0(t, out)
	if r0["ok"] != false || r0["error"].(map[string]any)["code"] != "NOTHING_CHANGED" {
		t.Fatalf("empty save must be refused: %v", r0)
	}
	_, mine := e.do("GET", "/api/record-requests?employeeId="+emp, nil)
	if len(mine["requests"].([]any)) == 0 {
		t.Fatal("the request must stay open after a refused save")
	}

	// A reply only: the request is answered, the trip still waits.
	_, out = e.do("POST", "/api/trips/organize", map[string]any{"employeeId": emp, "items": []any{
		map[string]any{"tripId": id, "destination": tr["destination"], "reply": "공장 들렀다 왔습니다"},
	}})
	if r0 = organizeResult0(t, out); r0["ok"] != true {
		t.Fatalf("reply save: %v", r0)
	}
	_, all := e.do("GET", "/api/admin/record-requests", nil)
	var item map[string]any
	for _, r := range all["requests"].([]any) {
		for _, it := range r.(map[string]any)["items"].([]any) {
			if m := it.(map[string]any); m["tripId"] == id {
				item = m
				break
			}
		}
		if item != nil {
			break
		}
	}
	if item == nil || item["state"] != "replied" || item["reply"] != "공장 들렀다 왔습니다" || item["repliedAt"] == nil {
		t.Fatalf("answered item: %v", item)
	}
	_, after := e.do("GET", "/api/admin/trips/"+id, nil)
	if after["reviewStatus"] == "confirmed" || after["level"] != level {
		t.Fatalf("a reply alone leaves the trip for the person in charge: %v %v", after["reviewStatus"], after["level"])
	}

	// A new request, answered with a stop: fixed, the stop kept.
	requestedAgain := func() {
		if code, out := e.do("POST", "/api/admin/record-requests", map[string]any{"tripIds": []string{id}}); code != 200 {
			t.Fatalf("request again: %d %v", code, out)
		}
	}
	requestedAgain()
	_, out = e.do("POST", "/api/trips/organize", map[string]any{"employeeId": emp, "items": []any{
		map[string]any{"tripId": id, "stops": []string{"오산 공장"}, "reply": "오산 들렀습니다"},
	}})
	if r0 = organizeResult0(t, out); r0["ok"] != true {
		t.Fatalf("stop save: %v", r0)
	}
	_, all = e.do("GET", "/api/admin/record-requests", nil)
	latest := all["requests"].([]any)[0].(map[string]any)["items"].([]any)[0].(map[string]any)
	if latest["state"] != "fixed" || latest["reply"] != "오산 들렀습니다" || !strings.Contains(strings.Join(toStrings(latest["fixed"]), ","), "stops") {
		t.Fatalf("fixed item: %v", latest)
	}
}

func TestEndTripKeepsTypedArrivalTime(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	ph := e.upload("V02", "start", 71)
	start := worksiteNow.Add(-3 * time.Hour)
	code, trip := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V02", "employeeId": "E07", "startOdo": 40110, "startPhotoId": ph["photoId"], "startedAt": domain.FormatTime(start),
	})
	if code != 200 {
		t.Fatalf("start: %d %v", code, trip)
	}
	id := trip["id"].(string)
	// Before the start: refused.
	code, bad := e.do("POST", "/api/trips/"+id+"/end", map[string]any{
		"employeeId": "E07", "endOdo": 40150, "destination": "수원 센터", "endPhotoMissingReason": "계기판이 안 보임",
		"endedAt": domain.FormatTime(start.Add(-time.Minute)),
	})
	if code != 400 || bad["code"] != "TIME_REVERSED" {
		t.Fatalf("arrival before start: %d %v", code, bad)
	}
	arrived := start.Add(90 * time.Minute)
	code, done := e.do("POST", "/api/trips/"+id+"/end", map[string]any{
		"employeeId": "E07", "endOdo": 40150, "destination": "수원 센터", "endPhotoMissingReason": "계기판이 안 보임",
		"endedAt": domain.FormatTime(arrived),
	})
	if code != 200 || !domain.MustTime(done["endedAt"].(string)).Equal(arrived) {
		t.Fatalf("arrival time must be the typed one: %d %v", code, done["endedAt"])
	}
}

func TestZeroMinuteTripWithDistanceIsChecked(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	at := worksiteNow.Add(-2 * time.Hour)
	_, veh := e.do("GET", "/api/vehicles/V02", nil)
	odo := int(num(veh["lastOdo"]))
	code, trip := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V02", "employeeId": "E07",
		"startedAt": domain.FormatTime(at), "endedAt": domain.FormatTime(at.Add(20 * time.Second)),
		"startOdo": odo, "endOdo": odo + 38, "destination": "수원 센터",
	})
	if code != 200 {
		t.Fatalf("create: %d %v", code, trip)
	}
	found := false
	for _, c := range trip["checks"].([]any) {
		m := c.(map[string]any)
		if m["code"] == "LONG_TRIP" && m["level"] == "check" && strings.Contains(m["reason"].(string), "0분 동안 38km") {
			found = true
		}
	}
	if !found {
		t.Fatalf("0분 운행 38km must wait for a check: %v", trip["checks"])
	}
	// The table word says the two facts, not 장거리.
	end := domain.FormatTime(at.Add(20 * time.Second))
	zero := domain.Trip{StartedAt: domain.FormatTime(at), EndedAt: &end, StartOdo: domain.Ptr(odo), EndOdo: domain.Ptr(odo + 38),
		Checks: []domain.TripCheck{{Code: "LONG_TRIP", Level: "check"}}}
	if w, _ := rules.ReasonSummary(zero, nil, worksiteNow); w != "0분에 38km" {
		t.Fatalf("reason word = %q", w)
	}
}
