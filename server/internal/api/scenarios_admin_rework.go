package api

// Demo data for the admin screens (docs/plan/17-final-scope.md §2):
//   - Dispatch timetable (today):
//     * 2 late cars: V03 (with reservation R04, once past 2026-12-19 15:00) and V10 (without reservation)
//     * 1 multi-day in-use car: V09 (from scenarios.go)
//     * 3–4 scheduled reservations today (future slots on today)
//     * 3 returned trips today, one with an empty destination (returned_untidy)
//     * 1 unrecorded odometer gap today (V08)
//   - Monthly ledger:
//     * 1 done car (V04, all checks confirmed so waiting == 0)

import (
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const adminReworkScenarioFlag = "seed-scenarios-admin-rework"

func (s *Server) seedAdminReworkScenario(now time.Time) (bool, error) {
	now = now.In(domain.KST)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, domain.KST)
	todayStr := today.Format("2006-01-02")
	curMonth := today.Format("2006-01")
	atToday := func(h, m int) time.Time {
		return time.Date(today.Year(), today.Month(), today.Day(), h, m, 0, 0, domain.KST)
	}
	ts := func(t time.Time) string { return domain.FormatTime(t) }
	seeded := false

	err := s.st.Do(func(tx *store.Tx) error {
		if flag, err := tx.KV(adminReworkScenarioFlag); err != nil || flag != nil {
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
		for _, id := range []string{"E01", "E02", "E03", "E05", "E06"} {
			if _, ok := have[id]; !ok {
				return nil
			}
		}
		for _, vid := range []string{"V02", "V03", "V04", "V07", "V08", "V17", "V18"} {
			v, err := tx.Vehicle(vid)
			if err != nil {
				return err
			}
			if v == nil {
				return nil
			}
		}

		wd, err := loadWorldAt(tx, now)
		if err != nil {
			return err
		}

		saveTrip := func(vehID string, emp domain.Employee, start, end time.Time, startOdo, endOdo int, startSrc, dest string, confirmed bool, resID *string, hashTag string) (string, error) {
			v := wd.vehicles[vehID]
			ended := ts(end)
			eh := "demo-rework-" + hashTag + "-e"
			t := &domain.Trip{
				VehicleID: v.ID, Kind: v.Kind, PlateNo: v.PlateNo, Model: v.Model,
				EmployeeID: emp.ID, EmployeeName: emp.Name, Department: emp.Department,
				Origin: "용인 본사", Destination: dest,
				StartedAt: ts(start), EndedAt: &ended,
				StartOdo: domain.Ptr(startOdo), EndOdo: domain.Ptr(endOdo),
				StartOdoSource: startSrc, EndOdoSource: domain.SourcePhoto,
				EndPhotoHash: &eh, EndReading: domain.ReadingDone,
				OdoAi: domain.OdoAiPair{
					End: &domain.OdoAi{Value: domain.Ptr(endOdo), Confidence: "high", DisplayRead: "ODO"},
				},
				ReservationID: resID,
				Usage:         "general", Status: domain.TripCompleted, ReviewStatus: "unconfirmed",
				StartPhotoPolicy: domain.PolicyConditional, ConditionalHours: 12, StartPhotoConditions: []string{},
				ReturnDate: start.Format("2006-01-02"), Checks: []domain.TripCheck{},
				Stops: []string{}, Fuels: []domain.Fuel{}, ReturnDateHistory: []domain.ReturnDateChange{}, Edits: []domain.TripEdit{},
			}
			if startSrc == domain.SourcePhoto {
				sh := "demo-rework-" + hashTag + "-s"
				t.StartPhotoHash = &sh
				t.StartReading = domain.ReadingDone
				t.OdoAi.Start = &domain.OdoAi{Value: domain.Ptr(startOdo), Confidence: "high", DisplayRead: "ODO"}
			}
			id, err := tx.NextID("trips", "T")
			if err != nil {
				return "", err
			}
			t.ID = id
			wd.judge(t, now)
			markOrganized(t, now)
			if confirmed {
				confirm(t, "E06", end.Add(15*time.Minute))
			}
			if err := tx.PutTrip(t); err != nil {
				return "", err
			}
			wd.replaceTrip(*t)
			return id, nil
		}

		// 1. Today's 3 returned trips (one without destination) + 1 unrecorded gap today on V08.
		var v02ResID *string
		v02Emp := have["E02"]
		if todayStr == "2026-12-21" {
			if r10, err := tx.Reservation("R10"); err == nil && r10 != nil && r10.TripID == nil && r10.VehicleID == "V02" {
				rid := r10.ID
				v02ResID = &rid
				v02Emp = have["E01"]
			}
		}
		v02Tid, err := saveTrip("V02", v02Emp, atToday(7, 30), atToday(8, 25), 40108, 40144, domain.SourcePhoto, "판교 연구소", true, v02ResID, "v02-ret")
		if err != nil {
			return err
		}
		if v02ResID != nil {
			if err := setReservation(tx, wd, v02ResID, "returned", &v02Tid, atToday(8, 25)); err != nil {
				return err
			}
		}

		// V08: previous trip ended yesterday at 52,421 → starting today at 52,455 creates a 34 km gap today.
		if _, err := saveTrip("V08", have["E03"], atToday(8, 0), atToday(9, 5), 52455, 52485, domain.SourcePhoto, "수원 센터", false, nil, "v08-gap"); err != nil {
			return err
		}

		// V17: returned today without destination (returned_untidy).
		if _, err := saveTrip("V17", have["E02"], atToday(8, 15), atToday(9, 10), 34369, 34394, domain.SourceCarried, "", false, nil, "v17-untidy"); err != nil {
			return err
		}

		// 2. Today's scheduled reservations (3–4 items, kept ahead of now so their state is "scheduled").
		addScheduled := func(vehID string, emp domain.Employee, start, end time.Time, dest string) error {
			rid, err := tx.NextID("reservations", "R")
			if err != nil {
				return err
			}
			v := wd.vehicles[vehID]
			res := &domain.Reservation{
				ID:           rid,
				VehicleID:    v.ID,
				PlateNo:      v.PlateNo,
				Model:        v.Model,
				EmployeeID:   emp.ID,
				EmployeeName: emp.Name,
				Department:   emp.Department,
				StartAt:      ts(start),
				EndAt:        ts(end),
				Destination:  dest,
				Usage:        "general",
				Status:       "active",
				UpdatedAt:    ts(now),
			}
			if err := tx.PutReservation(res); err != nil {
				return err
			}
			wd.reservations = append(wd.reservations, *res)
			return nil
		}

		if todayStr == "2026-12-19" {
			s0 := atToday(16, 30)
			if !now.Before(s0) {
				s0 = now.Add(30 * time.Minute).Truncate(time.Minute)
			}
			e0 := s0.Add(90 * time.Minute)
			if dayEnd := today.AddDate(0, 0, 1).Add(-5 * time.Minute); e0.After(dayEnd) {
				e0 = dayEnd
			}
			if e0.After(s0) {
				if err := addScheduled("V07", have["E02"], s0, e0, "판교 연구소"); err != nil {
					return err
				}
			}
		} else {
			type slotSpec struct {
				vehID   string
				empID   string
				startH  int
				startM  int
				durMins int
				dest    string
			}
			specs := []slotSpec{
				{vehID: "V03", empID: "E01", startH: 11, startM: 0, durMins: 90, dest: "판교 연구소"},
				{vehID: "V07", empID: "E02", startH: 13, startM: 30, durMins: 120, dest: "판교 연구소"},
				{vehID: "V08", empID: "E05", startH: 15, startM: 0, durMins: 120, dest: "오창 공장"},
				{vehID: "V18", empID: "E03", startH: 16, startM: 30, durMins: 120, dest: "평택 사업장"},
			}
			dayLimit := today.AddDate(0, 0, 1).Add(-5 * time.Minute)
			for idx, sp := range specs {
				stTime := atToday(sp.startH, sp.startM)
				if !now.Before(stTime) {
					stTime = now.Add(time.Duration(15+idx*10) * time.Minute).Truncate(time.Minute)
				}
				if !stTime.Before(dayLimit) {
					stTime = dayLimit.Add(-15 * time.Minute)
				}
				enTime := stTime.Add(time.Duration(sp.durMins) * time.Minute)
				if enTime.After(dayLimit) {
					enTime = dayLimit
				}
				if enTime.After(stTime) {
					if err := addScheduled(sp.vehID, have[sp.empID], stTime, enTime, sp.dest); err != nil {
						return err
					}
				}
			}
		}

		// 3. Confirm V04's trips (T09, T10) so V04 has waiting == 0 (state: "done").
		nowStr := ts(now)
		for i := range wd.trips {
			tr := wd.trips[i]
			if tr.Cancelled() || tr.VehicleID != "V04" {
				continue
			}
			if tr.ReviewStatus != "confirmed" && confirmable(&tr) {
				confirm(&tr, "E06", now)
				if err := tx.PutTrip(&tr); err != nil {
					return err
				}
				wd.trips[i] = tr
			}
		}
		if curMonth != "2026-12" {
			v04Day := today.AddDate(0, 0, -1)
			if v04Day.Format("2006-01") != curMonth {
				v04Day = today
			}
			v04Start := time.Date(v04Day.Year(), v04Day.Month(), v04Day.Day(), 7, 10, 0, 0, domain.KST)
			v04End := time.Date(v04Day.Year(), v04Day.Month(), v04Day.Day(), 7, 50, 0, 0, domain.KST)
			if _, err := saveTrip("V04", have["E05"], v04Start, v04End, 8105, 8130, domain.SourcePhoto, "수원 센터", true, nil, "v04-cur"); err != nil {
				return err
			}
		}
		if now.Before(time.Date(2026, 12, 1, 0, 0, 0, 0, domain.KST)) {
			rid, err := tx.NextID("reservations", "R")
			if err != nil {
				return err
			}
			tid, err := tx.NextID("trips", "T")
			if err != nil {
				return err
			}
			v01 := wd.vehicles["V01"]
			emp := have["E02"]
			yStart := today.AddDate(0, 0, -1).Add(10 * time.Hour)
			yEnd := today.AddDate(0, 0, -1).Add(15 * time.Hour)
			res := &domain.Reservation{
				ID:           rid,
				VehicleID:    v01.ID,
				PlateNo:      v01.PlateNo,
				Model:        v01.Model,
				EmployeeID:   emp.ID,
				EmployeeName: emp.Name,
				Department:   emp.Department,
				StartAt:      ts(yStart),
				EndAt:        ts(yEnd),
				Destination:  "수원 센터",
				Usage:        "general",
				Status:       "in_use",
				TripID:       &tid,
				UpdatedAt:    ts(yStart),
			}
			if err := tx.PutReservation(res); err != nil {
				return err
			}
			wd.reservations = append(wd.reservations, *res)
			sh := "demo-rework-v01-late-s"
			lateTrip := &domain.Trip{
				ID: tid, VehicleID: v01.ID, Kind: v01.Kind, PlateNo: v01.PlateNo, Model: v01.Model,
				EmployeeID: emp.ID, EmployeeName: emp.Name, Department: emp.Department,
				Origin: "용인 본사", Destination: "수원 센터",
				StartedAt: ts(yStart), StartOdo: domain.Ptr(24900), StartOdoSource: domain.SourcePhoto,
				StartPhotoHash: &sh, StartReading: domain.ReadingDone,
				OdoAi:            domain.OdoAiPair{Start: &domain.OdoAi{Value: domain.Ptr(24900), Confidence: "high", DisplayRead: "ODO"}},
				ReservationID:    &rid,
				Usage:            "general",
				Status:           domain.TripInUse,
				ReviewStatus:     "unconfirmed",
				StartPhotoPolicy: domain.PolicyConditional, ConditionalHours: 12, StartPhotoConditions: []string{},
				ReturnDate: yStart.Format("2006-01-02"), Checks: []domain.TripCheck{},
				Stops: []string{}, Fuels: []domain.Fuel{}, ReturnDateHistory: []domain.ReturnDateChange{}, Edits: []domain.TripEdit{},
			}
			wd.judge(lateTrip, now)
			markOrganized(lateTrip, now)
			if err := tx.PutTrip(lateTrip); err != nil {
				return err
			}
			wd.replaceTrip(*lateTrip)
		}

		seeded = true
		return tx.PutKV(adminReworkScenarioFlag, map[string]string{"at": nowStr})
	})
	return seeded, err
}
