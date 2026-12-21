package api

import (
	"context"
	"log"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/erp"
	"github.com/kyowon1108/breakhackathon/server/internal/seed"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// sources remembers where the last vehicle/employee sync came from.
type sources struct {
	mu sync.Mutex
	m  map[string]erp.Source
}

func (s *sources) set(k string, v erp.Source) { s.mu.Lock(); s.m[k] = v; s.mu.Unlock() }
func (s *sources) get(k string) erp.Source {
	s.mu.Lock()
	defer s.mu.Unlock()
	if v, ok := s.m[k]; ok {
		return v
	}
	return erp.SourceFixture
}

func setSource(w http.ResponseWriter, src erp.Source) { w.Header().Set("X-Data-Source", string(src)) }

// erpStatus is what health/settings report.
type erpStatus struct {
	erp.Status
	Vehicles  erp.Source `json:"vehicles"`
	Employees erp.Source `json:"employees"`
}

func (s *Server) erpStatus() erpStatus {
	return erpStatus{Status: s.erp.Status(), Vehicles: s.src.get("vehicles"), Employees: s.src.get("employees")}
}

// SyncERP pulls the vehicle master and org chart into the DB. Called at
// start and every 10 minutes. ERP down → nothing changes.
func (s *Server) SyncERP(ctx context.Context) {
	if !s.erp.Enabled() {
		return
	}
	vs, vsrc := s.erp.Vehicles(ctx)
	es, esrc := s.erp.Employees(ctx)
	err := s.st.Do(func(tx *store.Tx) error {
		if vs != nil {
			if err := upsertVehicles(tx, vs); err != nil {
				return err
			}
		}
		return persistEmployees(tx, es)
	})
	if err != nil {
		log.Printf("erp sync: %v", err)
		return
	}
	if vs != nil {
		s.src.set("vehicles", vsrc)
	}
	if es != nil {
		s.src.set("employees", esrc)
	}
	log.Printf("erp sync: vehicles=%d(%s) employees=%d(%s)", len(vs), vsrc, len(es), esrc)
}

// persistEmployees upserts ERP employees into SQLite (only new or changed
// rows), so trip start, reservations and personal-car registration — which
// look employees up in the DB — accept everyone the picker shows.
func persistEmployees(tx *store.Tx, es []erp.Employee) error {
	if len(es) == 0 {
		return nil
	}
	have, err := tx.Employees()
	if err != nil {
		return err
	}
	byID := make(map[string]domain.Employee, len(have))
	for _, e := range have {
		byID[e.ID] = e
	}
	for _, e := range es {
		emp := domain.Employee{ID: e.ID, Name: e.Name, Department: e.Department, DepartmentPath: e.DepartmentPath}
		if old, ok := byID[e.ID]; ok && old == emp {
			continue
		}
		if err := tx.PutEmployee(&emp); err != nil {
			return err
		}
	}
	return nil
}

// ensureEmployee makes sure id exists in SQLite: when it is missing, the ERP
// org chart (memory/file cache first) is consulted and saved. Errors are
// logged only; the caller's own lookup still reports "사원 없음".
func (s *Server) ensureEmployee(ctx context.Context, id string) {
	id = strings.TrimSpace(id)
	if id == "" || !s.erp.Enabled() {
		return
	}
	var found bool
	s.st.Do(func(tx *store.Tx) error {
		e, err := tx.Employee(id)
		found = err == nil && e != nil
		return nil
	})
	if found {
		return
	}
	list, _ := s.erp.Employees(ctx)
	if list == nil {
		return
	}
	if err := s.st.Do(func(tx *store.Tx) error { return persistEmployees(tx, list) }); err != nil {
		log.Printf("erp: save employees: %v", err)
	}
}

func categoryOf(vehicleType string) string {
	switch vehicleType {
	case "승합", "화물":
		return "승합"
	case "경차":
		return "경차"
	}
	return "승용"
}

func normModel(m string) string { return strings.ToLower(strings.ReplaceAll(m, " ", "")) }

// upsertVehicles: ERP is the vehicle master, matched by plate number. A
// fixture car not yet linked to ERP whose model ERP also has takes the ERP
// plate (so demo trips line up); ERP-only cars are added with lastOdo null.
func upsertVehicles(tx *store.Tx, erpCars []erp.Vehicle) error {
	ours, err := tx.Vehicles()
	if err != nil {
		return err
	}
	byPlate := map[string]int{}
	for i := range ours {
		byPlate[normPlate(ours[i].PlateNo)] = i
	}
	sort.SliceStable(erpCars, func(i, j int) bool { return erpCars[i].No < erpCars[j].No })
	for _, c := range erpCars {
		plate := normPlate(c.PlateNumber)
		if plate == "" {
			continue
		}
		idx, ok := byPlate[plate]
		if !ok {
			for i := range ours {
				o := &ours[i]
				if o.ErpNo == nil && o.Kind == "corporate" && o.DeletedAt == nil && normModel(o.Model) == normModel(c.Model) {
					delete(byPlate, normPlate(o.PlateNo))
					o.PlateNo = plate
					idx, ok = i, true
					break
				}
			}
		}
		if !ok {
			id, err := tx.NextID("vehicles", "V")
			if err != nil {
				return err
			}
			ours = append(ours, domain.Vehicle{ID: id, PlateNo: plate, Kind: "corporate", Status: "available"})
			idx = len(ours) - 1
		}
		byPlate[plate] = idx
		v := &ours[idx]
		no, status := c.No, strings.TrimSpace(c.Status)
		v.Model, v.Manufacturer, v.VehicleType = c.Model, c.Manufacturer, c.VehicleType
		v.Category = categoryOf(c.VehicleType)
		v.ErpNo, v.ErpStatus = &no, &status
		if err := tx.PutVehicle(v); err != nil {
			return err
		}
	}
	return nil
}

// RunERPSync syncs every erp.TTL until ctx ends. The first sync runs
// synchronously at boot (main calls SyncERP before listening).
func (s *Server) RunERPSync(ctx context.Context) {
	if !s.erp.Enabled() {
		log.Printf("erp: ERP_BASE_URL/ERP_API_KEY not set; using fixtures")
		return
	}
	t := time.NewTicker(erp.TTL)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.SyncERP(ctx)
		}
	}
}

