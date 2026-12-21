package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/erp"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// fakeERP serves made-up data in the ERP's shapes (no real names).
func fakeERP(t *testing.T, up *atomic.Bool) *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !up.Load() {
			http.Error(w, "down", 502)
			return
		}
		if r.Header.Get("X-API-Key") != "k" {
			http.Error(w, "unauthorized", 401)
			return
		}
		switch r.URL.Path {
		case "/vehicles":
			w.Write([]byte(`[{"no":1,"plate_number":"11가1111","manufacturer":"기아","model":"K5","vehicle_type":"승용","status":"운행 중","note":null},
			 {"no":2,"plate_number":"00가0000","manufacturer":"기아","model":"카니발","vehicle_type":"승합","status":"운행 중","note":null},
			 {"no":3,"plate_number":"22나2222","manufacturer":"현대","model":"포터3","vehicle_type":"화물","status":"정비 중","note":null},
			 {"no":4,"plate_number":"33다3333","manufacturer":"기아","model":"K8","vehicle_type":"승용","status":"운행 중","note":null}]`))
		case "/org-chart":
			w.Write([]byte(`[{"DeptSeq":1,"UppDeptSeq":0,"DeptName":"회사","employees":[],"children":[
			  {"DeptSeq":10,"UppDeptSeq":1,"DeptName":"관리본부","employees":[{"EmpName":"가나다"}],"children":[
			    {"DeptSeq":72,"UppDeptSeq":10,"DeptName":"P&C팀","employees":[{"EmpName":"라마바"},{"EmpName":"사아자"}],"children":[]}]}]}]`))
		case "/projects/search":
			q := r.URL.Query().Get("q")
			if r.URL.Query().Get("limit") != "10" {
				http.Error(w, "limit", 400)
				return
			}
			w.Write([]byte(`{"items":[{"PJTNo":"PJ-2","PJTName":"` + q + ` 끝난 과제","PJTTypeSeq":1,"RegDate":"20250101","PlanFrDate":"20250101","PlanToDate":"20251231","ISComplete":"1"},
			  {"PJTNo":"PJ-1","PJTName":"` + q + ` 라인","PJTTypeSeq":1,"RegDate":"20260101","PlanFrDate":"20260101","PlanToDate":"20261231","ISComplete":"0"}]}`))
		case "/expense-categories":
			w.Write([]byte(`[{"account":"(판)여비교통비","sub_accounts":["유류비","주차비","기타"]}]`))
		default:
			http.NotFound(w, r)
		}
	}))
}

