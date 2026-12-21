package api

// Worksite demo data (seed.LoadWorksite, fixtures/worksite.json): the
// situations of the admin/employee mockups — 2 late cars, 1 reservation not
// started, 1 multi-day trip, 1 car in maintenance, 1 expired inspection,
// trips waiting for review, an unrecorded gap and a personal car — with
// dates moved to today.
//
// With ERP on, the fictional people and cars are put on the real ERP
// employees and cars at start-up (nothing real is written in the repo):
//   - each person takes the first unassigned ERP employee (by id) whose
//     department or department path has one of the person's words
//     (영업, 연구/개발, 기술, 품질, P&C/경영지원/인사/총무 — the last one is
//     an admin in the web), then anyone left by id;
//   - each car takes an unassigned ERP car of the same model first (cars ERP
//     marks "운행 중" before others, then by ERP no), then any car left.
//     ERP cars left over stay without trips; fictional cars left over (ERP
//     has fewer than 10) keep their fictional plate.
//
// The same ERP lists always give the same result. It runs once (kv flag)
// and only on a database without trips.

import (
	"log"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/seed"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const worksiteFlag = "seed-worksite-v1"

// worksiteMapping is the fictional id → real id result (same id when ERP is off).
type worksiteMapping struct {
	Employees map[string]domain.Employee
	Vehicles  map[string]domain.Vehicle
}

// mapWorksiteEmployees assigns every fictional person a real employee.
// real must be the ERP employees; empty → the fictional people themselves.
func mapWorksiteEmployees(people []seed.WorksiteEmployee, real []domain.Employee) map[string]domain.Employee {
	out := map[string]domain.Employee{}
	if len(real) == 0 {
		for _, p := range people {
			out[p.ID] = p.Employee
		}
		return out
	}
	pool := append([]domain.Employee(nil), real...)
	sort.Slice(pool, func(i, j int) bool { return pool[i].ID < pool[j].ID })
	used := map[string]bool{}
	for _, p := range people {
		for _, word := range p.Match {
			for _, e := range pool {
				if used[e.ID] {
					continue
				}
				if strings.Contains(e.Department, word) || strings.Contains(e.DepartmentPath, word) {
					out[p.ID], used[e.ID] = e, true
					break
				}
			}
			if _, ok := out[p.ID]; ok {
				break
			}
		}
	}
	for _, p := range people {
		if _, ok := out[p.ID]; ok {
			continue
		}
		for _, e := range pool {
			if !used[e.ID] {
				out[p.ID], used[e.ID] = e, true
				break
			}
		}
		if _, ok := out[p.ID]; !ok { // fewer ERP people than fictional ones
			out[p.ID] = p.Employee
		}
	}
	return out
}

// mapWorksiteVehicles assigns every fictional corporate car a real ERP car.
// real are the ERP-linked cars; empty → the fictional cars themselves.
func mapWorksiteVehicles(cars []domain.Vehicle, real []domain.Vehicle) map[string]domain.Vehicle {
	out := map[string]domain.Vehicle{}
	pool := append([]domain.Vehicle(nil), real...)
	sort.SliceStable(pool, func(i, j int) bool {
		si, sj := pool[i].Selectable(), pool[j].Selectable()
		if si != sj {
			return si
		}
		ni, nj := 0, 0
		if pool[i].ErpNo != nil {
			ni = *pool[i].ErpNo
		}
		if pool[j].ErpNo != nil {
			nj = *pool[j].ErpNo
		}
		if ni != nj {
			return ni < nj
		}
		return pool[i].ID < pool[j].ID
	})
	used := map[string]bool{}
	for _, c := range cars {
		if c.Kind != "corporate" {
			continue
		}
		for _, r := range pool {
			if !used[r.ID] && normModel(r.Model) == normModel(c.Model) {
				out[c.ID], used[r.ID] = r, true
				break
			}
		}
	}
	for _, c := range cars {
		if _, ok := out[c.ID]; ok || c.Kind != "corporate" {
			continue
		}
		for _, r := range pool {
			if !used[r.ID] {
				out[c.ID], used[r.ID] = r, true
				break
			}
		}
		if _, ok := out[c.ID]; !ok {
			out[c.ID] = c
		}
	}
	for _, c := range cars {
		if c.Kind != "corporate" {
			out[c.ID] = c
		}
	}
	return out
}

// SeedWorksite writes the worksite demo data once. It returns whether it did.
// Call it after the first ERP sync so the ERP people and cars are in the DB.
func (s *Server) SeedWorksite(now time.Time) (bool, error) {
	now = now.In(domain.KST)
	data, err := seed.LoadWorksite(now)
	if err != nil {
		return false, err
	}
	seeded := false
	err = s.st.Do(func(tx *store.Tx) error {
		if flag, err := tx.KV(worksiteFlag); err != nil || flag != nil {
			return err
		}
		trips, err := tx.Trips()
		if err != nil {
			return err
		}
		if len(trips) > 0 {
			log.Printf("seed worksite: the database already has %d trips; left alone", len(trips))
			return nil
		}
		m, err := s.worksiteMapping(tx, data)
		if err != nil {
			return err
		}
		if err := writeWorksite(tx, data, m, now); err != nil {
			return err
		}
		seeded = true
		for _, k := range []string{"seeded", "fleetSeeded", scenarioFlag} {
			if err := tx.PutKV(k, true); err != nil {
				return err
			}
		}
		return tx.PutKV(worksiteFlag, map[string]string{"at": domain.FormatTime(now)})
	})
	return seeded, err
}

func (s *Server) worksiteMapping(tx *store.Tx, data seed.Worksite) (worksiteMapping, error) {
	var realPeople []domain.Employee
	var realCars []domain.Vehicle
	if s.erp.Enabled() {
		es, err := tx.Employees()
		if err != nil {
			return worksiteMapping{}, err
		}
		realPeople = es
		vs, err := tx.Vehicles()
		if err != nil {
			return worksiteMapping{}, err
		}
		for _, v := range vs {
			if v.ErpNo != nil && v.Kind == "corporate" && v.DeletedAt == nil {
				realCars = append(realCars, v)
			}
		}
		if len(realPeople) == 0 || len(realCars) == 0 {
			log.Printf("seed worksite: ERP on but people=%d cars=%d in the DB; fictional ones fill the gap", len(realPeople), len(realCars))
		}
	}
	return worksiteMapping{
		Employees: mapWorksiteEmployees(data.Employees, realPeople),
		Vehicles:  mapWorksiteVehicles(data.Vehicles, realCars),
	}, nil
}

func writeWorksite(tx *store.Tx, data seed.Worksite, m worksiteMapping, now time.Time) error {
	emp := func(id string) domain.Employee {
		if e, ok := m.Employees[id]; ok {
			return e
		}
		return domain.Employee{ID: id}
	}
	// People: fictional ones that were not replaced by ERP employees.
	for _, p := range data.Employees {
		if e := m.Employees[p.ID]; e.ID == p.ID {
			e := p.Employee
			if err := tx.PutEmployee(&e); err != nil {
				return err
			}
		}
	}
	for i := range data.Projects {
		p := data.Projects[i]
		cur, err := tx.Project(p.Code)
		if err != nil {
			return err
		}
		if cur == nil {
			if err := tx.PutProject(&p); err != nil {
				return err
			}
		}
	}
	// Cars: the fleet fields and odometer of the fictional car go onto the
	// real one; ERP keeps plate, model and type.
	carID := map[string]string{}
	for _, fv := range data.Vehicles {
		v := m.Vehicles[fv.ID]
		if v.ErpNo == nil { // fictional car (ERP off, or fewer ERP cars than ours)
			v = fv
			if cur, err := tx.Vehicle(v.ID); err != nil {
				return err
			} else if cur != nil { // id taken by an ERP car
				id, err := tx.NextID("vehicles", "V")
				if err != nil {
					return err
				}
				v.ID = id
			}
		}
		v.RegisteredAt, v.Ownership = fv.RegisteredAt, fv.Ownership
		v.InspectionDueAt, v.InsuranceDueAt = fv.InspectionDueAt, fv.InsuranceDueAt
		v.HarshUse, v.Turbo = fv.HarshUse, fv.Turbo
		v.Status, v.MaintenanceUntil, v.LastOdo = fv.Status, fv.MaintenanceUntil, fv.LastOdo
		if v.Category == "" {
			v.Category = fv.Category
		}
		if fv.OwnerEmployeeID != nil {
			v.OwnerEmployeeID = domain.Ptr(emp(*fv.OwnerEmployeeID).ID)
		}
		if err := tx.PutVehicle(&v); err != nil {
			return err
		}
		m.Vehicles[fv.ID] = v
		carID[fv.ID] = v.ID
	}
	for i := range data.Maintenance {
		r := data.Maintenance[i]
		r.VehicleID = carID[r.VehicleID]
		if r.CreatedBy != nil {
			r.CreatedBy = domain.Ptr(emp(*r.CreatedBy).ID)
		}
		if err := tx.PutMaintenance(&r); err != nil {
			return err
		}
	}
	for i := range data.Reservations {
		r := data.Reservations[i]
		e, v := emp(r.EmployeeID), m.Vehicles[r.VehicleID]
		r.EmployeeID, r.EmployeeName, r.Department = e.ID, e.Name, e.Department
		r.VehicleID, r.PlateNo, r.Model = v.ID, v.PlateNo, v.Model
		if err := tx.PutReservation(&r); err != nil {
			return err
		}
	}
	for i := range data.Trips {
		t := &data.Trips[i]
		e, v := emp(t.EmployeeID), m.Vehicles[t.VehicleID]
		t.EmployeeID, t.EmployeeName, t.Department = e.ID, e.Name, e.Department
		t.VehicleID, t.PlateNo, t.Model, t.Kind = v.ID, v.PlateNo, v.Model, v.Kind
		if t.ConfirmedBy != nil {
			t.ConfirmedBy = domain.Ptr(emp(*t.ConfirmedBy).ID)
		}
		for k := range t.Edits {
			t.Edits[k].EmployeeID = emp(t.Edits[k].EmployeeID).ID
		}
		if t.Checks == nil {
			t.Checks = []domain.TripCheck{}
		}
		if err := tx.PutTrip(t); err != nil {
			return err
		}
	}
	// Judge with the server rules once everything is in (gaps and order
	// depend on the neighbours), then once more for the trips whose
	// neighbours changed level.
	for pass := 0; pass < 2; pass++ {
		wd, err := loadWorldAt(tx, now)
		if err != nil {
			return err
		}
		for _, t := range wd.trips {
			t := t
			wd.judge(&t, now)
			markOrganized(&t, now)
			if err := tx.PutTrip(&t); err != nil {
				return err
			}
			wd.replaceTrip(t)
		}
	}
	tripByID := map[string]domain.Trip{}
	for _, t := range data.Trips {
		tripByID[t.ID] = t
	}
	for i := range data.RecordRequests {
		r := data.RecordRequests[i]
		e := emp(r.EmployeeID)
		r.EmployeeID, r.EmployeeName, r.Department = e.ID, e.Name, e.Department
		// The label names the car the trip is on now (ERP may have put the
		// fictional car on a different model).
		for k := range r.Items {
			if t, ok := tripByID[r.Items[k].TripID]; ok {
				r.Items[k].Label = requestItemLabel(t, r.Items[k].Kind)
			}
		}
		if err := tx.PutRecordRequest(&r); err != nil {
			return err
		}
	}
	log.Printf("seed worksite: %d trips, %d reservations on %d cars", len(data.Trips), len(data.Reservations), len(carID))
	return nil
}
