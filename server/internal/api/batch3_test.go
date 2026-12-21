package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"math"
	"mime/multipart"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/fleet"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

func day(y, m, d int) time.Time { return time.Date(y, time.Month(m), d, 0, 0, 0, 0, domain.KST) }

func TestBusinessDays(t *testing.T) {
	// 2026-12-01 is a Tuesday; Dec 1–19 has 14 weekdays.
	if got := BusinessDays(day(2026, 12, 1), day(2026, 12, 19)); got != 14 {
		t.Fatalf("business days = %d", got)
	}
	if got := BusinessDays(day(2026, 12, 19), day(2026, 12, 20)); got != 0 {
		t.Fatalf("weekend = %d", got)
	}
}

func TestComputeStats(t *testing.T) {
	ip := func(v int) *int { return &v }
	fp := func(v float64) *float64 { return &v }
	sp := func(v string) *string { return &v }
	vehicles := map[string]domain.Vehicle{
		"V1": {ID: "V1", PlateNo: "12가3456", Model: "K5", Kind: "corporate"},
		"V2": {ID: "V2", PlateNo: "34나5678", Model: "카니발", Kind: "corporate"},
		"P1": {ID: "P1", PlateNo: "56다7890", Model: "아반떼", Kind: "personal"},
	}
	employees := map[string]domain.Employee{
		"E1": {ID: "E1", Name: "가", Department: "영업"},
		"E2": {ID: "E2", Name: "나", Department: "개발"},
	}
	trip := func(id, v, kind, emp, at string, start, end int) domain.Trip {
		d := end - start
		return domain.Trip{ID: id, VehicleID: v, Kind: kind, EmployeeID: emp, StartedAt: at, EndedAt: sp(at),
			StartOdo: ip(start), EndOdo: ip(end), DistanceKm: &d, Status: domain.TripCompleted, Usage: "general", ReviewStatus: "unconfirmed", Level: "ok"}
	}
	t1 := trip("T1", "V1", "corporate", "E1", "2026-12-01T09:00:00+09:00", 1000, 1100)
	t1.Fuel = &domain.Fuel{Liters: fp(30.5), Amount: ip(50000), Card: "corporate"}
	t1.TollCost, t1.ParkingCost = 3000, 2000
	t1.ReviewStatus = "confirmed"
	t2 := trip("T2", "V1", "corporate", "E1", "2026-12-01T15:00:00+09:00", 1100, 1150) // same day
	t2.Usage = "commute"
	t3 := trip("T3", "V1", "corporate", "E2", "2026-12-03T09:00:00+09:00", 1170, 1220) // 20km gap
	t3.Checks = []domain.TripCheck{{Code: "ODO_GAP", Level: "check"}}
	t3.Level = "check"
	t3.Fuel = &domain.Fuel{Liters: fp(10), Amount: ip(17000), Card: "personal"}
	t4 := trip("T4", "P1", "personal", "E2", "2026-12-02T09:00:00+09:00", 500, 600)
	t4.Level = "mismatch"
	t4.ParkingCost = 1000
	cancelled := trip("T5", "V2", "corporate", "E1", "2026-12-02T09:00:00+09:00", 0, 900)
	cancelled.Status = domain.TripCancelled
	open := domain.Trip{ID: "T6", VehicleID: "V2", Kind: "corporate", EmployeeID: "E1", StartedAt: "2026-12-04T09:00:00+09:00", StartOdo: ip(10), Status: domain.TripInUse}
	outside := trip("T7", "V2", "corporate", "E1", "2026-11-30T09:00:00+09:00", 0, 50)
	trips := []domain.Trip{t1, t2, t3, t4, cancelled, open, outside}

	q := statsQuery{From: day(2026, 12, 1), To: day(2026, 12, 4)} // Tue–Fri: 4 business days
	st := computeStats(trips, vehicles, employees, domain.AdminSettings{FuelRatePerKm: 190}, q)

	if st.Period.BusinessDays != 4 || st.Period.From != "2026-12-01" || st.Period.To != "2026-12-04" {
		t.Errorf("period %+v", st.Period)
	}
	s := st.Summary
	if s.Trips != 4 || s.DistanceKm != 300 || s.FuelLiters != 40.5 || s.FuelAmount != 67000 {
		t.Errorf("summary totals %+v", s)
	}
	if s.CheckCount != 1 || s.MismatchCount != 1 || s.Unconfirmed != 2 || s.GapCount != 1 || s.GapKm != 20 {
		t.Errorf("summary counts %+v", s)
	}
	byID := map[string]*statsVehicle{}
	for _, v := range st.Vehicles {
		byID[v.VehicleID] = v
	}
	v1 := byID["V1"]
	if v1 == nil || v1.Trips != 3 || v1.DistanceKm != 200 || v1.CommuteKm != 50 || v1.BusinessRatio != 1 || v1.CommuteRatio != 0.25 {
		t.Fatalf("V1 distance %+v", v1)
	}
	if v1.ActiveDays != 2 || v1.Utilization != 0.5 {
		t.Errorf("V1 utilization %+v", v1)
	}
	if v1.FuelByCard.Corporate != 50000 || v1.FuelByCard.Personal != 17000 || v1.FuelCost != 67000 || v1.TotalCost != 72000 || v1.GapCount != 1 {
		t.Errorf("V1 cost %+v", v1)
	}
	// V2 has no completed trip in range but is listed with zeros.
	if v2 := byID["V2"]; v2 == nil || v2.Trips != 0 || v2.Utilization != 0 {
		t.Errorf("V2 %+v", v2)
	}
	// Personal car: fuel cost = km × 190.
	if p1 := byID["P1"]; p1 == nil || p1.FuelCost != 19000 || p1.TotalCost != 20000 || p1.MismatchCount != 1 {
		t.Errorf("P1 %+v", p1)
	}
	if st.Vehicles[0].VehicleID != "V1" {
		t.Errorf("vehicles not sorted by distance: %s first", st.Vehicles[0].VehicleID)
	}
	if st.FuelByCard.Corporate.Count != 1 || st.FuelByCard.Corporate.Amount != 50000 || st.FuelByCard.Personal.Liters != 10 {
		t.Errorf("fuelByCard %+v", st.FuelByCard)
	}
	emp := map[string]statsEmployee{}
	for _, e := range st.Employees {
		emp[e.EmployeeID] = e
	}
	if emp["E1"].Trips != 2 || emp["E1"].DistanceKm != 150 || emp["E1"].TotalCost != 55000 {
		t.Errorf("E1 %+v", emp["E1"])
	}
	if emp["E2"].Trips != 2 || emp["E2"].DistanceKm != 150 || emp["E2"].TotalCost != 17000+20000 {
		t.Errorf("E2 %+v", emp["E2"])
	}
	if len(st.Departments) != 2 {
		t.Errorf("departments %+v", st.Departments)
	}

	// Filters.
	pq := q
	pq.Kind = "personal"
	if ps := computeStats(trips, vehicles, employees, domain.AdminSettings{FuelRatePerKm: 190}, pq); ps.Summary.Trips != 1 || len(ps.Vehicles) != 1 {
		t.Errorf("kind filter %+v", ps.Summary)
	}
	vq := q
	vq.VehicleID = "V1"
	if vs := computeStats(trips, vehicles, employees, domain.AdminSettings{FuelRatePerKm: 190}, vq); vs.Summary.Trips != 3 || len(vs.Vehicles) != 1 {
		t.Errorf("vehicle filter %+v", vs.Summary)
	}
}