func TestERP(t *testing.T) {
	var up atomic.Bool
	up.Store(true)
	fs := fakeERP(t, &up)
	defer fs.Close()

	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.SeedIfEmpty(false)
	ec := erp.New(fs.URL, "k", dir)
	s := New(st, ai.Mock{}, ec, Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	s.now = func() time.Time { return time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST) }
	s.SyncERP(t.Context())
	t.Cleanup(s.WaitReadings)
	e := &env{t: t, h: s.Handler(), s: s}

	get := func(path string) ([]map[string]any, string) {
		req := httptest.NewRequest("GET", path, nil)
		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, req)
		var out []map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body.String())
		}
		return out, rec.Header().Get("X-Data-Source")
	}

	// Vehicles: fixture K5/카니발 take ERP plates, ERP-only K8 added, 정비 중 hidden.
	vs, src := get("/api/vehicles")
	plates := map[string]string{}
	for _, v := range vs {
		plates[v["id"].(string)] = v["plateNo"].(string)
	}
	if src != "erp" || plates["V01"] != "11가1111" || plates["V02"] != "00가0000" || plates["V03"] != "56다7890" {
		t.Fatalf("vehicles %s %v", src, plates)
	}
	var k8 map[string]any
	for _, v := range vs {
		if v["model"] == "K8" {
			k8 = v
		}
		if v["model"] == "포터3" {
			t.Fatal("포터3 (정비 중) must be hidden from the picker")
		}
	}
	if k8 == nil || k8["lastOdo"] != nil || k8["erpStatus"] != "운행 중" {
		t.Fatalf("K8: %v", k8)
	}
	all, _ := get("/api/vehicles?includeInactive=true")
	if len(all) != len(vs)+1 {
		t.Fatalf("admin list should include the hidden car: %d vs %d", len(all), len(vs))
	}
	// Demo trips follow the new plate.
	_, t01 := e.do("GET", "/api/trips/T01", nil)
	if t01["plateNo"] != "11가1111" {
		t.Fatalf("T01 plate %v", t01["plateNo"])
	}

	// Employees from the org chart.
	es, src := get("/api/employees?q=P%26C")
	if src != "erp" || len(es) != 2 || es[0]["id"] != "D72-라마바" || es[0]["departmentPath"] != "관리본부 > P&C팀" {
		t.Fatalf("employees %s %v", src, es)
	}
	// An ERP employee can start a trip (synced into the DB).
	st2, trip := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": k8["id"], "employeeId": "D72-라마바", "startOdo": 1000, "manualReason": "첫 운행", "projectCode": "PJ-1"})
	if st2 != 200 || trip["department"] != "P&C팀" {
		t.Fatalf("start by ERP employee: %d %v", st2, trip)
	}

	// Projects: search proxy, completed last. No/short query → the projects
	// already known here (remembered from the search above), open first.
	ps, src := get("/api/projects?q=" + "%EA%B2%80%EC%82%AC")
	if src != "erp" || len(ps) != 2 || ps[0]["code"] != "PJ-1" || ps[1]["complete"] != true || ps[0]["planFrom"] != "2026-01-01" {
		t.Fatalf("projects %s %v", src, ps)
	}
	known, ksrc := get("/api/projects")
	hasPJ1, doneSeen := false, false
	for _, p := range known {
		if p["code"] == "PJ-1" {
			hasPJ1 = true
		}
		if p["complete"] == true {
			doneSeen = true
		} else if doneSeen {
			t.Fatalf("known projects: open after completed %v", known)
		}
	}
	if ksrc != "cache" || !hasPJ1 {
		t.Fatalf("known projects %s %v", ksrc, known)
	}
	// Name is remembered for trips.
	_, trip2 := e.do("POST", "/api/trips", map[string]any{"vehicleId": "V04", "employeeId": "E04", "startOdo": 8105, "manualReason": "x", "startedAt": "2026-12-19T09:00:00+09:00", "endOdo": 8120, "projectCode": "PJ-1"})
	if trip2["projectName"] != "검사 라인" {
		t.Fatalf("projectName %v", trip2["projectName"])
	}

	cs, _ := get("/api/expense-categories")
	if cs[0]["account"] != "(판)여비교통비" {
		t.Fatalf("categories %v", cs)
	}

	// ERP down: last-good copy, source cache (new client = empty memory).
	up.Store(false)
	s.erp = erp.New(fs.URL, "k", dir)
	es, src = get("/api/employees")
	if src != "cache" || len(es) != 3 {
		t.Fatalf("cache fallback: %s %d", src, len(es))
	}
	_, h := e.do("GET", "/api/health", nil)
	if h["erp"].(map[string]any)["state"] != "error" {
		t.Fatalf("health erp: %v", h["erp"])
	}

	// ERP off entirely: fixtures.
	s.erp = erp.New("", "", dir)
	es, src = get("/api/employees")
	if src != "fixture" || len(es) != 6 || !strings.HasPrefix(es[0]["id"].(string), "E") {
		t.Fatalf("fixture fallback: %s %v", src, es)
	}
}

func TestIdempotentStart(t *testing.T) {
	e := newEnv(t)
	body := map[string]any{"vehicleId": "V01", "employeeId": "E02", "startOdo": 25143, "manualReason": "x", "requestId": "abc"}
	st1, a := e.do("POST", "/api/trips/start", body)
	st2, b := e.do("POST", "/api/trips/start", body)
	if st1 != 200 || st2 != 200 || a["id"] != b["id"] {
		t.Fatalf("replay: %d %v / %d %v", st1, a["id"], st2, b["id"])
	}
	// A new id is a new request (and E02 is now driving → 409).
	body["requestId"] = "def"
	if st, r := e.do("POST", "/api/trips/start", body); st != 409 {
		t.Fatalf("new id: %d %v", st, r)
	}
}

// B-01: before any sync, ERP employees still work in trip start and reservations.
func TestERPEmployeeWithoutSync(t *testing.T) {
	var up atomic.Bool
	up.Store(true)
	fs := fakeERP(t, &up)
	defer fs.Close()
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.SeedIfEmpty(false)
	s := New(st, ai.Mock{}, erp.New(fs.URL, "k", dir), Config{UploadDir: t.TempDir(), WebDir: t.TempDir()})
	s.now = func() time.Time { return time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST) }
	t.Cleanup(s.WaitReadings)
	e := &env{t: t, h: s.Handler(), s: s}
	code, res := e.do("POST", "/api/reservations", map[string]any{"vehicleId": "V03", "employeeId": "D72-사아자",
		"startAt": "2026-12-20T09:00:00+09:00", "endAt": "2026-12-21T18:00:00+09:00"})
	if code != 201 || res["department"] != "P&C팀" {
		t.Fatalf("reserve by unsynced ERP employee: %d %v", code, res)
	}
	code, trip := e.do("POST", "/api/trips/start", map[string]any{"vehicleId": "V03", "employeeId": "D72-라마바", "startOdo": 99999, "manualReason": "테스트"})
	if code != 200 || trip["department"] != "P&C팀" {
		t.Fatalf("start by unsynced ERP employee: %d %v", code, trip)
	}
}
