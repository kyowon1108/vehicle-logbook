package api

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

func getList(t *testing.T, e *env, path string) []map[string]any {
	t.Helper()
	rec := e.raw("GET", path, nil)
	if rec.Code != 200 {
		t.Fatalf("GET %s: %d %s", path, rec.Code, rec.Body.String())
	}
	var out []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("GET %s decode: %v", path, err)
	}
	return out
}

// /api/admin/trips kind=corporate|personal (default corporate), reasonWord, reasonMore, no monthClosed, prevEnd,
// and 3-tier info checks visible on driver endpoints while excluded from admin reasonSummary/waiting.
func TestAdminTripsKindReasonSummaryAndPrevEnd(t *testing.T) {
	e := newEnv(t)
	if _, err := e.s.SeedScenarios(e.now); err != nil {
		t.Fatal(err)
	}

	// Default kind on /api/admin/trips is corporate.
	corpList := getList(t, e, "/api/admin/trips?month=2026-12")
	if len(corpList) == 0 {
		t.Fatal("expected corporate trips in 2026-12")
	}
	byID := map[string]map[string]any{}
	for _, tr := range corpList {
		if tr["kind"] != "corporate" {
			t.Fatalf("default /api/admin/trips returned non-corporate trip: %v", tr)
		}
		if _, hasPrev := tr["prevEnd"]; hasPrev {
			t.Fatalf("list item must not carry prevEnd: %v", tr)
		}
		if _, hasClosed := tr["monthClosed"]; hasClosed {
			t.Fatalf("trip must not carry deleted monthClosed field: %v", tr)
		}
		byID[tr["id"].(string)] = tr
	}

	// kind=personal returns only personal trips (T06, T07, T08 + route demo trips).
	persList := getList(t, e, "/api/admin/trips?month=2026-12&kind=personal")
	if len(persList) < 3 {
		t.Fatalf("expected personal trips, got %d", len(persList))
	}
	for _, tr := range persList {
		if tr["kind"] != "personal" {
			t.Fatalf("kind=personal returned %v", tr)
		}
	}

	// Invalid kind rejected with 400.
	if code, body := e.do("GET", "/api/admin/trips?kind=bus", nil); code != 400 || body["field"] != "kind" {
		t.Fatalf("invalid kind: %d %v", code, body)
	}
	if code, body := e.do("GET", "/api/admin/overview?kind=bus", nil); code != 400 || body["field"] != "kind" {
		t.Fatalf("invalid overview kind: %d %v", code, body)
	}

	// Verify reasonWord and reasonMore on representative trips (13-display-rules.md §4.10).
	cases := []struct {
		id   string
		word string
		more int
	}{
		{"T01", "", 0},
		{"T02", "기록 없는 구간 43km", 0},
		{"T03", "값 수정", 0},
		{"T09", "판독 불확실", 0},
		{"T10", "직접 입력", 0},
		{"T90", "누적거리 역전", 1}, // ODO_BACKWARD + AI_EDITED(10km)
	}
	for _, tc := range cases {
		got, ok := byID[tc.id]
		if !ok {
			t.Fatalf("missing trip %s in corporate list", tc.id)
		}
		if got["reasonWord"] != tc.word || num(got["reasonMore"]) != tc.more {
			t.Errorf("%s: got word=%q more=%v, want word=%q more=%d",
				tc.id, got["reasonWord"], got["reasonMore"], tc.word, tc.more)
		}
	}

	// Verify seeded dynamic reasonWords: USUAL_FAR, CLOSED_BY_NEXT, OPEN_TOO_LONG.
	// ORGANIZE_OVERDUE (V18) is now level="info", so its trip has level="ok" and reasonWord="" on admin list.
	seenWords := map[string]bool{}
	var v18TripID string
	for _, tr := range corpList {
		if w, _ := tr["reasonWord"].(string); w != "" {
			seenWords[w] = true
		}
		if tr["vehicleId"] == "V18" {
			v18TripID = tr["id"].(string)
			if tr["level"] != "ok" || tr["reasonWord"] != "" || num(tr["reasonMore"]) != 0 {
				t.Fatalf("V18 ORGANIZE_OVERDUE(info) trip must have level=ok and empty reasonWord, got %v", tr)
			}
		}
	}
	usualTwo := false
	for w := range seenWords {
		if strings.HasPrefix(w, "평소 46km, 이번 ") && strings.HasSuffix(w, "km") {
			usualTwo = true
		}
	}
	if !usualTwo {
		t.Errorf("expected USUAL_FAR reasonWord with two numbers (평소 46km, 이번 …km), seen=%v", seenWords)
	}
	for _, want := range []string{"다음 값으로 마무리", "도착 기록 없음"} {
		if !seenWords[want] {
			t.Errorf("expected reasonWord %q in seeded corporate trips, seen=%v", want, seenWords)
		}
	}
	if seenWords["정리 안 됨 3일"] || seenWords["정리 안 됨 4일"] {
		t.Errorf("info-only ORGANIZE_OVERDUE must not appear in admin reasonWords: %v", seenWords)
	}

	// Driver home responses (/api/trips, /api/trips/{id}, /api/trips/organize) STILL carry ORGANIZE_OVERDUE with level="info".
	if v18TripID == "" {
		t.Fatal("expected seeded V18 overdue trip")
	}
	driverDet := e.get("/api/trips/" + v18TripID)
	foundInfo := false
	for _, rawC := range driverDet["checks"].([]any) {
		cm := rawC.(map[string]any)
		if cm["code"] == "ORGANIZE_OVERDUE" && cm["level"] == "info" {
			foundInfo = true
		}
	}
	if !foundInfo {
		t.Fatalf("driver trip detail must retain ORGANIZE_OVERDUE(info), got %v", driverDet["checks"])
	}
	orgE05 := e.get("/api/trips/organize?employeeId=E05")
	foundOrgInfo := false
	for _, rawP := range orgE05["pending"].([]any) {
		pm := rawP.(map[string]any)
		if pm["id"] == v18TripID {
			for _, rawC := range pm["checks"].([]any) {
				cm := rawC.(map[string]any)
				if cm["code"] == "ORGANIZE_OVERDUE" && cm["level"] == "info" {
					foundOrgInfo = true
				}
			}
		}
	}
	if !foundOrgInfo {
		t.Fatalf("driver organize endpoint must retain ORGANIZE_OVERDUE(info), got %v", orgE05["pending"])
	}

	// Detail endpoint carries prevEnd (object when previous completed trip exists, explicit null otherwise) and no tripMeter.
	t02 := e.get("/api/admin/trips/T02")
	if _, hasTM := t02["tripMeter"]; hasTM {
		t.Fatalf("trip detail must not carry deleted tripMeter field: %v", t02)
	}
	prev, ok := t02["prevEnd"].(map[string]any)
	if !ok || num(prev["odo"]) != 25058 || prev["endedAt"] != "2026-12-18T10:30:00+09:00" || prev["employeeName"] != "한서진" {
		t.Fatalf("T02 prevEnd = %v", t02["prevEnd"])
	}
	t02Driver := e.get("/api/trips/T02")
	if !reflect.DeepEqual(t02["prevEnd"], t02Driver["prevEnd"]) {
		t.Fatalf("/api/trips/T02 prevEnd differed: %v vs %v", t02["prevEnd"], t02Driver["prevEnd"])
	}
	t01 := e.get("/api/admin/trips/T01")
	if val, exists := t01["prevEnd"]; !exists || val != nil {
		t.Fatalf("T01 prevEnd must exist and be null, got exists=%v val=%v", exists, val)
	}

	// UsualDistanceKm uses only past 180 days (future trips excluded) and is shown on BOTH trip detail and vehicle ledger rows even when USUAL_FAR did not fire.
	v17Ledger := e.get("/api/admin/ledger/V17?month=2026-12")
	sawEarlyNoUsual, sawFarWithUsual := false, false
	for _, rawRow := range v17Ledger["rows"].([]any) {
		rm := rawRow.(map[string]any)
		if rm["type"] != "trip" {
			continue
		}
		tr := rm["trip"].(map[string]any)
		if tr["destination"] != "평택 사업장" {
			continue
		}
		usual := num(tr["usualDistanceKm"])
		det := e.get("/api/trips/" + tr["id"].(string))
		if num(det["usualDistanceKm"]) != usual {
			t.Fatalf("V17 trip detail %s usualDistanceKm=%d != ledger row %d", tr["id"], num(det["usualDistanceKm"]), usual)
		}
		if tr["verdict"] == "ok" {
			// Early V17 trips have < 3 prior trips, so future trips must not leak into usualDistanceKm.
			if usual != 0 {
				t.Fatalf("early V17 row must not include future trips in usualDistanceKm, got %d (%v)", usual, tr)
			}
			sawEarlyNoUsual = true
		} else if tr["verdict"] == "check" {
			if usual != 46 {
				t.Fatalf("V17 outlier row usualDistanceKm = %d, want 46", usual)
			}
			sawFarWithUsual = true
		}
	}
	// T01 on V01 (2026-12-18 08:30, 58km) runs after the 3 prior V17 trips (45, 46, 46km) so it is verdict=ok with usualDistanceKm=46.
	v01Ledger := e.get("/api/admin/ledger/V01?month=2026-12")
	sawOkWithUsual := false
	for _, rawRow := range v01Ledger["rows"].([]any) {
		rm := rawRow.(map[string]any)
		if rm["type"] != "trip" {
			continue
		}
		tr := rm["trip"].(map[string]any)
		if tr["id"] == "T01" {
			if tr["verdict"] != "ok" || num(tr["usualDistanceKm"]) != 46 || num(t01["usualDistanceKm"]) != 46 {
				t.Fatalf("T01 normal trip must carry usualDistanceKm=46 on ledger and detail, got ledger=%v detail=%v", tr, t01)
			}
			sawOkWithUsual = true
		}
	}
	if !sawEarlyNoUsual || !sawOkWithUsual || !sawFarWithUsual {
		t.Fatalf("expected early(no usual), normal(ok+usual), and outlier(check+usual) trips, got early=%v ok=%v far=%v",
			sawEarlyNoUsual, sawOkWithUsual, sawFarWithUsual)
	}
}

