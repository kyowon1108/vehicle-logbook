package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/erp"
	"github.com/kyowon1108/breakhackathon/server/internal/seed"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

var worksiteNow = time.Date(2026, 12, 21, 10, 27, 0, 0, domain.KST)

// worksiteEnv: a fresh store with only the worksite demo data (ERP off
// unless ec is given; ERP is synced first like main does).
func worksiteEnv(t *testing.T, now time.Time, ec *erp.Client) *env {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	e := &env{t: t, now: now}
	s := New(st, ai.Mock{}, ec, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	s.now = func() time.Time { return e.now }
	t.Cleanup(s.WaitReadings)
	s.SyncERP(t.Context())
	ok, err := s.SeedWorksite(now)
	if err != nil || !ok {
		t.Fatalf("seed worksite: %v %v", ok, err)
	}
	if again, err := s.SeedWorksite(now); err != nil || again {
		t.Fatalf("second seed should do nothing: %v %v", again, err)
	}
	e.h, e.s = s.Handler(), s
	return e
}

func (e *env) storedTrips() []domain.Trip {
	var out []domain.Trip
	e.s.st.Do(func(tx *store.Tx) error {
		var err error
		out, err = tx.Trips()
		return err
	})
	return out
}

// noDoubleDriving: one person never has two trips or active reservations at
// the same time (a trip not returned counts until its planned return).
func noDoubleDriving(t *testing.T, e *env) {
	t.Helper()
	type span struct {
		who, id string
		s, end  time.Time
	}
	var spans []span
	var res []domain.Reservation
	e.s.st.Do(func(tx *store.Tx) error {
		var err error
		res, err = tx.Reservations()
		return err
	})
	resEnd := map[string]string{}
	for _, r := range res {
		resEnd[r.ID] = r.EndAt
		if r.Status == "active" {
			spans = append(spans, span{r.EmployeeID, r.ID, domain.MustTime(r.StartAt), domain.MustTime(r.EndAt)})
		}
	}
	for _, tr := range e.storedTrips() {
		end := ""
		switch {
		case tr.EndedAt != nil:
			end = *tr.EndedAt
		case tr.ReservationID != nil && resEnd[*tr.ReservationID] != "":
			end = resEnd[*tr.ReservationID]
		default:
			end = tr.ReturnDate + "T18:00:00+09:00"
		}
		spans = append(spans, span{tr.EmployeeID, tr.ID, domain.MustTime(tr.StartedAt), domain.MustTime(end)})
	}
	for i, a := range spans {
		for _, b := range spans[i+1:] {
			if a.who == b.who && a.s.Before(b.end) && b.s.Before(a.end) {
				t.Errorf("%s drives %s and %s at the same time", a.who, a.id, b.id)
			}
		}
	}
}

func dispatchRow(t *testing.T, out map[string]any, plate string) map[string]any {
	t.Helper()
	for _, v := range out["vehicles"].([]any) {
		row := v.(map[string]any)
		if row["plateNo"] == plate {
			return row
		}
	}
	t.Fatalf("no dispatch row %s", plate)
	return nil
}

func TestWorksiteSeedMatchesMockup(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	code, out := e.do("GET", "/api/admin/dispatch?date=2026-12-21", nil)
	if code != 200 {
		t.Fatalf("dispatch %d %v", code, out)
	}
	sum := out["summary"].(map[string]any)
	if sum["late"] != 2.0 || sum["notStarted"] != 1.0 || sum["inUse"] != 1.0 {
		t.Fatalf("summary %v", sum)
	}
	if n := len(out["vehicles"].([]any)); n != 10 {
		t.Fatalf("corporate cars %d, want 10", n)
	}
	grandeur := dispatchRow(t, out, "11허1211")["status"].(map[string]any)
	if grandeur["kind"] != "maintenance" || grandeur["at"] != "2026-12-22" {
		t.Fatalf("그랜저 %v", grandeur)
	}
	k5 := dispatchRow(t, out, "12가3456")
	if la, _ := k5["legalAlert"].(map[string]any); la == nil || la["level"] != "overdue" {
		t.Fatalf("K5 legal %v", k5["legalAlert"])
	}
	ray := dispatchRow(t, out, "12허1212")["status"].(map[string]any)
	if ray["kind"] != "not_started" || ray["employeeName"] != "박민재" {
		t.Fatalf("레이 %v", ray)
	}
	late := map[string]bool{}
	for _, p := range []string{"56다7890", "10허1210"} {
		st := dispatchRow(t, out, p)["status"].(map[string]any)
		late[p] = st["kind"] == "late"
	}
	if !late["56다7890"] || !late["10허1210"] {
		t.Fatalf("late %v", late)
	}
	if st := dispatchRow(t, out, "09허1209")["status"].(map[string]any); st["kind"] != "in_use" || st["employeeName"] != "이수아" {
		t.Fatalf("카니발 09허1209 %v", st)
	}

	// 운행 기록 확인 대기: 끝난 법인 운행 중 check·mismatch이고 확인 전인 7건(목업 a2의 8건 중 반납 안 한
	// 아이오닉 5를 뺀 것). 서버 overview는 반납 예정이 지난 열린 운행(아이오닉 5·스타리아)도 세어 9건.
	var flagged []string
	for _, tr := range e.storedTrips() {
		if tr.Kind == "corporate" && tr.EndedAt != nil && tr.Level != "ok" && tr.ReviewStatus != "confirmed" {
			flagged = append(flagged, tr.ID)
		}
	}
	sort.Strings(flagged)
	if got := strings.Join(flagged, ","); got != "T109,T1206,T206,T407,T705,T807,T902" {
		t.Fatalf("flagged %s", got)
	}
	code, ov := e.do("GET", "/api/admin/overview?month=2026-12", nil)
	if code != 200 {
		t.Fatalf("overview %d %v", code, ov)
	}
	if w := ov["review"].(map[string]any)["waiting"]; w != 7.0 { // finished trips only, same as the web
		t.Fatalf("overview waiting %v", w)
	}
	for _, tr := range e.storedTrips() {
		if tr.Kind == "personal" && tr.Level != "ok" {
			t.Errorf("personal %s flagged %v", tr.ID, tr.Checks)
		}
	}

	// 카니발 34나5678 장부: 기록 없는 구간 43km
	code, led := e.do("GET", "/api/admin/ledger/V02?month=2026-12", nil)
	if code != 200 {
		t.Fatalf("ledger %d %v", code, led)
	}
	if s := led["summary"].(map[string]any); s["gapKm"] != 43.0 {
		t.Fatalf("ledger summary %v", s)
	}

	// 차별 누적 주행거리가 이어지고(12.18 카니발만 일부러 14km 적게), 같은 사람이 두 차를 동시에 타지 않는다.
	byCar := map[string][]domain.Trip{}
	for _, tr := range e.storedTrips() {
		byCar[tr.VehicleID] = append(byCar[tr.VehicleID], tr)
	}
	for vid, ts := range byCar {
		sort.Slice(ts, func(i, j int) bool { return ts[i].StartedAt < ts[j].StartedAt })
		for i := 1; i < len(ts); i++ {
			a, b := ts[i-1], ts[i]
			if a.EndOdo == nil {
				t.Errorf("%s: open %s before %s", vid, a.ID, b.ID)
				continue
			}
			if *b.StartOdo < *a.EndOdo && b.ID != "T206" {
				t.Errorf("%s: %s starts below %s", vid, b.ID, a.ID)
			}
		}
	}
	noDoubleDriving(t, e)

	// 이수아의 담당자 요청(12.15 쏘나타)과 주유 시각
	code, rr := e.do("GET", "/api/record-requests?employeeId=E03", nil)
	if code != 200 || len(rr["requests"].([]any)) != 1 {
		t.Fatalf("E03 requests %d %v", code, rr)
	}
	code, tr := e.do("GET", "/api/admin/trips/T206", nil)
	if code != 200 {
		t.Fatalf("T206 %d", code)
	}
	if f := tr["fuels"].([]any)[0].(map[string]any); f["at"] != "2026-12-18T13:05:00+09:00" {
		t.Fatalf("T206 fuel %v", f)
	}
}

// Opened another day and hour, the situations stay (dates move with today).
func TestWorksiteShiftKeepsToday(t *testing.T) {
	now := time.Date(2027, 1, 5, 13, 50, 0, 0, domain.KST)
	days, off := seed.WorksiteShift(now)
	if days != 15 || off != 3*time.Hour+30*time.Minute {
		t.Fatalf("shift %d %v", days, off)
	}
	e := worksiteEnv(t, now, nil)
	code, out := e.do("GET", "/api/admin/dispatch?date=2027-01-05", nil)
	if code != 200 {
		t.Fatalf("dispatch %d", code)
	}
	sum := out["summary"].(map[string]any)
	if sum["late"] != 2.0 || sum["notStarted"] != 1.0 || sum["inUse"] != 1.0 {
		t.Fatalf("summary %v", sum)
	}
	if got := dispatchRow(t, out, "11허1211")["status"].(map[string]any)["at"]; got != "2027-01-06" {
		t.Fatalf("maintenance until %v", got)
	}
	if _, off := seed.WorksiteShift(time.Date(2026, 12, 21, 6, 0, 0, 0, domain.KST)); off != -3*time.Hour {
		t.Fatalf("early offset %v", off)
	}
	if _, off := seed.WorksiteShift(time.Date(2026, 12, 21, 23, 0, 0, 0, domain.KST)); off != 4*time.Hour {
		t.Fatalf("late offset %v", off)
	}
}

// fakeWorksiteERP: made-up org chart and cars (test-only names).
func fakeWorksiteERP(t *testing.T, carsJSON string) *httptest.Server {
	org := `[{"DeptSeq":1,"UppDeptSeq":0,"DeptName":"회사","employees":[],"children":[
	  {"DeptSeq":20,"UppDeptSeq":1,"DeptName":"영업본부","employees":[],"children":[
	    {"DeptSeq":21,"UppDeptSeq":20,"DeptName":"영업1팀","employees":[{"EmpName":"갑일"},{"EmpName":"갑이"}],"children":[]},
	    {"DeptSeq":22,"UppDeptSeq":20,"DeptName":"영업2팀","employees":[{"EmpName":"을일"}],"children":[]}]},
	  {"DeptSeq":30,"UppDeptSeq":1,"DeptName":"기술본부","employees":[],"children":[
	    {"DeptSeq":31,"UppDeptSeq":30,"DeptName":"기술지원팀","employees":[{"EmpName":"병일"}],"children":[]},
	    {"DeptSeq":32,"UppDeptSeq":30,"DeptName":"품질관리팀","employees":[{"EmpName":"정일"}],"children":[]}]},
	  {"DeptSeq":40,"UppDeptSeq":1,"DeptName":"부설연구소","employees":[{"EmpName":"무일"}],"children":[]},
	  {"DeptSeq":50,"UppDeptSeq":1,"DeptName":"경영지원팀","employees":[{"EmpName":"기일"},{"EmpName":"기이"}],"children":[]},
	  {"DeptSeq":60,"UppDeptSeq":1,"DeptName":"생산팀","employees":[{"EmpName":"경일"},{"EmpName":"경이"}],"children":[]}]}]`
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/vehicles":
			w.Write([]byte(carsJSON))
		case "/org-chart":
			w.Write([]byte(org))
		default:
			http.NotFound(w, r)
		}
	}))
}

