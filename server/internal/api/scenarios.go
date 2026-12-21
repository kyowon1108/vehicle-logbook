package api

// Demo data for the v2 flow (09-api.md §12): one car each for a trip to
// organize, a trip closed by the next start value, a trip of several days
// under way and a trip nobody closed. Times are relative to now so the
// screens always show them the same way. Fictional cars and the fixture
// employees only; added once (kv flag) and only when those employees exist.

import (
	"fmt"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const scenarioFlag = "seed-scenarios-v2"

var scenarioVehicles = []domain.Vehicle{
	{ID: "V07", PlateNo: "07허1207", Model: "아반떼", Kind: "corporate", Category: "승용", Ownership: "owned", LastOdo: domain.Ptr(31200)},
	{ID: "V08", PlateNo: "08허1208", Model: "쏘나타", Kind: "corporate", Category: "승용", Ownership: "owned", LastOdo: domain.Ptr(52310)},
	{ID: "V09", PlateNo: "09허1209", Model: "카니발", Kind: "corporate", Category: "승합", Ownership: "lease", LastOdo: domain.Ptr(18040)},
	{ID: "V10", PlateNo: "10허1210", Model: "스타리아", Kind: "corporate", Category: "승합", Ownership: "owned", LastOdo: domain.Ptr(67500)},
}

// SeedScenarios adds the v2 demo trips once. It returns whether it did.
func (s *Server) SeedScenarios(now time.Time) (bool, error) {
	now = now.In(domain.KST)
	day := func(d, h, m int) time.Time {
		t := now.AddDate(0, 0, d)
		return time.Date(t.Year(), t.Month(), t.Day(), h, m, 0, 0, domain.KST)
	}
	ts := func(t time.Time) string { return domain.FormatTime(t) }
	seeded := false
	err := s.st.Do(func(tx *store.Tx) error {
		if flag, err := tx.KV(scenarioFlag); err != nil || flag != nil {
			return err
		}
		emps, err := tx.Employees()
		if err != nil {
			return err
		}
		have := map[string]domain.Employee{}
		for _, e := range emps {
			have[e.ID] = e
		}
		for _, id := range []string{"E01", "E02", "E03", "E04"} {
			if _, ok := have[id]; !ok {
				return nil // ERP employees: the demo does not fit
			}
		}
		for i := range scenarioVehicles {
			v := scenarioVehicles[i]
			cur, err := tx.Vehicle(v.ID)
			if err != nil {
				return err
			}
			if cur != nil {
				return nil // ids taken: leave the data alone
			}
			v.RegisteredAt = domain.Ptr(day(-400, 0, 0).Format("2006-01-02"))
			if err := tx.PutVehicle(&v); err != nil {
				return err
			}
		}
		wd, err := loadWorldAt(tx, now)
		if err != nil {
			return err
		}
		trip := func(v domain.Vehicle, e domain.Employee, start time.Time, startOdo int, src string) *domain.Trip {
			return &domain.Trip{
				VehicleID: v.ID, Kind: v.Kind, PlateNo: v.PlateNo, Model: v.Model,
				EmployeeID: e.ID, EmployeeName: e.Name, Department: e.Department,
				StartedAt: ts(start), StartOdo: domain.Ptr(startOdo), StartOdoSource: src,
				Origin: "본사", Usage: "general", Status: domain.TripInUse, ReviewStatus: "unconfirmed",
				StartPhotoPolicy: domain.PolicyConditional, ConditionalHours: 12, StartPhotoConditions: []string{},
				ReturnDate: start.Format("2006-01-02"), Checks: []domain.TripCheck{},
				Stops: []string{}, Fuels: []domain.Fuel{}, ReturnDateHistory: []domain.ReturnDateChange{}, Edits: []domain.TripEdit{},
			}
		}
		save := func(t *domain.Trip) error {
			id, err := tx.NextID("trips", "T")
			if err != nil {
				return err
			}
			t.ID = id
			wd.judge(t, now)
			markOrganized(t, now)
			if err := tx.PutTrip(t); err != nil {
				return err
			}
			wd.replaceTrip(*t)
			return nil
		}
		end := func(t *domain.Trip, at time.Time, odo int, src, dest string) {
			t.EndedAt, t.EndOdo, t.EndOdoSource = domain.Ptr(ts(at)), domain.Ptr(odo), src
			t.Destination, t.Status = dest, domain.TripCompleted
		}
		v := map[string]domain.Vehicle{}
		for _, x := range scenarioVehicles {
			v[x.ID] = x
		}

		// V07: arrived yesterday with only the photo; destination to fill.
		a := trip(v["V07"], have["E01"], day(-1, 9, 10), 31200, domain.SourceCarried)
		end(a, day(-1, 11, 40), 31262, domain.SourceManual, "")
		if err := save(a); err != nil {
			return err
		}

		// V08: E01 never recorded the arrival; E03's start photo closed it.
		b := trip(v["V08"], have["E01"], day(-2, 8, 30), 52310, domain.SourceCarried)
		if err := save(b); err != nil {
			return err
		}
		c := trip(v["V08"], have["E03"], day(-1, 9, 0), 52388, domain.SourcePhoto)
		c.StartPhotoConditions = []string{"prev_open"}
		c.OdoAi.Start = &domain.OdoAi{Value: domain.Ptr(52388), Confidence: "high", DisplayRead: "ODO"}
		c.StartPhotoHash = domain.Ptr(fmt.Sprintf("demo-%s-start", "V08"))
		c.StartReading = domain.ReadingDone
		end(c, day(-1, 10, 30), 52421, domain.SourceManual, "협력사 공장")
		if err := save(c); err != nil {
			return err
		}
		if err := wd.closePrevious(tx, c, now); err != nil {
			return err
		}
		wd.judge(c, now)
		if err := tx.PutTrip(c); err != nil {
			return err
		}

		// V09: a trip of several days under way, back tomorrow.
		d := trip(v["V09"], have["E03"], day(-1, 7, 30), 18040, domain.SourceCarried)
		d.Destination = "대전 지사"
		d.ReturnDate = day(1, 0, 0).Format("2006-01-02")
		d.SetFuels([]domain.Fuel{{Liters: domain.Ptr(42.5), Amount: domain.Ptr(72250), Card: "corporate"}})
		if err := save(d); err != nil {
			return err
		}

		// V10: started two days ago, return day over, never closed.
		f := trip(v["V10"], have["E04"], day(-2, 13, 0), 67500, domain.SourceCarried)
		if err := save(f); err != nil {
			return err
		}
		seeded = true
		return tx.PutKV(scenarioFlag, map[string]string{"at": ts(now)})
	})
	if err != nil {
		return seeded, err
	}
	routeSeeded, err := s.seedRouteScenario(now) // FR-131/132 demo, own flag
	if err != nil {
		return seeded || routeSeeded, err
	}
	redesignSeeded, err := s.seedRedesignScenario(now) // WP-S S1/S3/S4 demo, own flag
	if err != nil {
		return seeded || routeSeeded || redesignSeeded, err
	}
	reworkSeeded, err := s.seedAdminReworkScenario(now)
	return seeded || routeSeeded || redesignSeeded || reworkSeeded, err
}