// 같은 달 법인 기준 확인 대기가 overview · stats · export preview(review & sheets[].waiting 합) · ledger 합에서 같고 info를 세지 않음.
func TestWaitingCountAgreesAcrossOverviewStatsExportAndLedger(t *testing.T) {
	e := newEnv(t)
	if _, err := e.s.SeedScenarios(e.now); err != nil {
		t.Fatal(err)
	}
	e.now = time.Date(2026, 12, 21, 10, 0, 0, 0, domain.KST)

	// Add an AI_EDITED <= 2km (info) trip and a 5km gap (no ODO_GAP) trip on V04; neither must increase waiting or gaps!
	phS := e.upload("V04", "start", 11)
	aiS := num(phS["odoAi"].(map[string]any)["value"])
	phE := e.upload("V04", "end", 12)
	aiE := num(phE["odoAi"].(map[string]any)["value"])
	// Start at 8110 (8105 + 5km → <= 5km, no ODO_GAP); if aiS differs from 8110 by >2km, upload mock gives hint=8105 so aiS==8105 (diff 5km -> check!).
	// Let's keep startOdo == aiS (8105) and endOdo == aiE + 2 (2km diff → AI_EDITED info!), then a second trip starting +5km with photo AI set to 8110+...
	_ = aiS
	code, infoTrip := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V04", "employeeId": "E05",
		"startOdo": 8105, "startPhotoId": phS["photoId"],
		"endOdo": aiE + 2, "endPhotoId": phE["photoId"],
		"startedAt": "2026-12-20T09:00:00+09:00", "endedAt": "2026-12-20T10:00:00+09:00",
		"destination": "판교 연구소",
	})
	if code != 200 || infoTrip["level"] != "ok" {
		t.Fatalf("2km AI_EDITED trip must have level=ok, got %d %v", code, infoTrip)
	}
	foundAIEditInfo := false
	for _, rawC := range infoTrip["checks"].([]any) {
		cm := rawC.(map[string]any)
		if cm["code"] == "AI_EDITED" && cm["level"] == "info" {
			foundAIEditInfo = true
		}
	}
	if !foundAIEditInfo {
		t.Fatalf("driver response must include AI_EDITED(info), got %v", infoTrip["checks"])
	}

	ov := e.get("/api/admin/overview?month=2026-12")
	st := e.get("/api/stats?month=2026-12&kind=corporate")
	pvLog := e.get("/api/admin/export/preview?form=logbook&month=2026-12")
	pvRev := e.get("/api/trips/export/preview?form=review&month=2026-12&kind=corporate")
	lg := e.get("/api/admin/ledger?month=2026-12")

	// V04 had all earlier trips confirmed, plus our unconfirmed info-only trip → waiting on V04 MUST still be 0 (state="done")!
	v04Led := e.get("/api/admin/ledger/V04?month=2026-12")
	if v04Led["state"] != "done" || num(v04Led["remaining"].(map[string]any)["waiting"]) != 0 {
		t.Fatalf("V04 with only info trip unconfirmed must have waiting=0 and state=done, got %v", v04Led)
	}

	ovWaiting := num(ov["review"].(map[string]any)["waiting"])
	stWaiting := num(st["review"].(map[string]any)["waiting"])
	stSumWaiting := num(st["summary"].(map[string]any)["waiting"])
	pvLogWaiting := num(pvLog["review"].(map[string]any)["waiting"])
	pvRevWaiting := num(pvRev["review"].(map[string]any)["waiting"])

	ledgerWaitingSum := 0
	for _, rawV := range lg["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		ledgerWaitingSum += num(vm["waiting"])
	}

	warnWaiting := 0
	for _, rawW := range pvLog["warnings"].([]any) {
		wm := rawW.(map[string]any)
		if wm["code"] == "waiting" && wm["kind"] == "corporate" {
			warnWaiting = num(wm["count"])
		}
	}

	if ovWaiting <= 0 {
		t.Fatalf("expected positive corporate waiting count, got %d", ovWaiting)
	}
	if ovWaiting != stWaiting ||
		ovWaiting != stSumWaiting ||
		ovWaiting != pvLogWaiting ||
		ovWaiting != pvRevWaiting ||
		ovWaiting != ledgerWaitingSum ||
		ovWaiting != warnWaiting {
		t.Fatalf("corporate waiting count mismatch: overview=%d stats.review=%d stats.summary=%d exportLogbook=%d exportReview=%d ledgerSum=%d warning=%d",
			ovWaiting, stWaiting, stSumWaiting, pvLogWaiting, pvRevWaiting, ledgerWaitingSum, warnWaiting)
	}
}