const worksiteERPCars = `[
 {"no":1,"plate_number":"101가1001","manufacturer":"기아","model":"카니발","vehicle_type":"승합","status":"운행 중","note":null},
 {"no":2,"plate_number":"102가1002","manufacturer":"현대","model":"쏘나타","vehicle_type":"승용","status":"운행 중","note":null},
 {"no":3,"plate_number":"103가1003","manufacturer":"기아","model":"K5","vehicle_type":"승용","status":"운행 중","note":null},
 {"no":4,"plate_number":"104가1004","manufacturer":"현대","model":"포터2","vehicle_type":"화물","status":"운행 중","note":null},
 {"no":5,"plate_number":"105가1005","manufacturer":"기아","model":"레이","vehicle_type":"경차","status":"운행 중","note":null},
 {"no":6,"plate_number":"106가1006","manufacturer":"현대","model":"그랜저","vehicle_type":"승용","status":"매각","note":null},
 {"no":7,"plate_number":"107가1007","manufacturer":"현대","model":"아반떼","vehicle_type":"승용","status":"운행 중","note":null},
 {"no":8,"plate_number":"108가1008","manufacturer":"기아","model":"카니발","vehicle_type":"승합","status":"운행 중","note":null},
 {"no":9,"plate_number":"109가1009","manufacturer":"현대","model":"스타렉스","vehicle_type":"승합","status":"운행 중","note":null},
 {"no":10,"plate_number":"110가1010","manufacturer":"현대","model":"그랜저","vehicle_type":"승용","status":"운행 중","note":null},
 {"no":11,"plate_number":"111가1011","manufacturer":"현대","model":"투싼","vehicle_type":"SUV","status":"운행 중","note":null},
 {"no":12,"plate_number":"112가1012","manufacturer":"기아","model":"모닝","vehicle_type":"경차","status":"운행 중","note":null}]`