func TestStatsEndpoint(t *testing.T) {
	e := newEnv(t)
	code, out := e.do("GET", "/api/stats?from=2026-12-01&to=2026-12-19", nil)
	if code != 200 {
		t.Fatalf("stats %d %v", code, out)
	}
	sum := out["summary"].(map[string]any)
	if sum["trips"].(float64) < 5 || sum["distanceKm"].(float64) <= 0 {
		t.Errorf("summary %v", sum)
	}
	if out["period"].(map[string]any)["businessDays"].(float64) != 14 {
		t.Errorf("period %v", out["period"])
	}
	if code, _ := e.do("GET", "/api/stats?kind=truck", nil); code != 400 {
		t.Errorf("bad kind %d", code)
	}
}

func TestEditableTimes(t *testing.T) {
	e := newEnv(t) // now 2026-12-19 13:00
	start := map[string]any{"vehicleId": "V04", "employeeId": "E02", "startOdo": 8105, "manualReason": "사진 없음"}

	start["startedAt"] = "2026-12-19T13:30:00+09:00"
	if code, out := e.do("POST", "/api/trips/start", start); code != 400 || out["code"] != "TIME_IN_FUTURE" || out["field"] != "startedAt" {
		t.Fatalf("future start: %d %v", code, out)
	}
	start["startedAt"] = "2026-12-19T03:00:00Z" // 12:00 KST
	code, trip := e.do("POST", "/api/trips/start", start)
	if code != 200 || trip["startedAt"] != "2026-12-19T12:00:00+09:00" {
		t.Fatalf("edited start: %d %v", code, trip)
	}
	id := trip["id"].(string)
	end := map[string]any{"employeeId": "E02", "endOdo": 8120, "endPhotoMissingReason": "깜빡함", "endedAt": "2026-12-19T11:59:00+09:00"}
	if code, out := e.do("POST", "/api/trips/"+id+"/end", end); code != 400 || out["code"] != "TIME_REVERSED" || out["field"] != "endedAt" {
		t.Fatalf("reversed end: %d %v", code, out)
	}
	end["endedAt"] = "2026-12-19T12:40:00+09:00"
	end["tripType"], end["memo"], end["expenseAccount"] = "외근", "고객사 미팅", "(판)여비교통비"
	end["fuel"] = map[string]any{"receiptPhotoId": "NOPE"}
	if code, out := e.do("POST", "/api/trips/"+id+"/end", end); code != 400 || out["field"] != "fuel.receiptPhotoId" {
		t.Fatalf("missing receipt: %d %v", code, out)
	}
	rid := uploadReceipt(t, e)
	end["fuel"] = map[string]any{"liters": 20.0, "amount": 34000, "card": "corporate", "receiptPhotoId": rid}
	code, trip = e.do("POST", "/api/trips/"+id+"/end", end)
	if code != 200 || trip["endedAt"] != "2026-12-19T12:40:00+09:00" || trip["memo"] != "고객사 미팅" || trip["expenseAccount"] != "(판)여비교통비" {
		t.Fatalf("end: %d %v", code, trip)
	}
	fuel := trip["fuel"].(map[string]any)
	if fuel["receiptPhotoId"] != rid || fuel["receiptUrl"] != "/api/photos/"+rid {
		t.Errorf("fuel %v", fuel)
	}
}