// 마감 제거 확인, 장부 state(empty|todo|done), remaining 5개 숫자, 기록 없는 구간 >5km 기준 및 사유 선택(gaps/ack).
func TestLedgerStatesRemainingOptionalGapAckAndNoClosures(t *testing.T) {
	e := newEnv(t)

	// Deleted close/reopen/ai-calls/ai-quality endpoints must answer 404.
	for _, ep := range [][2]string{
		{"POST", "/api/admin/ledger/V04/close"},
		{"POST", "/api/admin/ledger/V04/reopen"},
		{"GET", "/api/admin/ai-calls"},
		{"GET", "/api/admin/ai-quality"},
	} {
		if code, _ := e.do(ep[0], ep[1], nil); code != 404 {
			t.Fatalf("%s %s must be deleted (404), got %d", ep[0], ep[1], code)
		}
	}

	// 1. V04 starts with T09 and T10 unconfirmed (check) → state="todo", remaining.waiting=2.
	v04 := e.get("/api/admin/ledger/V04?month=2026-12")
	if _, hasClosable := v04["closable"]; hasClosable {
		t.Fatalf("deleted closable field still present: %v", v04)
	}
	if _, hasBlockers := v04["blockers"]; hasBlockers {
		t.Fatalf("deleted blockers field still present: %v", v04)
	}
	rem04 := v04["remaining"].(map[string]any)
	if v04["state"] != "todo" || num(rem04["waiting"]) != 2 || num(rem04["mismatch"]) != 0 ||
		num(rem04["gaps"]) != 0 || num(rem04["missing"]) != 0 || num(rem04["inUse"]) != 0 {
		t.Fatalf("V04 initial ledger: state=%v remaining=%v", v04["state"], rem04)
	}

	// Confirm T09 and T10 → waiting=0 → state="done", and trips remain editable (no MONTH_CLOSED lock!).
	e.do("POST", "/api/admin/trips/T09/confirm", map[string]any{"employeeId": "E06"})
	e.do("POST", "/api/admin/trips/T10/confirm", map[string]any{"employeeId": "E06"})
	v04Done := e.get("/api/admin/ledger/V04?month=2026-12")
	if v04Done["state"] != "done" || num(v04Done["remaining"].(map[string]any)["waiting"]) != 0 {
		t.Fatalf("V04 after confirming all waiting trips must be done: %v", v04Done)
	}
	if c, b := e.do("PATCH", "/api/admin/trips/T09", map[string]any{"employeeId": "E06", "startOdo": 8058, "endOdo": 8080}); c != 200 {
		t.Fatalf("admin edit must never be blocked by month closure: %d %v", c, b)
	}
	e.do("POST", "/api/admin/trips/T09/confirm", map[string]any{"employeeId": "E06"})

	// 2. Remaining counts: mismatch (V02 T90), inUse (V03 T11), gaps (V01 T01->T02 43km), missing (empty destination).
	v02Rem := e.get("/api/admin/ledger/V02?month=2026-12")["remaining"].(map[string]any)
	if num(v02Rem["mismatch"]) != 1 || num(v02Rem["waiting"]) != 2 {
		t.Fatalf("V02 remaining = %v, want waiting=2 mismatch=1", v02Rem)
	}
	v03Led := e.get("/api/admin/ledger/V03?month=2026-12")
	v03Rem := v03Led["remaining"].(map[string]any)
	// V03 has T05 (confirmed ok) and T11 (open at 13:00 → remaining.inUse=1 keeps state="todo").
	if v03Led["state"] != "todo" || num(v03Rem["inUse"]) != 1 || num(v03Rem["waiting"]) != 0 {
		t.Fatalf("V03 ledger: state=%v remaining=%v", v03Led["state"], v03Rem)
	}

	// 3. Gap threshold > 5km and optional reason on gaps/ack:
	// Add a trip on V04 starting at 8110 (8105 + 5km → 5km difference <= 5km → NO gap row and NO ODO_GAP!).
	_, tGap5 := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V04", "employeeId": "E05", "startOdo": 8110, "endOdo": 8130, "manualReason": "5km 차이",
		"startedAt": "2026-12-19T08:00:00+09:00", "endedAt": "2026-12-19T08:40:00+09:00", "destination": "수원",
	})
	if has(tGap5, "ODO_GAP") {
		t.Fatalf("5km difference must NOT raise ODO_GAP: %v", tGap5["checks"])
	}
	v04After5 := e.get("/api/admin/ledger/V04?month=2026-12")
	if num(v04After5["remaining"].(map[string]any)["gaps"]) != 0 || num(v04After5["summary"].(map[string]any)["gapCount"]) != 0 {
		t.Fatalf("5km difference must NOT appear as a ledger gap: %v", v04After5)
	}

	// Add a trip on V04 starting at 8136 (8130 + 6km → > 5km → ODO_GAP check + ledger gap row) and empty destination (missing=1).
	_, tGap6 := e.do("POST", "/api/trips", map[string]any{
		"vehicleId": "V04", "employeeId": "E05", "startOdo": 8136, "endOdo": 8150, "manualReason": "6km 차이",
		"startedAt": "2026-12-19T09:00:00+09:00", "endedAt": "2026-12-19T09:40:00+09:00", "destination": "",
	})
	if !has(tGap6, "ODO_GAP") {
		t.Fatalf("6km difference must raise ODO_GAP: %v", tGap6["checks"])
	}
	v04After6 := e.get("/api/admin/ledger/V04?month=2026-12")
	rem6 := v04After6["remaining"].(map[string]any)
	if num(rem6["gaps"]) != 1 || num(rem6["missing"]) != 1 {
		t.Fatalf("expected gaps=1 missing=1 on V04, got %v", rem6)
	}
	// Attempting to ack the non-existent 5km gap returns 404.
	if c, _ := e.do("POST", "/api/admin/ledger/V04/gaps/ack", map[string]any{
		"month": "2026-12", "afterTripId": "T10", "beforeTripId": tGap5["id"], "employeeId": "E06",
	}); c != 404 {
		t.Fatalf("5km difference must not be ackable as a gap, got %d", c)
	}
	// Acking the 6km gap WITHOUT reason (empty/omitted reason) succeeds!
	c, v04Acked := e.do("POST", "/api/admin/ledger/V04/gaps/ack", map[string]any{
		"month": "2026-12", "afterTripId": tGap5["id"], "beforeTripId": tGap6["id"], "reason": "   ", "employeeId": "E06",
	})
	if c != 200 || num(v04Acked["remaining"].(map[string]any)["gaps"]) != 0 {
		t.Fatalf("gaps/ack with empty reason must succeed and clear remaining.gaps: %d %v", c, v04Acked)
	}
	// Physical gapCount in summary remains 1, and ack object has reason="" and byName="박민재".
	if num(v04Acked["summary"].(map[string]any)["gapCount"]) != 1 {
		t.Fatalf("summary.gapCount must stay 1: %v", v04Acked["summary"])
	}
	foundAckRow := false
	for _, rawRow := range v04Acked["rows"].([]any) {
		rm := rawRow.(map[string]any)
		if rm["type"] == "gap" {
			foundAckRow = true
			ackObj := rm["ack"].(map[string]any)
			if ackObj["reason"] != "" || ackObj["byName"] != "박민재" {
				t.Fatalf("unexpected ack view: %v", ackObj)
			}
		}
	}
	if !foundAckRow {
		t.Fatalf("expected gap row in V04 ledger rows: %v", v04Acked["rows"])
	}
	// Even with gaps=0, missing=1 and waiting=2 keep V04 in state="todo" until resolved.
	if v04Acked["state"] != "todo" {
		t.Fatalf("V04 with missing destination must stay todo, got %v", v04Acked["state"])
	}
	e.do("POST", "/api/trips/organize", map[string]any{
		"employeeId": "E05",
		"items":      []any{map[string]any{"tripId": tGap6["id"], "destination": "수원 센터"}},
	})
	e.do("POST", "/api/admin/trips/"+tGap5["id"].(string)+"/confirm", map[string]any{"employeeId": "E06"})
	e.do("POST", "/api/admin/trips/"+tGap6["id"].(string)+"/confirm", map[string]any{"employeeId": "E06"})
	if v04Resolved := e.get("/api/admin/ledger/V04?month=2026-12"); v04Resolved["state"] != "done" {
		t.Fatalf("V04 after resolving gap, missing, and waiting must be done: %v", v04Resolved)
	}

	// 4. Empty vehicle (0 trips in month) has state="empty" and ledger list orders todo → done → empty without closedCount/totalCount.
	_, vEmpty := e.do("POST", "/api/vehicles", map[string]any{
		"plateNo": "88허8802", "model": "아반떼", "kind": "corporate", "category": "승용",
	})
	vEmptyID := vEmpty["id"].(string)
	lg := e.get("/api/admin/ledger?month=2026-12")
	if _, hasClosed := lg["closedCount"]; hasClosed {
		t.Fatalf("ledger list must not carry closedCount: %v", lg)
	}
	if _, hasTotal := lg["totalCount"]; hasTotal {
		t.Fatalf("ledger list must not carry totalCount: %v", lg)
	}
	orderRank := map[string]int{"todo": 0, "done": 1, "empty": 2}
	lastRank := -1
	seenStates := map[string]bool{}
	foundEmpty := false
	for _, rawV := range lg["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		st := vm["state"].(string)
		r, ok := orderRank[st]
		if !ok || r < lastRank {
			t.Fatalf("invalid or out-of-order ledger state %q in %v", st, lg["vehicles"])
		}
		lastRank = r
		seenStates[st] = true
		if vm["vehicleId"] == vEmptyID && st == "empty" {
			foundEmpty = true
		}
	}
	if !foundEmpty || !seenStates["todo"] || !seenStates["done"] || !seenStates["empty"] {
		t.Fatalf("expected todo, done, and empty states in ledger list: %v", lg["vehicles"])
	}
}

