package api

import (
	"bytes"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/xuri/excelize/v2"
)

// 도착 2단계(어디): 출발지 · 경유지 · 사용 구분 · 방문 목적 · 프로젝트가 운행에 남고,
// 검토용 목록과 운행기록부 목적지 칸에 반영된다.
func TestEndWhereStep(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	_, a := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01"})
	id := a["id"].(string)
	e.now = e.now.Add(2 * time.Hour)
	if code, body := e.do("POST", "/api/trips/"+id+"/end", map[string]any{"employeeId": "E01", "endOdo": 40150, "usage": "weekend"}); code != 400 || body["field"] != "usage" {
		t.Fatalf("bad usage: %d %v", code, body)
	}
	code, tr := e.do("POST", "/api/trips/"+id+"/end", map[string]any{
		"employeeId": "E01", "endOdo": 40150, "destination": "오창 공장", "stops": []string{"청주 협력사"},
		"origin": "용인 본사", "usage": "commute", "purpose": "오창 출장", "projectCode": "PJ2611", "projectName": "오창 2공장 설비 점검",
	})
	if code != 200 || tr["origin"] != "용인 본사" || tr["usage"] != "commute" || tr["purpose"] != "오창 출장" ||
		tr["projectCode"] != "PJ2611" || tr["projectName"] != "오창 2공장 설비 점검" || fmt.Sprint(tr["stops"]) != "[청주 협력사]" {
		t.Fatalf("end: %d %v", code, tr)
	}

	// 검토용 목록: 방문 목적 칸, 출발지 · 들른 곳 · 용도
	rec := e.raw("GET", "/api/admin/export?form=review&month=2026-12&kind=corporate", nil)
	if rec.Code != 200 {
		t.Fatalf("review: %d %s", rec.Code, rec.Body.String())
	}
	f, err := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	rows, _ := f.GetRows("목록")
	col := map[string]int{}
	for _, r := range rows {
		for i, h := range r {
			if h == "방문 목적" || h == "출발지" || h == "들른 곳" || h == "용도" || h == "운행 ID" {
				col[h] = i
			}
		}
		if len(col) == 5 {
			break
		}
	}
	if len(col) != 5 {
		t.Fatalf("headers: %v", col)
	}
	found := false
	for _, r := range rows {
		if len(r) > col["운행 ID"] && r[col["운행 ID"]] == id {
			found = r[col["방문 목적"]] == "오창 출장" && r[col["출발지"]] == "용인 본사" && r[col["들른 곳"]] == "청주 협력사" && r[col["용도"]] == "출퇴근"
			if !found {
				t.Fatalf("row: %v", r)
			}
		}
	}
	if !found {
		t.Fatalf("trip %s not in review list", id)
	}

	// 운행기록부: 목적지 칸에 경유지 → 도착지, 출퇴근 표시
	rec = e.raw("GET", "/api/trips/export?form=logbook&from=2026-12-18&to=2026-12-18&vehicleId=V02", nil)
	lb, _ := excelize.OpenReader(bytes.NewReader(rec.Body.Bytes()))
	lrows, _ := lb.GetRows(lb.GetSheetList()[0])
	ok := false
	for _, r := range lrows {
		if len(r) > 9 && strings.Contains(r[9], "청주 협력사\n오창 공장") && strings.Contains(r[9], "(출퇴근)") {
			ok = true
		}
	}
	if !ok {
		t.Fatalf("logbook destination: %v", lrows)
	}
}

// 미입력 기록: 정리 항목으로 출발지 · 방문 목적 · 프로젝트를 채운다(보낸 칸만).
func TestOrganizeWhereFields(t *testing.T) {
	e := newEnv(t)
	e.now = time.Date(2026, 12, 18, 18, 0, 0, 0, domain.KST)
	_, a := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V02", "employeeId": "E01", "origin": "본사"})
	e.now = e.now.Add(time.Hour)
	_, a = e.do("POST", "/api/trips/"+a["id"].(string)+"/end", map[string]any{"employeeId": "E01", "endOdo": 40150})
	code, res := e.do("POST", "/api/trips/organize", map[string]any{"employeeId": "E01", "items": []any{
		map[string]any{"tripId": a["id"], "destination": "협력사", "purpose": "협력사 방문", "projectCode": "PJ1", "projectName": "설비"},
	}})
	r := res["results"].([]any)[0].(map[string]any)
	tr, _ := r["trip"].(map[string]any)
	if code != 200 || r["ok"] != true || tr["purpose"] != "협력사 방문" || tr["projectCode"] != "PJ1" || tr["origin"] != "본사" || tr["usage"] != "general" {
		t.Fatalf("organize: %d %v", code, res)
	}
	edits := fmt.Sprint(tr["edits"])
	if !strings.Contains(edits, "purpose") || !strings.Contains(edits, "project") {
		t.Fatalf("edit history: %v", edits)
	}
	_, res = e.do("POST", "/api/trips/organize", map[string]any{"employeeId": "E01", "items": []any{
		map[string]any{"tripId": a["id"], "usage": "x"},
	}})
	if r := res["results"].([]any)[0].(map[string]any); r["ok"] != false || r["error"].(map[string]any)["field"] != "usage" {
		t.Fatalf("bad usage: %v", res)
	}
}