func uploadReceipt(t *testing.T, e *env) string {
	var pic bytes.Buffer
	png.Encode(&pic, image.NewRGBA(image.Rect(0, 0, 4, 4)))
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	fw, _ := mw.CreateFormFile("photo", "receipt.png")
	fw.Write(pic.Bytes())
	mw.WriteField("side", "receipt")
	mw.Close()
	req := httptest.NewRequest("POST", "/api/photos", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	var out map[string]string
	json.Unmarshal(rec.Body.Bytes(), &out)
	if rec.Code != 200 || out["photoId"] == "" || out["url"] != "/api/photos/"+out["photoId"] {
		t.Fatalf("receipt upload: %d %s", rec.Code, rec.Body.String())
	}
	return out["photoId"]
}

func TestPersonalVehicle(t *testing.T) {
	e := newEnv(t)
	for _, bad := range []string{"12가345", "ABC1234", "가12가3456", ""} {
		if code, out := e.do("POST", "/api/vehicles/personal", map[string]any{"employeeId": "E01", "plateNo": bad, "model": "아반떼"}); code != 400 || out["code"] != "PLATE_INVALID" {
			t.Errorf("plate %q: %d %v", bad, code, out)
		}
	}
	code, v := e.do("POST", "/api/vehicles/personal", map[string]any{"employeeId": "E01", "plateNo": "서울 12가 3456", "model": "아반떼"})
	if code != 200 || v["kind"] != "personal" || v["ownerEmployeeId"] != "E01" || v["plateNo"] != "서울12가3456" {
		t.Fatalf("create personal: %d %v", code, v)
	}
	if code, out := e.do("POST", "/api/vehicles/personal", map[string]any{"employeeId": "E02", "plateNo": "서울12가3456", "model": "K3"}); code != 409 || out["code"] != "PLATE_EXISTS" {
		t.Errorf("duplicate: %d %v", code, out)
	}
	if code, out := e.do("POST", "/api/vehicles/personal", map[string]any{"employeeId": "E01", "plateNo": "123가4567", "model": "K3"}); code != 200 {
		t.Errorf("3-digit plate: %d %v", code, out)
	}
	req := httptest.NewRequest("GET", "/api/vehicles?ownerEmployeeId=E01", nil)
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	var list []map[string]any
	json.Unmarshal(rec.Body.Bytes(), &list)
	for _, x := range list {
		if x["ownerEmployeeId"] != "E01" {
			t.Errorf("owner filter leaked %v", x["id"])
		}
	}
	if len(list) < 2 {
		t.Errorf("owner filter: %d", len(list))
	}
}

func TestFleetAndMaintenance(t *testing.T) {
	e := newEnv(t)
	// Seeded alerts: V01 inspection overdue (fine), V02 oil soon, V04 insurance D-20.
	req := httptest.NewRequest("GET", "/api/maintenance/alerts", nil)
	rec := httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	var alerts []map[string]any
	json.Unmarshal(rec.Body.Bytes(), &alerts)
	found := map[string]map[string]any{}
	for _, a := range alerts {
		found[a["vehicleId"].(string)+"/"+a["item"].(string)] = a
		if a["vehicleId"] == "V05" || a["vehicleId"] == "V06" {
			t.Errorf("personal car alert %v", a)
		}
	}
	if a := found["V01/정기검사"]; a == nil || a["level"] != "mismatch" || a["fineEstimate"].(float64) != 40000 {
		t.Errorf("V01 inspection %v", a)
	}
	if a := found["V02/엔진오일·필터"]; a == nil || a["level"] != "check" {
		t.Errorf("V02 oil %v", a)
	}
	if a := found["V04/의무보험"]; a == nil || a["level"] != "check" || a["remainingDays"].(float64) != 20 {
		t.Errorf("V04 insurance %v", a)
	}
	if len(alerts) != 3 {
		t.Errorf("want exactly 3 demo alerts, got %d: %v", len(alerts), alerts)
	}
	if alerts[0]["level"] != "mismatch" {
		t.Errorf("not sorted: %v", alerts[0])
	}

	// Recording the inspection clears the V01 alert.
	code, m := e.do("POST", "/api/vehicles/V01/maintenance", map[string]any{"date": "2026-12-19", "odo": 25143, "item": "정기검사", "cost": 45000, "vendor": "검사소", "employeeId": "E06"})
	if code != 201 || m["id"] == "" {
		t.Fatalf("create record %d %v", code, m)
	}
	if code, out := e.do("POST", "/api/vehicles/V01/maintenance", map[string]any{"item": "세차"}); code != 400 || out["field"] != "item" {
		t.Errorf("bad item %d %v", code, out)
	}
	_, after := e.do("GET", "/api/maintenance/alerts?vehicleId=V01", nil)
	_ = after
	req = httptest.NewRequest("GET", "/api/maintenance/alerts?vehicleId=V01", nil)
	rec = httptest.NewRecorder()
	e.h.ServeHTTP(rec, req)
	var v01 []map[string]any
	json.Unmarshal(rec.Body.Bytes(), &v01)
	if len(v01) != 0 {
		t.Errorf("V01 alerts after inspection: %v", v01)
	}
	if code, _ := e.do("DELETE", "/api/maintenance/"+m["id"].(string), nil); code != 204 {
		t.Errorf("delete %d", code)
	}
	if code, _ := e.do("DELETE", "/api/maintenance/"+m["id"].(string), nil); code != 404 {
		t.Errorf("delete again %d", code)
	}

	// Fleet PATCH: partial update, null clears.
	code, v := e.do("PATCH", "/api/vehicles/V03/fleet", map[string]any{"insuranceDueAt": "2026-12-25", "turbo": true, "ownership": "lease"})
	if code != 200 || v["insuranceDueAt"] != "2026-12-25" || v["turbo"] != true || v["ownership"] != "lease" || v["harshUse"] != true || v["registeredAt"] != "2024-05-20" {
		t.Fatalf("patch fleet %d %v", code, v)
	}
	code, v = e.do("PATCH", "/api/vehicles/V03/fleet", map[string]any{"insuranceDueAt": nil, "harshUse": false})
	if code != 200 || v["insuranceDueAt"] != nil || v["harshUse"] != false {
		t.Errorf("clear %d %v", code, v)
	}
	if code, _ := e.do("PATCH", "/api/vehicles/V03/fleet", map[string]any{"ownership": "borrowed"}); code != 400 {
		t.Errorf("bad ownership %d", code)
	}
	if code, _ := e.do("PATCH", "/api/vehicles/V03/fleet", map[string]any{"registeredAt": "2024/05/20"}); code != 400 {
		t.Errorf("bad date %d", code)
	}
	code, list := e.do("GET", "/api/vehicles/V02/maintenance", nil)
	_ = list
	if code != 200 {
		t.Errorf("list maintenance %d", code)
	}
}

// Odometer-trend dueDateEstimate: a date appears once the car has 3 recent
// trips (and the item's own date limit is later), and the alert is otherwise
// unchanged.
func TestAlertDueDateEstimate(t *testing.T) {
	e := newEnv(t)
	alerts := func() []map[string]any {
		var out []map[string]any
		json.Unmarshal(e.raw("GET", "/api/maintenance/alerts", nil).Body.Bytes(), &out)
		return out
	}
	var pick map[string]any
	for _, a := range alerts() {
		if a["kind"] == "consumable" && num(a["remainingKm"]) > 0 && a["dueDateEstimate"] == nil && pick == nil {
			pick = a
		}
	}
	if pick == nil {
		t.Fatal("fixtures have no consumable alert with km left and no estimate")
	}
	car := pick["vehicleId"].(string)
	// 3 trips of 3,000 km in the last 30 days: 100 km a day.
	err := e.s.st.Do(func(tx *store.Tx) error {
		for k := 0; k < 3; k++ {
			end := domain.FormatTime(e.now.AddDate(0, 0, -10*(k+1)))
			tr := domain.Trip{ID: fmt.Sprintf("TP%d", k), VehicleID: car, Kind: "corporate", StartedAt: end, EndedAt: &end,
				Status: domain.TripCompleted, StartOdo: domain.Ptr(1000), EndOdo: domain.Ptr(4000),
				Checks: []domain.TripCheck{}, Stops: []string{}, Fuels: []domain.Fuel{}}
			if err := tx.PutTrip(&tr); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	var wd *world
	if err := e.s.st.Do(func(tx *store.Tx) error {
		var err error
		wd, err = loadWorldAt(tx, e.now)
		return err
	}); err != nil {
		t.Fatal(err)
	}
	pace, ok := fleet.DailyKm(car, wd.trips, e.now)
	if !ok {
		t.Fatal("no pace after 3 trips")
	}
	want := e.now.AddDate(0, 0, int(math.Ceil(float64(num(pick["remainingKm"]))/pace))).Format("2006-01-02")
	for _, a := range alerts() {
		if a["vehicleId"] != car || a["item"] != pick["item"] {
			continue
		}
		got, _ := a["dueDateEstimate"].(string)
		if got != want {
			t.Fatalf("estimate %q, want %q (pace %.1f) %v", got, want, pace, a)
		}
		delete(a, "dueDateEstimate")
		if fmt.Sprint(a) != fmt.Sprint(pick) {
			t.Fatalf("alert changed:\n%v\n%v", a, pick)
		}
		return
	}
	t.Fatal("alert gone")
}