func TestWorksiteSeedOnERP(t *testing.T) {
	fs := fakeWorksiteERP(t, worksiteERPCars)
	defer fs.Close()
	run := func() (*env, map[string]string) {
		e := worksiteEnv(t, worksiteNow, erp.New(fs.URL, "k", t.TempDir()))
		got := map[string]string{}
		for _, tr := range e.storedTrips() {
			got[tr.ID] = tr.EmployeeID + "|" + tr.EmployeeName + "|" + tr.VehicleID + "|" + tr.PlateNo
		}
		return e, got
	}
	e, first := run()
	_, second := run()
	if fmt.Sprint(first) != fmt.Sprint(second) {
		t.Fatalf("mapping differs between runs:\n%v\n%v", first, second)
	}

	var emps []domain.Employee
	var cars []domain.Vehicle
	e.s.st.Do(func(tx *store.Tx) error {
		emps, _ = tx.Employees()
		cars, _ = tx.Vehicles()
		return nil
	})
	empByID := map[string]domain.Employee{}
	for _, x := range emps {
		empByID[x.ID] = x
		if strings.HasPrefix(x.ID, "E0") {
			t.Errorf("fictional employee %s stored although ERP has people", x.ID)
		}
	}
	carByID := map[string]domain.Vehicle{}
	erpCars := 0
	for _, c := range cars {
		carByID[c.ID] = c
		if c.ErpNo != nil {
			erpCars++
		}
	}
	if erpCars != 12 {
		t.Fatalf("ERP cars %d, want 12 (personal car must not take an ERP id)", erpCars)
	}
	who := func(tripID string) domain.Employee {
		for _, tr := range e.storedTrips() {
			if tr.ID == tripID {
				return empByID[tr.EmployeeID]
			}
		}
		t.Fatalf("no trip %s", tripID)
		return domain.Employee{}
	}
	car := func(tripID string) domain.Vehicle {
		for _, tr := range e.storedTrips() {
			if tr.ID == tripID {
				return carByID[tr.VehicleID]
			}
		}
		return domain.Vehicle{}
	}
	// 박민재(T808) → 경영지원 = 관리자, 한서진(T207) → 영업, 이수아(T903) → 기술, 최도윤(T206) → 품질, 김지호(T408) → 연구
	for tripID, word := range map[string]string{"T808": "경영지원", "T207": "영업", "T903": "기술", "T206": "품질", "T408": "연구"} {
		if p := who(tripID); !strings.Contains(p.Department, word) {
			t.Errorf("%s driver %v, want department with %s", tripID, p, word)
		}
	}
	// 같은 차종 먼저: K5→K5, 카니발 둘→ERP 카니발 둘, 그랜저→운행 중인 그랜저(매각 차 말고)
	if c := car("T109"); c.Model != "K5" || c.PlateNo != "103가1003" {
		t.Errorf("K5 → %s %s", c.Model, c.PlateNo)
	}
	if a, b := car("T206"), car("T903"); a.Model != "카니발" || b.Model != "카니발" || a.ID == b.ID {
		t.Errorf("카니발 → %v / %v", a.PlateNo, b.PlateNo)
	}
	if c := car("T1101"); c.PlateNo != "110가1010" {
		t.Errorf("그랜저 → %s", c.PlateNo)
	}
	// The fleet situation follows the mapped car.
	if c := car("T1101"); c.Status != "maintenance" || c.MaintenanceUntil == nil {
		t.Errorf("그랜저 not in maintenance: %v %v", c.Status, c.MaintenanceUntil)
	}
	noDoubleDriving(t, e)
	// The seeded request names the car T807 is on after mapping (QA: it said
	// 쏘나타 while the trip was on another model).
	var reqs []domain.RecordRequest
	e.s.st.Do(func(tx *store.Tx) error {
		reqs, _ = tx.RecordRequests()
		return nil
	})
	if len(reqs) != 1 || len(reqs[0].Items) != 1 || !strings.Contains(reqs[0].Items[0].Label, " "+car("T807").Model+" ") {
		t.Errorf("seeded request label %v, want the mapped model %s", reqs, car("T807").Model)
	}
	code, out := e.do("GET", "/api/admin/dispatch?date=2026-12-21", nil)
	if code != 200 {
		t.Fatalf("dispatch %d", code)
	}
	if sum := out["summary"].(map[string]any); sum["late"] != 2.0 || sum["notStarted"] != 1.0 {
		t.Fatalf("summary on ERP %v", sum)
	}
}