// 배차 state 6가지(예약 없는 지연 포함, 미출발은 응답 유지하되 지연·경고 집계에서 제외), status 우선순위 9단계, 날짜 이동 시 status는 "지금" 유지·summary는 해당 날 기준.
func TestDispatchStatesStatusPriorityAndNonTodayDate(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	now := time.Date(2026, 12, 20, 19, 0, 0, 0, domain.KST)
	srv := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	e := &env{t: t, now: now, s: srv}
	srv.now = func() time.Time { return e.now }
	e.h = srv.Handler()

	// Seed 8 corporate cars and 4 employees to exercise all 6 bar states and the full status priority ladder cleanly.
	err = st.Do(func(tx *store.Tx) error {
		for _, emp := range []domain.Employee{
			{ID: "E01", Name: "한서진", Department: "영업1팀"},
			{ID: "E02", Name: "김지호", Department: "영업2팀"},
			{ID: "E03", Name: "이수아", Department: "기술지원팀"},
			{ID: "E06", Name: "박민규", Department: "경영지원팀"},
		} {
			cp := emp
			if err := tx.PutEmployee(&cp); err != nil {
				return err
			}
		}
		insOverdue := "2026-12-10"
		inspDue := "2027-01-05"
		cars := []domain.Vehicle{
			{ID: "V01", PlateNo: "01가0001", Model: "K5", Kind: "corporate", Status: "available", InsuranceDueAt: &insOverdue},
			{ID: "V02", PlateNo: "02가0002", Model: "쏘나타", Kind: "corporate", Status: "available", InspectionDueAt: &inspDue},
			{ID: "V03", PlateNo: "03가0003", Model: "아반떼", Kind: "corporate", Status: "available"},
			{ID: "V04", PlateNo: "04가0004", Model: "아이오닉5", Kind: "corporate", Status: "available"},
			{ID: "V05", PlateNo: "05가0005", Model: "그랜저", Kind: "corporate", Status: "available"},
			{ID: "V06", PlateNo: "06가0006", Model: "카니발", Kind: "corporate", Status: "available"},
			{ID: "V07", PlateNo: "07가0007", Model: "스타리아", Kind: "corporate", Status: "maintenance"},
			{ID: "V08", PlateNo: "08가0008", Model: "스포티지", Kind: "corporate", Status: "available"},
		}
		for i := range cars {
			if err := tx.PutVehicle(&cars[i]); err != nil {
				return err
			}
		}

		// V01: reservation-backed late trip (plannedEndAt 17:00, now 19:00 → 120m late) + overlapping future reservation at 18:45–20:30.
		r1, t1 := "R01", "T01"
		if err := tx.PutReservation(&domain.Reservation{
			ID: r1, VehicleID: "V01", EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
			StartAt: "2026-12-20T14:00:00+09:00", EndAt: "2026-12-20T17:00:00+09:00",
			Destination: "판교 연구소", Status: "in_use", TripID: &t1,
		}); err != nil {
			return err
		}
		if err := tx.PutReservation(&domain.Reservation{
			ID: "R02", VehicleID: "V01", EmployeeID: "E02", EmployeeName: "김지호", Department: "영업2팀",
			StartAt: "2026-12-20T18:45:00+09:00", EndAt: "2026-12-20T20:30:00+09:00",
			Destination: "수원 센터", Status: "active",
		}); err != nil {
			return err
		}
		s1 := 10000
		if err := tx.PutTrip(&domain.Trip{
			ID: t1, VehicleID: "V01", Kind: "corporate", PlateNo: "01가0001", Model: "K5",
			EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
			Origin: "본사", Destination: "판교 연구소",
			StartedAt: "2026-12-20T14:05:00+09:00", StartOdo: &s1,
			ReservationID: &r1, ReturnDate: "2026-12-20", Status: domain.TripInUse, ReviewStatus: "unconfirmed",
		}); err != nil {
			return err
		}

		// V02: reservation-less late trip (started 13:00, returnDate 2026-12-20 → plannedEndAt 18:00, now 19:00 → 60m late).
		s2 := 20000
		if err := tx.PutTrip(&domain.Trip{
			ID: "T02", VehicleID: "V02", Kind: "corporate", PlateNo: "02가0002", Model: "쏘나타",
			EmployeeID: "E02", EmployeeName: "김지호", Department: "영업2팀",
			Origin: "본사", Destination: "평택 사업장",
			StartedAt: "2026-12-20T13:00:00+09:00", StartOdo: &s2,
			ReturnDate: "2026-12-20", Status: domain.TripInUse, ReviewStatus: "unconfirmed",
		}); err != nil {
			return err
		}

		// V03: not_started reservation (17:00–18:30, now 19:00 ≥ 17:30 and past endAt → not_started, must NOT enter late or overdueReturns!).
		if err := tx.PutReservation(&domain.Reservation{
			ID: "R03", VehicleID: "V03", EmployeeID: "E03", EmployeeName: "이수아", Department: "기술지원팀",
			StartAt: "2026-12-20T17:00:00+09:00", EndAt: "2026-12-20T18:30:00+09:00",
			Destination: "오창 공장", Status: "active",
		}); err != nil {
			return err
		}

		// V04: multi-day in_use trip (returnDate 2026-12-21 → plannedEndAt 2026-12-21T18:00 > now → in_use).
		s4 := 30000
		if err := tx.PutTrip(&domain.Trip{
			ID: "T04", VehicleID: "V04", Kind: "corporate", PlateNo: "04가0004", Model: "아이오닉5",
			EmployeeID: "E03", EmployeeName: "이수아", Department: "기술지원팀",
			Origin: "본사", Destination: "대전 지사",
			StartedAt: "2026-12-20T09:00:00+09:00", StartOdo: &s4,
			ReturnDate: "2026-12-21", Status: domain.TripInUse, ReviewStatus: "unconfirmed",
		}); err != nil {
			return err
		}

		// V05: two returned trips today with a 25km gap between them; latest trip has destination (returned).
		s5a, e5a, d5a := 40000, 40030, 30
		en5a := "2026-12-20T10:00:00+09:00"
		if err := tx.PutTrip(&domain.Trip{
			ID: "T05A", VehicleID: "V05", Kind: "corporate", PlateNo: "05가0005", Model: "그랜저",
			EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
			Origin: "본사", Destination: "수원 센터",
			StartedAt: "2026-12-20T09:00:00+09:00", EndedAt: &en5a,
			StartOdo: &s5a, EndOdo: &e5a, DistanceKm: &d5a,
			Status: domain.TripCompleted, ReviewStatus: "confirmed",
		}); err != nil {
			return err
		}
		s5b, e5b, d5b := 40055, 40080, 25
		en5b := "2026-12-20T15:00:00+09:00"
		if err := tx.PutTrip(&domain.Trip{
			ID: "T05B", VehicleID: "V05", Kind: "corporate", PlateNo: "05가0005", Model: "그랜저",
			EmployeeID: "E02", EmployeeName: "김지호", Department: "영업2팀",
			Origin: "수원 센터", Destination: "본사",
			StartedAt: "2026-12-20T14:00:00+09:00", EndedAt: &en5b,
			StartOdo: &s5b, EndOdo: &e5b, DistanceKm: &d5b,
			Checks: []domain.TripCheck{{Code: "ODO_GAP", Level: "check", Reason: "직전 도착 40,030km와 이번 출발 40,055km 사이에 25km 차이가 있습니다."}},
			Level:  "check",
			Status: domain.TripCompleted, ReviewStatus: "unconfirmed",
		}); err != nil {
			return err
		}

		// V06: returned_untidy today (empty destination).
		s6, e6, d6 := 50000, 50020, 20
		en6 := "2026-12-20T11:30:00+09:00"
		if err := tx.PutTrip(&domain.Trip{
			ID: "T06", VehicleID: "V06", Kind: "corporate", PlateNo: "06가0006", Model: "카니발",
			EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
			Origin: "본사", Destination: "",
			StartedAt: "2026-12-20T10:30:00+09:00", EndedAt: &en6,
			StartOdo: &s6, EndOdo: &e6, DistanceKm: &d6,
			Status: domain.TripCompleted, ReviewStatus: "unconfirmed",
		}); err != nil {
			return err
		}

		// V07: status="maintenance", plus a past trip yesterday (maintenance beats last_return!).
		s7, e7, d7 := 60000, 60040, 40
		en7 := "2026-12-19T16:00:00+09:00"
		if err := tx.PutTrip(&domain.Trip{
			ID: "T07", VehicleID: "V07", Kind: "corporate", PlateNo: "07가0007", Model: "스타리아",
			EmployeeID: "E03", EmployeeName: "이수아", Department: "기술지원팀",
			Origin: "본사", Destination: "정비소",
			StartedAt: "2026-12-19T15:00:00+09:00", EndedAt: &en7,
			StartOdo: &s7, EndOdo: &e7, DistanceKm: &d7,
			Status: domain.TripCompleted, ReviewStatus: "confirmed",
		}); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	e.do("POST", "/api/admin/record-requests", map[string]any{
		"tripIds": []string{"T06"}, "requestedBy": "E06",
	})

	dp := e.get("/api/admin/dispatch?date=2026-12-20")
	sum := dp["summary"].(map[string]any)
	// V03's not_started reservation stays in response (notStarted=1) and is excluded from late (late=2).
	if num(sum["late"]) != 2 || num(sum["notStarted"]) != 1 || num(sum["inUse"]) != 1 || num(sum["scheduled"]) != 1 || num(sum["returned"]) != 3 {
		t.Fatalf("unexpected dispatch summary: %v", sum)
	}
	// Overview overdueReturns also excludes not_started R03 (only R01 is overdue).
	ov := e.get("/api/admin/overview?month=2026-12")
	overdue := ov["overdueReturns"].([]any)
	if len(overdue) != 1 || overdue[0].(map[string]any)["reservationId"] != "R01" {
		t.Fatalf("overview overdueReturns must not include not_started R03, got %v", overdue)
	}

	vehs := map[string]map[string]any{}
	for _, rawV := range dp["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		vehs[vm["vehicleId"].(string)] = vm
	}

	v01Bars := vehs["V01"]["bars"].([]any)
	if len(v01Bars) != 2 ||
		v01Bars[0].(map[string]any)["state"] != "late" ||
		v01Bars[0].(map[string]any)["reservationId"] != "R01" ||
		v01Bars[0].(map[string]any)["overlap"] != true ||
		v01Bars[1].(map[string]any)["state"] != "scheduled" ||
		v01Bars[1].(map[string]any)["overlap"] != true {
		t.Fatalf("V01 bars = %v", v01Bars)
	}
	if la := vehs["V01"]["legalAlert"].(map[string]any); la["level"] != "overdue" {
		t.Fatalf("V01 legalAlert = %v", la)
	}
	v01St := vehs["V01"]["status"].(map[string]any)
	if v01St["kind"] != "late" || num(v01St["lateMinutes"]) != 120 || v01St["next"] == nil {
		t.Fatalf("V01 status = %v", v01St)
	}

	v02Bars := vehs["V02"]["bars"].([]any)
	if len(v02Bars) != 1 ||
		v02Bars[0].(map[string]any)["state"] != "late" ||
		v02Bars[0].(map[string]any)["reservationId"] != nil ||
		v02Bars[0].(map[string]any)["plannedEndAt"] != "2026-12-20T18:00:00+09:00" {
		t.Fatalf("V02 reservation-less late bar = %v", v02Bars)
	}
	v02St := vehs["V02"]["status"].(map[string]any)
	if v02St["kind"] != "late" || num(v02St["lateMinutes"]) != 60 || v02St["reservationId"] != nil {
		t.Fatalf("V02 reservation-less late status = %v", v02St)
	}
	if la := vehs["V02"]["legalAlert"].(map[string]any); la["level"] != "due" {
		t.Fatalf("V02 legalAlert = %v", la)
	}

	if vehs["V03"]["status"].(map[string]any)["kind"] != "not_started" ||
		vehs["V03"]["bars"].([]any)[0].(map[string]any)["state"] != "not_started" {
		t.Fatalf("V03 status/bars = %v / %v", vehs["V03"]["status"], vehs["V03"]["bars"])
	}
	if vehs["V04"]["status"].(map[string]any)["kind"] != "in_use" {
		t.Fatalf("V04 status = %v", vehs["V04"]["status"])
	}
	if vehs["V05"]["status"].(map[string]any)["kind"] != "returned" || len(vehs["V05"]["gaps"].([]any)) != 1 {
		t.Fatalf("V05 status/gaps = %v / %v", vehs["V05"]["status"], vehs["V05"]["gaps"])
	}
	v06St := vehs["V06"]["status"].(map[string]any)
	if v06St["kind"] != "returned_untidy" || v06St["requestedAt"] == nil ||
		vehs["V06"]["bars"].([]any)[0].(map[string]any)["state"] != "returned_untidy" {
		t.Fatalf("V06 untidy status/bars = %v / %v", v06St, vehs["V06"]["bars"])
	}
	if vehs["V07"]["status"].(map[string]any)["kind"] != "maintenance" || vehs["V07"]["maintenance"] != true {
		t.Fatalf("V07 maintenance status = %v", vehs["V07"])
	}
	if vehs["V08"]["status"].(map[string]any)["kind"] != "none" {
		t.Fatalf("V08 none status = %v", vehs["V08"]["status"])
	}

	mustStatus := func(want string) {
		t.Helper()
		d := e.get("/api/admin/dispatch?date=2026-12-20")
		for _, rawV := range d["vehicles"].([]any) {
			vm := rawV.(map[string]any)
			if vm["vehicleId"] == "V08" {
				if got := vm["status"].(map[string]any)["kind"].(string); got != want {
					t.Fatalf("V08 status.kind = %q, want %q (status=%v)", got, want, vm["status"])
				}
				return
			}
		}
		t.Fatal("V08 missing")
	}

	st.Do(func(tx *store.Tx) error {
		s, enOdo, d := 100, 120, 20
		en := "2026-12-19T12:00:00+09:00"
		return tx.PutTrip(&domain.Trip{
			ID: "TP1", VehicleID: "V08", Kind: "corporate", PlateNo: "08가0008", Model: "스포티지",
			EmployeeID: "E01", Origin: "본사", Destination: "판교",
			StartedAt: "2026-12-19T11:00:00+09:00", EndedAt: &en, StartOdo: &s, EndOdo: &enOdo, DistanceKm: &d,
			Status: domain.TripCompleted,
		})
	})
	mustStatus("last_return")

	st.Do(func(tx *store.Tx) error {
		v, _ := tx.Vehicle("V08")
		v.Status = "maintenance"
		return tx.PutVehicle(v)
	})
	mustStatus("maintenance")

	st.Do(func(tx *store.Tx) error {
		s, enOdo, d := 120, 140, 20
		en := "2026-12-20T09:00:00+09:00"
		return tx.PutTrip(&domain.Trip{
			ID: "TP2", VehicleID: "V08", Kind: "corporate", PlateNo: "08가0008", Model: "스포티지",
			EmployeeID: "E01", Origin: "본사", Destination: "",
			StartedAt: "2026-12-20T08:00:00+09:00", EndedAt: &en, StartOdo: &s, EndOdo: &enOdo, DistanceKm: &d,
			Status: domain.TripCompleted,
		})
	})
	mustStatus("returned_untidy")

	st.Do(func(tx *store.Tx) error {
		s, enOdo, d := 140, 160, 20
		en := "2026-12-20T11:00:00+09:00"
		return tx.PutTrip(&domain.Trip{
			ID: "TP3", VehicleID: "V08", Kind: "corporate", PlateNo: "08가0008", Model: "스포티지",
			EmployeeID: "E01", Origin: "본사", Destination: "수원",
			StartedAt: "2026-12-20T10:00:00+09:00", EndedAt: &en, StartOdo: &s, EndOdo: &enOdo, DistanceKm: &d,
			Status: domain.TripCompleted,
		})
	})
	mustStatus("returned")

	st.Do(func(tx *store.Tx) error {
		s := 160
		return tx.PutTrip(&domain.Trip{
			ID: "TP4", VehicleID: "V08", Kind: "corporate", PlateNo: "08가0008", Model: "스포티지",
			EmployeeID: "E02", Origin: "본사", Destination: "대전",
			StartedAt: "2026-12-20T15:00:00+09:00", StartOdo: &s, ReturnDate: "2026-12-21",
			Status: domain.TripInUse,
		})
	})
	mustStatus("in_use")

	st.Do(func(tx *store.Tx) error {
		s := 150
		return tx.PutTrip(&domain.Trip{
			ID: "TP3B", VehicleID: "V08", Kind: "corporate", PlateNo: "08가0008", Model: "스포티지",
			EmployeeID: "E03", Origin: "본사", Destination: "용인",
			StartedAt: "2026-12-20T12:00:00+09:00", StartOdo: &s, ReturnDate: "2026-12-20",
			Status: domain.TripInUse,
		})
	})
	mustStatus("no_arrival")

	st.Do(func(tx *store.Tx) error {
		return tx.PutReservation(&domain.Reservation{
			ID: "RP8", VehicleID: "V08", EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
			StartAt: "2026-12-20T17:30:00+09:00", EndAt: "2026-12-20T19:30:00+09:00",
			Destination: "판교", Status: "active",
		})
	})
	mustStatus("not_started")

	st.Do(func(tx *store.Tx) error {
		tr, _ := tx.Trip("TP4")
		tr.ReturnDate = "2026-12-20"
		return tx.PutTrip(tr)
	})
	mustStatus("late")

	dpPrev := e.get("/api/admin/dispatch?date=2026-12-19")
	sumPrev := dpPrev["summary"].(map[string]any)
	if num(sumPrev["late"]) != 0 || num(sumPrev["returned"]) != 2 {
		t.Fatalf("non-today summary should count selected date's bars, got %v", sumPrev)
	}
	for _, rawV := range dpPrev["vehicles"].([]any) {
		vm := rawV.(map[string]any)
		if vm["vehicleId"] == "V01" && vm["status"].(map[string]any)["kind"] != "late" {
			t.Fatalf("non-today query must keep live status at now, got V01=%v", vm["status"])
		}
	}
}

// export preview sheets[].waiting (no closedCount/totalCount/ledgerState) + warnings (non-blocking), and demo scenario counts.
func TestExportPreviewWaitingAndSeedDemoCounts(t *testing.T) {
	checkDemoAt := func(seedNow, checkNow time.Time) {
		t.Helper()
		st, err := store.Open(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		defer st.Close()
		if _, err := st.SeedIfEmpty(false); err != nil {
			t.Fatal(err)
		}
		if err := st.SeedFleetIfMissing(); err != nil {
			t.Fatal(err)
		}
		srv := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
		ev := &env{t: t, now: seedNow, s: srv}
		srv.now = func() time.Time { return ev.now }
		ev.h = srv.Handler()
		if _, err := srv.SeedScenarios(seedNow); err != nil {
			t.Fatal(err)
		}
		ev.now = checkNow

		dayStr := checkNow.In(domain.KST).Format("2006-01-02")
		monthStr := checkNow.In(domain.KST).Format("2006-01")

		dp := ev.get("/api/admin/dispatch?date=" + dayStr)
		sum := dp["summary"].(map[string]any)
		if num(sum["late"]) != 2 {
			t.Fatalf("%s: expected 2 late bars, got summary=%v", dayStr, sum)
		}
		if num(sum["inUse"]) != 1 {
			t.Fatalf("%s: expected 1 multi-day in_use bar, got summary=%v", dayStr, sum)
		}
		if sc := num(sum["scheduled"]); sc < 3 || sc > 4 {
			t.Fatalf("%s: expected 3..4 scheduled bars, got %d (summary=%v)", dayStr, sc, sum)
		}
		if ret := num(sum["returned"]); ret < 2 || ret > 3 {
			t.Fatalf("%s: expected 2..3 returned bars, got %d (summary=%v)", dayStr, ret, sum)
		}

		lateWithRes, lateNoRes, untidyCount, gapCount := 0, 0, 0, 0
		for _, rawV := range dp["vehicles"].([]any) {
			vm := rawV.(map[string]any)
			gapCount += len(vm["gaps"].([]any))
			for _, rawB := range vm["bars"].([]any) {
				bm := rawB.(map[string]any)
				if bm["state"] == "late" {
					if bm["reservationId"] != nil {
						lateWithRes++
					} else {
						lateNoRes++
					}
				}
				if bm["state"] == "returned_untidy" {
					untidyCount++
				}
			}
		}
		if lateWithRes != 1 || lateNoRes != 1 {
			t.Fatalf("%s: expected 1 late with reservation and 1 without, got withRes=%d noRes=%d", dayStr, lateWithRes, lateNoRes)
		}
		if untidyCount < 1 {
			t.Fatalf("%s: expected at least 1 returned_untidy bar today, got %d", dayStr, untidyCount)
		}
		if gapCount != 1 {
			t.Fatalf("%s: expected 1 gap today, got %d", dayStr, gapCount)
		}

		lg := ev.get("/api/admin/ledger?month=" + monthStr)
		waitingByVeh := map[string]int{}
		doneCars := 0
		for _, rawV := range lg["vehicles"].([]any) {
			vm := rawV.(map[string]any)
			vid := vm["vehicleId"].(string)
			waitingByVeh[vid] = num(vm["waiting"])
			if vm["state"] == "done" {
				doneCars++
			}
		}
		if doneCars < 1 {
			t.Fatalf("%s: expected at least 1 done car (V04), got %d (ledger=%v)", monthStr, doneCars, lg)
		}

		pvAdmin := ev.get("/api/admin/export/preview?form=logbook&month=" + monthStr)
		pvTrips := ev.get("/api/trips/export/preview?form=logbook&month=" + monthStr)
		if !reflect.DeepEqual(pvAdmin, pvTrips) {
			t.Fatalf("admin vs trips export preview differed")
		}
		if _, hasClosed := pvAdmin["closedCount"]; hasClosed {
			t.Fatalf("export preview must not carry closedCount: %v", pvAdmin)
		}
		if _, hasTotal := pvAdmin["totalCount"]; hasTotal {
			t.Fatalf("export preview must not carry totalCount: %v", pvAdmin)
		}
		for _, rawSh := range pvAdmin["sheets"].([]any) {
			shm := rawSh.(map[string]any)
			if _, hasLS := shm["ledgerState"]; hasLS {
				t.Fatalf("sheet must not carry deleted ledgerState: %v", shm)
			}
			vid, _ := shm["vehicleId"].(string)
			wVal, hasWaiting := shm["waiting"]
			if vid == "" || !hasWaiting || num(wVal) != waitingByVeh[vid] {
				t.Fatalf("sheet vehicleId/waiting mismatch: sheet=%v wantWaiting=%d", shm, waitingByVeh[vid])
			}
		}
		warns := pvAdmin["warnings"].([]any)
		seenWarnCodes := map[string]bool{}
		for _, rawW := range warns {
			wm := rawW.(map[string]any)
			code, _ := wm["code"].(string)
			if wm["kind"] != "corporate" || num(wm["count"]) <= 0 {
				t.Fatalf("invalid logbook warning object: %v", wm)
			}
			seenWarnCodes[code] = true
		}
		for _, wantCode := range []string{"waiting", "no_destination", "gap"} {
			if !seenWarnCodes[wantCode] {
				t.Fatalf("%s: expected warning code %q in %v", monthStr, wantCode, warns)
			}
		}

		// /api/admin/export streams a valid xlsx response even with unconfirmed/waiting rows (never blocked).
		rec := ev.raw("GET", "/api/admin/export?form=logbook&month="+monthStr, nil)
		if rec.Code != 200 || rec.Body.Len() == 0 {
			t.Fatalf("GET /api/admin/export: code=%d len=%d", rec.Code, rec.Body.Len())
		}
	}

	checkDemoAt(
		time.Date(2026, 12, 21, 9, 40, 0, 0, domain.KST),
		time.Date(2026, 12, 21, 9, 40, 0, 0, domain.KST),
	)
	checkDemoAt(
		time.Date(2026, 4, 20, 9, 40, 0, 0, domain.KST),
		time.Date(2026, 4, 20, 9, 40, 0, 0, domain.KST),
	)
}
