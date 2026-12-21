package api

import (
	"net/url"
	"testing"

	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

func qEsc(s string) string { return url.QueryEscape(s) }

func optionByID(t *testing.T, body map[string]any, id string) map[string]any {
	t.Helper()
	list, _ := body["options"].([]any)
	for _, raw := range list {
		o := raw.(map[string]any)
		if o["vehicle"].(map[string]any)["id"] == id {
			return o
		}
	}
	return nil
}

// 새 예약의 쓸 수 있는 차 / 쓸 수 없는 차와 이유(운행 중 · 다른 예약 · 정비 중 · 검사 만료).
func TestReservationOptionsReasons(t *testing.T) {
	e := newEnv(t)
	// V01: 정비 중(검사 만료보다 먼저 보임), V04: 검사 기한(+31일) 지남
	if err := e.s.st.Do(func(tx *store.Tx) error {
		v, err := tx.Vehicle("V01")
		if err != nil || v == nil {
			t.Fatalf("V01: %v", err)
		}
		v.Status = "maintenance"
		return tx.PutVehicle(v)
	}); err != nil {
		t.Fatal(err)
	}
	if code, v := e.do("PATCH", "/api/vehicles/V04/fleet", map[string]any{"inspectionDueAt": "2026-10-01"}); code != 200 {
		t.Fatalf("fleet %d %v", code, v)
	}
	// V02: 정하린(E05)의 예약 R07(시드, 12/19 14:00~16:00)
	from, to := "2026-12-19T14:00:00+09:00", "2026-12-19T16:00:00+09:00"
	code, body := e.do("GET", "/api/reservations/options?from="+qEsc(from)+"&to="+qEsc(to)+"&employeeId=E06", nil)
	if code != 200 {
		t.Fatalf("options %d %v", code, body)
	}
	cases := map[string]string{"V02": optionReserved, "V01": optionMaintenance, "V03": optionInUse, "V04": optionInspectionExpired}
	for id, want := range cases {
		o := optionByID(t, body, id)
		if o == nil || o["available"] != false || o["reason"] != want {
			t.Errorf("%s: want %s, got %v", id, want, o)
		}
	}
	if o := optionByID(t, body, "V02"); o == nil || o["employeeName"] == "" {
		t.Errorf("reserved option must name the holder: %v", o)
	}
	if o := optionByID(t, body, "V03"); o == nil || o["employeeName"] == "" {
		t.Errorf("in_use option must name the driver: %v", o)
	}
	// 쓸 수 있는 차가 먼저, 개인차량은 없음
	list := body["options"].([]any)
	seenUnavailable := false
	for _, raw := range list {
		o := raw.(map[string]any)
		if o["vehicle"].(map[string]any)["kind"] != "corporate" {
			t.Errorf("personal car in options: %v", o)
		}
		if o["available"] == false {
			seenUnavailable = true
		} else if seenUnavailable {
			t.Errorf("available after unavailable: %v", o)
		}
	}
	if body["employeeConflict"] != nil {
		t.Errorf("E06 has no booking: %v", body["employeeConflict"])
	}
	// 같은 사람(E05)이 같은 시간에 다른 예약이 있으면 그 예약을 돌려준다
	_, mine := e.do("GET", "/api/reservations/options?from="+qEsc(from)+"&to="+qEsc(to)+"&employeeId=E05", nil)
	if c, _ := mine["employeeConflict"].(map[string]any); c == nil || c["vehicleId"] != "V02" {
		t.Errorf("employeeConflict for E05: %v", mine["employeeConflict"])
	}
	if code, _ := e.do("GET", "/api/reservations/options?from="+qEsc(to)+"&to="+qEsc(from), nil); code != 400 {
		t.Errorf("reversed range must be 400, got %d", code)
	}
}

// 예약의 방문 목적(purpose)은 만들 때와 바꿀 때 저장된다.
func TestReservationPurpose(t *testing.T) {
	e := newEnv(t)
	code, r := e.do("POST", "/api/reservations", map[string]any{"vehicleId": "V02", "employeeId": "E05", "startAt": "2026-12-23T09:00:00+09:00", "endAt": "2026-12-23T12:00:00+09:00", "destination": "평택 고객사", "purpose": " 고객 미팅 "})
	if code != 201 || r["purpose"] != "고객 미팅" {
		t.Fatalf("create %d %v", code, r)
	}
	id := r["id"].(string)
	code, r = e.do("PATCH", "/api/reservations/"+id, map[string]any{"employeeId": "E05", "purpose": "장비 시연"})
	if code != 200 || r["purpose"] != "장비 시연" || r["destination"] != "평택 고객사" {
		t.Fatalf("patch %d %v", code, r)
	}
	code, r = e.do("PATCH", "/api/reservations/"+id, map[string]any{"employeeId": "E05", "destination": "판교"})
	if code != 200 || r["purpose"] != "장비 시연" {
		t.Fatalf("patch without purpose keeps it: %d %v", code, r)
	}
}