func TestReservationCheckRequest(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	code, out := e.do("POST", "/api/admin/reservations/R1203/check-request", map[string]any{})
	if code != 200 {
		t.Fatalf("check-request %d %v", code, out)
	}
	req := out["request"].(map[string]any)
	it := req["items"].([]any)[0].(map[string]any)
	if req["employeeId"] != "E06" || it["kind"] != domain.RequestReservationCheck || it["reservationId"] != "R1203" {
		t.Fatalf("request %v", req)
	}
	// On the booker's home list, and the dispatch board shows when it was asked.
	_, mine := e.do("GET", "/api/record-requests?employeeId=E06", nil)
	if n := len(mine["requests"].([]any)); n != 1 {
		t.Fatalf("E06 open requests %d", n)
	}
	_, dp := e.do("GET", "/api/admin/dispatch?date=2026-12-21", nil)
	if st := dispatchRow(t, dp, "12허1212")["status"].(map[string]any); st["requestedAt"] == nil {
		t.Fatalf("requestedAt missing %v", st)
	}
	// Asking again replaces the open one.
	e.do("POST", "/api/admin/reservations/R1203/check-request", nil)
	_, mine = e.do("GET", "/api/record-requests?employeeId=E06", nil)
	if n := len(mine["requests"].([]any)); n != 1 {
		t.Fatalf("after second ask %d open", n)
	}
	// Cancelling the reservation closes it.
	if code, out := e.do("POST", "/api/admin/reservations/R1203/cancel", map[string]any{"reason": "출발하지 않음", "employeeId": "E07"}); code != 200 {
		t.Fatalf("cancel %d %v", code, out)
	}
	_, mine = e.do("GET", "/api/record-requests?employeeId=E06", nil)
	if n := len(mine["requests"].([]any)); n != 0 {
		t.Fatalf("after cancel %d open", n)
	}
	if code, _ := e.do("POST", "/api/admin/reservations/R1203/check-request", nil); code != 409 {
		t.Fatalf("cancelled reservation: %d, want 409", code)
	}
	if code, _ := e.do("POST", "/api/admin/reservations/R999/check-request", nil); code != 404 {
		t.Fatalf("unknown reservation: %d, want 404", code)
	}
}

