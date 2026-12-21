package api

// Demo data for WP-S / WP-A redesign screens (docs/plan/12-redesign-spec.md §3):
//   - S1 (USUAL_FAR): three normal single-day corporate trips to "평택 사업장"
//     (median 46km together with T01) plus one 132km outlier trip.
//   - S3/S4 (organize_overdue): one corporate trip arrived 4 days ago whose
//     destination is still empty, so all five record-request target kinds show.
//
// Uses only existing fictional employees (E02, E03, E05; leaves E01 untouched)
// and free vehicle IDs V17–V18 under its own KV flag.

import (
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const redesignScenarioFlag = "seed-scenarios-redesign"

var redesignScenarioVehicles = []domain.Vehicle{
	{ID: "V17", PlateNo: "17허1217", Model: "그랜저", Kind: "corporate", Category: "승용", Ownership: "owned", LastOdo: domain.Ptr(34100)},
	{ID: "V18", PlateNo: "18허1218", Model: "스포티지", Kind: "corporate", Category: "SUV", Ownership: "owned", LastOdo: domain.Ptr(12400)},
}

func (s *Server) seedRedesignScenario(now time.Time) (bool, error) {
	now = now.In(domain.KST)
	atDay := func(d, h, m int) time.Time {
		t := now.AddDate(0, 0, d)
		return time.Date(t.Year(), t.Month(), t.Day(), h, m, 0, 0, domain.KST)
	}
	ts := func(t time.Time) string { return domain.FormatTime(t) }
	seeded := false

	err := s.st.Do(func(tx *store.Tx) error {
		if flag, err := tx.KV(redesignScenarioFlag); err != nil || flag != nil {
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
		for _, id := range []string{"E02", "E03", "E05"} {
			if _, ok := have[id]; !ok {
				return nil
			}
		}
		for _, v := range redesignScenarioVehicles {
			if cur, err := tx.Vehicle(v.ID); err != nil || cur != nil {
				return err
			}
		}
		cars := map[string]domain.Vehicle{}
		for i := range redesignScenarioVehicles {
			v := redesignScenarioVehicles[i]
			v.RegisteredAt = domain.Ptr(atDay(-450, 0, 0).Format("2006-01-02"))
			if err := tx.PutVehicle(&v); err != nil {
				return err
			}
			cars[v.ID] = v
		}
		wd, err := loadWorldAt(tx, now)
		if err != nil {
			return err
		}

		saveCompleted := func(v domain.Vehicle, e domain.Employee, start, end time.Time, startOdo, endOdo int, dest string, confirmed bool, hashTag string) error {
			ended := ts(end)
			sh := "demo-redesign-" + hashTag + "-s"
			eh := "demo-redesign-" + hashTag + "-e"
			t := &domain.Trip{
				VehicleID: v.ID, Kind: v.Kind, PlateNo: v.PlateNo, Model: v.Model,
				EmployeeID: e.ID, EmployeeName: e.Name, Department: e.Department,
				Origin: "용인 본사", Destination: dest,
				StartedAt: ts(start), EndedAt: &ended,
				StartOdo: domain.Ptr(startOdo), EndOdo: domain.Ptr(endOdo),
				StartOdoSource: domain.SourcePhoto, EndOdoSource: domain.SourcePhoto,
				StartPhotoHash: &sh, EndPhotoHash: &eh,
				StartReading: domain.ReadingDone, EndReading: domain.ReadingDone,
				OdoAi: domain.OdoAiPair{
					Start: &domain.OdoAi{Value: domain.Ptr(startOdo), Confidence: "high", DisplayRead: "ODO"},
					End:   &domain.OdoAi{Value: domain.Ptr(endOdo), Confidence: "high", DisplayRead: "ODO"},
				},
				Usage: "general", Status: domain.TripCompleted, ReviewStatus: "unconfirmed",
				StartPhotoPolicy: domain.PolicyConditional, ConditionalHours: 12, StartPhotoConditions: []string{},
				ReturnDate: start.Format("2006-01-02"), Checks: []domain.TripCheck{},
				Stops: []string{}, Fuels: []domain.Fuel{}, ReturnDateHistory: []domain.ReturnDateChange{}, Edits: []domain.TripEdit{},
			}
			id, err := tx.NextID("trips", "T")
			if err != nil {
				return err
			}
			t.ID = id
			wd.judge(t, now)
			markOrganized(t, now)
			if confirmed {
				confirm(t, "E06", end.Add(30*time.Minute))
			}
			if err := tx.PutTrip(t); err != nil {
				return err
			}
			wd.replaceTrip(*t)
			return nil
		}

		// Three clean single-day corporate trips to "평택 사업장" (45, 46, 46 km)
		// establish a 46 km median even alongside T01 (58 km).
		if err := saveCompleted(cars["V17"], have["E02"], atDay(-6, 9, 0), atDay(-6, 10, 20), 34100, 34145, "평택 사업장", true, "v17-1"); err != nil {
			return err
		}
		if err := saveCompleted(cars["V17"], have["E03"], atDay(-5, 13, 30), atDay(-5, 14, 50), 34145, 34191, "평택 사업장", true, "v17-2"); err != nil {
			return err
		}
		if err := saveCompleted(cars["V17"], have["E02"], atDay(-3, 10, 0), atDay(-3, 11, 20), 34191, 34237, "평택 사업장", true, "v17-3"); err != nil {
			return err
		}
		// S1 outlier: 132 km to "평택 사업장" → USUAL_FAR (check).
		if err := saveCompleted(cars["V17"], have["E02"], atDay(-1, 9, 0), atDay(-1, 12, 20), 34237, 34369, "평택 사업장", false, "v17-far"); err != nil {
			return err
		}
		// S3/S4 organize_overdue: arrived 4 days ago without a destination.
		if err := saveCompleted(cars["V18"], have["E05"], atDay(-4, 14, 0), atDay(-4, 15, 10), 12400, 12438, "", false, "v18-overdue"); err != nil {
			return err
		}

		seeded = true
		return tx.PutKV(redesignScenarioFlag, map[string]string{"at": ts(now)})
	})
	return seeded, err
}