// ---------- handlers ----------

func (s *Server) listEmployees(w http.ResponseWriter, r *http.Request) error {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	match := func(e domain.Employee) bool {
		return q == "" || strings.Contains(e.Name, q) || strings.Contains(e.Department, q) ||
			strings.Contains(e.DepartmentPath, q) || strings.EqualFold(e.ID, q)
	}
	out := []domain.Employee{}
	if list, src := s.erp.Employees(r.Context()); list != nil {
		// Save them so the ids work in trips/reservations right away.
		if err := s.st.Do(func(tx *store.Tx) error { return persistEmployees(tx, list) }); err != nil {
			log.Printf("erp: save employees: %v", err)
		}
		for _, e := range list {
			emp := domain.Employee{ID: e.ID, Name: e.Name, Department: e.Department, DepartmentPath: e.DepartmentPath}
			if match(emp) {
				out = append(out, emp)
			}
		}
		setSource(w, src)
		writeJSON(w, http.StatusOK, out)
		return nil
	}
	err := s.st.Do(func(tx *store.Tx) error {
		es, err := tx.Employees()
		if err != nil {
			return err
		}
		for _, e := range es {
			if strings.HasPrefix(e.ID, "D") { // synced from ERP earlier; offline list shows fixtures
				continue
			}
			if e.DepartmentPath == "" {
				e.DepartmentPath = e.Department
			}
			if match(e) {
				out = append(out, e)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	setSource(w, erp.SourceFixture)
	writeJSON(w, http.StatusOK, out)
	return nil
}

func ymd(s string) string {
	if len(s) == 8 {
		return s[:4] + "-" + s[4:6] + "-" + s[6:]
	}
	return s
}

// listProjects: GET /api/projects?q=&limit= — ERP search (q 2–50 chars,
// limit ≤ 10). Without ERP, or with ERP and q shorter than 2 (the driver's
// project sheet opening with no text): the projects this server already
// knows (fixtures, names remembered from earlier ERP searches and trips),
// filtered by q, open ones first.
func (s *Server) listProjects(w http.ResponseWriter, r *http.Request) error {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	limit := 10
	if l := r.URL.Query().Get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil || n < 1 {
			return badField("limit", "limit는 1~10")
		}
		limit = min(n, 10)
	}
	if utf8.RuneCountInString(q) > 50 {
		return badField("q", "검색어는 50자 이하")
	}
	out := []domain.Project{}
	if s.erp.Enabled() && utf8.RuneCountInString(q) >= 2 {
		if items, src := s.erp.Projects(r.Context(), q, limit); items != nil {
			for _, p := range items {
				out = append(out, domain.Project{Code: p.PJTNo, Name: p.PJTName, PlanFrom: ymd(p.PlanFrDate), PlanTo: ymd(p.PlanToDate), Complete: p.ISComplete == "1"})
			}
			// Completed projects go last (UI shows them dimmed).
			sort.SliceStable(out, func(i, j int) bool { return !out[i].Complete && out[j].Complete })
			// Remember names so trips can store projectName by code.
			s.st.Do(func(tx *store.Tx) error {
				for i := range out {
					tx.PutProject(&out[i])
				}
				return nil
			})
			setSource(w, src)
			writeJSON(w, http.StatusOK, out)
			return nil
		}
	}
	err := s.st.Do(func(tx *store.Tx) error {
		ps, err := tx.Projects()
		if err != nil {
			return err
		}
		for _, p := range ps {
			if q == "" || strings.Contains(p.Code, q) || strings.Contains(p.Name, q) {
				out = append(out, p)
			}
			if q != "" && len(out) >= limit {
				break
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	sort.SliceStable(out, func(i, j int) bool { return !out[i].Complete && out[j].Complete })
	if s.erp.Enabled() {
		setSource(w, erp.SourceCache)
	} else {
		setSource(w, erp.SourceFixture)
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) listExpenseCategories(w http.ResponseWriter, r *http.Request) error {
	out := []domain.ExpenseCategory{}
	if list, src := s.erp.ExpenseCategories(r.Context()); list != nil {
		for _, c := range list {
			out = append(out, domain.ExpenseCategory{Account: c.Account, SubAccounts: nonNil(c.SubAccounts)})
		}
		setSource(w, src)
		writeJSON(w, http.StatusOK, out)
		return nil
	}
	for _, c := range seed.ExpenseCategories() {
		out = append(out, domain.ExpenseCategory{Account: c.Account, SubAccounts: nonNil(c.SubAccounts)})
	}
	setSource(w, erp.SourceFixture)
	writeJSON(w, http.StatusOK, out)
	return nil
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