func TestVehicleMaintenanceUntil(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	put := func(body map[string]any) (int, map[string]any) {
		base := map[string]any{"plateNo": "11허1211", "model": "그랜저", "kind": "corporate", "category": "승용"}
		for k, v := range body {
			base[k] = v
		}
		return e.do("PUT", "/api/vehicles/V11", base)
	}
	if code, v := put(map[string]any{"status": "maintenance", "maintenanceUntil": "2026-12-24"}); code != 200 || v["maintenanceUntil"] != "2026-12-24" {
		t.Fatalf("set %d %v", code, v)
	}
	if code, v := put(map[string]any{"status": "maintenance"}); code != 200 || v["maintenanceUntil"] != "2026-12-24" {
		t.Fatalf("omitted keeps: %d %v", code, v["maintenanceUntil"])
	}
	_, dp := e.do("GET", "/api/admin/dispatch?date=2026-12-21", nil)
	if at := dispatchRow(t, dp, "11허1211")["status"].(map[string]any)["at"]; at != "2026-12-24" {
		t.Fatalf("dispatch at %v", at)
	}
	if code, _ := put(map[string]any{"status": "maintenance", "maintenanceUntil": "12/24"}); code != 400 {
		t.Fatalf("bad date %d", code)
	}
	if code, v := put(map[string]any{"status": "available", "maintenanceUntil": "2026-12-24"}); code != 200 || v["maintenanceUntil"] != nil {
		t.Fatalf("available clears: %d %v", code, v["maintenanceUntil"])
	}
}

func TestFuelAt(t *testing.T) {
	e := worksiteEnv(t, worksiteNow, nil)
	code, out := e.do("PATCH", "/api/trips/T903", map[string]any{
		"employeeId": "E03",
		"fuels": []map[string]any{
			{"at": "2026-12-20T05:10:00Z", "liters": 40.5, "amount": 68000, "card": "corporate"},
			{"liters": 10.0, "amount": 17000, "card": "corporate"},
		},
	})
	if code != 200 {
		t.Fatalf("patch %d %v", code, out)
	}
	fs := out["fuels"].([]any)
	if a := fs[0].(map[string]any)["at"]; a != "2026-12-20T14:10:00+09:00" {
		t.Fatalf("fuel at %v", a)
	}
	if a := fs[1].(map[string]any)["at"]; a != nil {
		t.Fatalf("no time should stay null: %v", a)
	}
	code, out = e.do("PATCH", "/api/trips/T903", map[string]any{
		"employeeId": "E03",
		"fuels":      []map[string]any{{"at": "어제 저녁", "liters": 40.5, "amount": 68000, "card": "corporate"}},
	})
	if code != 400 || out["field"] != "fuels[0].at" {
		t.Fatalf("bad time %d %v", code, out)
	}
}
