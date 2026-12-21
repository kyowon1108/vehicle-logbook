package api

// 월 현황 및 공통 집계 (docs/plan/12-redesign-spec.md §3 S4):
//
//	GET /api/admin/overview?month=2026-12[&kind=corporate|personal]
//
// Counts trips by departure date in KST, excluding cancelled trips from totals,
// review waiting counts, request targets and gaps. /api/stats and
// /api/trips/export/preview use summarizePeriodTrips so all three endpoints
// report identical numbers for the same scope.

import (
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/fleet"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const countingBasis = "출발일 기준 · 취소 제외"

type overviewTrips struct {
	Total      int `json:"total"`
	Done       int `json:"done"`
	InProgress int `json:"inProgress"`
	InUse      int `json:"inUse"`
	Late       int `json:"late"`
	Cancelled  int `json:"cancelled"`
	Confirmed  int `json:"confirmed"`
}

type overviewReview struct {
	Waiting  int `json:"waiting"`
	Mismatch int `json:"mismatch"`
	Check    int `json:"check"`
}

type overviewGaps struct {
	Count int `json:"count"`
	Km    int `json:"km"`
}

type overviewRequestTargets struct {
	Count   int            `json:"count"`
	People  int            `json:"people"`
	ByKind  map[string]int `json:"byKind"`
	TripIDs []string       `json:"tripIds"`
}

type overviewOverdueReturn struct {
	ReservationID string  `json:"reservationId"`
	TripID        *string `json:"tripId,omitempty"`
	VehicleID     string  `json:"vehicleId"`
	Plate         string  `json:"plate"`
	Model         string  `json:"model"`
	EmployeeID    string  `json:"employeeId"`
	EmployeeName  string  `json:"employeeName"`
	Department    string  `json:"department"`
	EndAt         string  `json:"endAt"`
	MinutesLate   int     `json:"minutesLate"`
}

type overviewOutNow struct {
	TripID       string `json:"tripId"`
	VehicleID    string `json:"vehicleId"`
	Plate        string `json:"plate"`
	Model        string `json:"model"`
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	Department   string `json:"department"`
	StartAt      string `json:"startAt"`
	Destination  string `json:"destination"`
	ReturnDue    string `json:"returnDue"`
	Overdue      bool   `json:"overdue"`
}

type overviewVehicle struct {
	VehicleID      string `json:"vehicleId"`
	Plate          string `json:"plate"`
	Model          string `json:"model"`
	Kind           string `json:"kind"`
	Trips          int    `json:"trips"`
	InProgress     int    `json:"inProgress"`
	Km             int    `json:"km"`
	Waiting        int    `json:"waiting"`
	Gaps           int    `json:"gaps"`
	RequestTargets int    `json:"requestTargets"`
}

type overviewPerson struct {
	EmployeeID     string `json:"employeeId"`
	Name           string `json:"name"`
	Department     string `json:"department"`
	Trips          int    `json:"trips"`
	InProgress     int    `json:"inProgress"`
	Km             int    `json:"km"`
	Waiting        int    `json:"waiting"`
	RequestTargets int    `json:"requestTargets"`
}

type overviewResponse struct {
	Month           string                  `json:"month"`
	Basis           string                  `json:"basis"`
	TotalKm         int                     `json:"totalKm"`
	Trips           overviewTrips           `json:"trips"`
	Review          overviewReview          `json:"review"`
	RequestTargets  overviewRequestTargets  `json:"requestTargets"`
	Gaps            overviewGaps            `json:"gaps"`
	OverdueReturns  []overviewOverdueReturn `json:"overdueReturns"`
	OutNow          []overviewOutNow        `json:"outNow"`
	Vehicles        []overviewVehicle       `json:"vehicles"`
	People          []overviewPerson        `json:"people"`
	LegalAlertCount int                     `json:"legalAlertCount"`
}

type periodSummary struct {
	TotalKm int
	Trips   overviewTrips
	Review  overviewReview
	Gaps    overviewGaps
}

// isWaitingTrip is the single canonical definition of "확인 대기" (DSP-243, 17-final-scope.md §3.1):
// non-cancelled, unconfirmed (reviewStatus != "confirmed"), and check or mismatch
// (open trips with check/mismatch included; ok and info-only excluded).
// isWaitingTrip counts only finished trips, like the web's isWaitingTrip: an open
// trip past its return time is "반납 지연" on the dispatch board, not 확인 대기.
func isWaitingTrip(t domain.Trip) bool {
	if t.Cancelled() || t.Open() || (t.Status != "" && t.Status != domain.TripCompleted) {
		return false
	}
	return t.ReviewStatus != "confirmed" &&
		(t.Level == rules.LevelCheck || t.Level == rules.LevelMismatch)
}

// classifyOpenTrip is the single canonical definition of "운행 중"(inUse) vs
// "반납 지연"(late) for an open trip at now (DSP-202, DSP-204, 17-final-scope.md §3.2).
// Non-open or cancelled trips return (false, false); total running trips = inUse + late.
func classifyOpenTrip(t domain.Trip, reservations []domain.Reservation, now time.Time) (inUse, late bool) {
	if t.Cancelled() || !t.Open() {
		return false, false
	}
	if !now.IsZero() {
		if sch, ok := rules.CheckReturn(t, reservations, now); ok && sch.Overdue {
			return false, true
		}
		return true, false
	}
	if hasCheck(t.Checks, "OPEN_TOO_LONG") {
		return false, true
	}
	return true, false
}

// tripDistanceKm returns the recorded trip distance of a finished, non-cancelled
// trip only; open trips, trips missing odometer endpoints, and unrecorded gaps
// never contribute to distance totals (AX-02).
func tripDistanceKm(t domain.Trip) int {
	if t.Cancelled() || t.Open() || (t.Status != "" && t.Status != domain.TripCompleted) {
		return 0
	}
	if t.IsRoute() {
		if t.DistanceKm != nil && *t.DistanceKm > 0 {
			return *t.DistanceKm
		}
		return 0
	}
	if t.StartOdo != nil && t.EndOdo != nil {
		if d := *t.EndOdo - *t.StartOdo; d > 0 {
			return d
		}
		return 0
	}
	return 0
}

// summarizePeriodTrips aggregates viewed trips in a period against allWorld
// (used for ODO_GAP km lookup across period boundaries) and reservations at now.
func summarizePeriodTrips(inPeriod []domain.Trip, allWorld []domain.Trip, reservations []domain.Reservation, now time.Time) periodSummary {
	var s periodSummary
	gaps := gapKms(allWorld)
	for _, t := range inPeriod {
		if t.Cancelled() {
			s.Trips.Cancelled++
			continue
		}
		s.Trips.Total++
		if inUse, late := classifyOpenTrip(t, reservations, now); inUse || late {
			s.Trips.InProgress++
			if late {
				s.Trips.Late++
			} else {
				s.Trips.InUse++
			}
		} else {
			s.Trips.Done++
		}
		if t.ReviewStatus == "confirmed" {
			s.Trips.Confirmed++
		}
		s.TotalKm += tripDistanceKm(t)
		if isWaitingTrip(t) {
			switch t.Level {
			case rules.LevelMismatch:
				s.Review.Mismatch++
				s.Review.Waiting++
			case rules.LevelCheck:
				s.Review.Check++
				s.Review.Waiting++
			}
		}
		if km, ok := gaps[t.ID]; ok {
			s.Gaps.Count++
			s.Gaps.Km += km
		}
	}
	return s
}

func parseMonthParam(raw string, now time.Time) (string, time.Time, time.Time, *apiError) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		raw = now.In(domain.KST).Format("2006-01")
	}
	if len(raw) != 7 {
		return "", time.Time{}, time.Time{}, badField("month", "month는 YYYY-MM 형식입니다: %s", raw)
	}
	m, err := time.ParseInLocation("2006-01", raw, domain.KST)
	if err != nil {
		return "", time.Time{}, time.Time{}, badField("month", "month는 YYYY-MM 형식입니다: %s", raw)
	}
	start := time.Date(m.Year(), m.Month(), 1, 0, 0, 0, 0, domain.KST)
	end := start.AddDate(0, 1, 0).Add(-time.Nanosecond)
	return start.Format("2006-01"), start, end, nil
}

// GET /api/admin/overview?month=2026-12[&kind=corporate|personal]
func (s *Server) adminOverview(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	now := s.now()
	month, mStart, mEnd, perr := parseMonthParam(q.Get("month"), now)
	if perr != nil {
		return perr
	}
	kind := strings.TrimSpace(q.Get("kind"))
	if kind == "" {
		kind = "corporate"
	}
	if kind != "corporate" && kind != "personal" {
		return badField("kind", "kind는 corporate 또는 personal")
	}

	out := overviewResponse{
		Month: month,
		Basis: countingBasis,
		RequestTargets: overviewRequestTargets{
			ByKind: map[string]int{
				domain.RequestArrivalMissing:   0,
				domain.RequestDestinationEmpty: 0,
				domain.RequestSupplement:       0,
				domain.RequestOrganizeOverdue:  0,
				domain.RequestMismatch:         0,
			},
			TripIDs: []string{},
		},
		OverdueReturns: []overviewOverdueReturn{},
		OutNow:         []overviewOutNow{},
		Vehicles:       []overviewVehicle{},
		People:         []overviewPerson{},
	}

	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		allViewed := make([]domain.Trip, len(wd.trips))
		openByID := map[string]domain.Trip{}
		for i, raw := range wd.trips {
			v := wd.tripView(raw, now)
			if emp, ok := wd.employees[v.EmployeeID]; ok {
				if v.EmployeeName == "" {
					v.EmployeeName = emp.Name
				}
				if v.Department == "" {
					v.Department = emp.Department
				}
			}
			allViewed[i] = v
			if v.Open() {
				openByID[v.ID] = v
			}
		}

		var inMonth []domain.Trip
		for _, v := range allViewed {
			st, ok := domain.ParseTime(v.StartedAt)
			if !ok || st.Before(mStart) || st.After(mEnd) {
				continue
			}
			if kind != "" && v.Kind != kind {
				continue
			}
			inMonth = append(inMonth, v)
		}

		sum := summarizePeriodTrips(inMonth, allViewed, wd.reservations, now)
		out.TotalKm = sum.TotalKm
		out.Trips = sum.Trips
		out.Review = sum.Review
		out.Gaps = sum.Gaps

		gaps := gapKms(allViewed)
		vMap := map[string]*overviewVehicle{}
		getVeh := func(id string, t *domain.Trip) *overviewVehicle {
			if ov, ok := vMap[id]; ok {
				return ov
			}
			ov := &overviewVehicle{VehicleID: id}
			if veh, ok := wd.vehicles[id]; ok {
				ov.Plate, ov.Model, ov.Kind = veh.PlateNo, veh.Model, veh.Kind
			} else if t != nil {
				ov.Plate, ov.Model, ov.Kind = t.PlateNo, t.Model, t.Kind
			}
			vMap[id] = ov
			return ov
		}
		if kind == "" || kind == "corporate" {
			for id, veh := range wd.vehicles {
				if veh.Kind == "corporate" && veh.DeletedAt == nil {
					getVeh(id, nil)
				}
			}
		}

		pMap := map[string]*overviewPerson{}
		getPerson := func(t domain.Trip) *overviewPerson {
			if op, ok := pMap[t.EmployeeID]; ok {
				return op
			}
			op := &overviewPerson{EmployeeID: t.EmployeeID, Name: t.EmployeeName, Department: t.Department}
			if emp, ok := wd.employees[t.EmployeeID]; ok {
				op.Name, op.Department = emp.Name, emp.Department
			}
			pMap[t.EmployeeID] = op
			return op
		}

		targetPeople := map[string]bool{}
		for i := range inMonth {
			v := inMonth[i]
			if v.Cancelled() {
				continue
			}
			ov := getVeh(v.VehicleID, &v)
			op := getPerson(v)
			if v.Open() {
				ov.InProgress++
				op.InProgress++
			} else {
				ov.Trips++
				op.Trips++
				dist := tripDistanceKm(v)
				ov.Km += dist
				op.Km += dist
			}
			if isWaitingTrip(v) {
				ov.Waiting++
				op.Waiting++
			}
			if _, ok := gaps[v.ID]; ok {
				ov.Gaps++
			}
			if rkind, ok := wd.requestTargetKind(v, now); ok {
				out.RequestTargets.Count++
				out.RequestTargets.ByKind[rkind]++
				out.RequestTargets.TripIDs = append(out.RequestTargets.TripIDs, v.ID)
				targetPeople[v.EmployeeID] = true
				ov.RequestTargets++
				op.RequestTargets++
			}
		}
		out.RequestTargets.People = len(targetPeople)

		// Live outNow: every currently open trip (matching kind filter if given).
		for _, v := range allViewed {
			if !v.Open() || (kind != "" && v.Kind != kind) {
				continue
			}
			dest := strings.TrimSpace(v.Destination)
			if dest == "" {
				dest = v.SuggestedDestination
			}
			returnDue := v.ReturnDate
			_, overdue := classifyOpenTrip(v, wd.reservations, now)
			if sch, ok := rules.CheckReturn(v, wd.reservations, now); ok {
				if sch.Reservation != nil {
					returnDue = sch.Reservation.EndAt
				} else if returnDue == "" {
					returnDue = sch.ReturnDay
				}
			}
			out.OutNow = append(out.OutNow, overviewOutNow{
				TripID:       v.ID,
				VehicleID:    v.VehicleID,
				Plate:        v.PlateNo,
				Model:        v.Model,
				EmployeeID:   v.EmployeeID,
				EmployeeName: v.EmployeeName,
				Department:   v.Department,
				StartAt:      v.StartedAt,
				Destination:  dest,
				ReturnDue:    returnDue,
				Overdue:      overdue,
			})
		}
		sort.SliceStable(out.OutNow, func(i, j int) bool {
			return domain.MustTime(out.OutNow[i].StartAt).Before(domain.MustTime(out.OutNow[j].StartAt))
		})

		// Live overdueReturns: in-use reservations (or reservations linked to a
		// still-open trip) that have passed the unified overdue deadline (endAt + 30min).
		for _, rawRes := range wd.reservations {
			rv := wd.reservationView(rawRes)
			if rv.Status == "cancelled" || rv.Status == "cancelled_by_admin" || rv.Status == "returned" {
				continue
			}
			if kind != "" {
				if veh, ok := wd.vehicles[rv.VehicleID]; ok && veh.Kind != kind {
					continue
				}
			}
			stillOut := rv.Status == "in_use"
			var tripID *string
			if rv.TripID != nil {
				if _, open := openByID[*rv.TripID]; open {
					stillOut = true
					cp := *rv.TripID
					tripID = &cp
				} else {
					stillOut = false
				}
			}
			if !stillOut {
				continue
			}
			endAt, ok := domain.ParseTime(rv.EndAt)
			if !ok {
				continue
			}
			isLate, mins := rules.IsReservationOverdue(endAt, now)
			if !isLate {
				continue
			}
			out.OverdueReturns = append(out.OverdueReturns, overviewOverdueReturn{
				ReservationID: rv.ID,
				TripID:        tripID,
				VehicleID:     rv.VehicleID,
				Plate:         rv.PlateNo,
				Model:         rv.Model,
				EmployeeID:    rv.EmployeeID,
				EmployeeName:  rv.EmployeeName,
				Department:    rv.Department,
				EndAt:         rv.EndAt,
				MinutesLate:   mins,
			})
		}
		sort.SliceStable(out.OverdueReturns, func(i, j int) bool {
			if out.OverdueReturns[i].MinutesLate != out.OverdueReturns[j].MinutesLate {
				return out.OverdueReturns[i].MinutesLate > out.OverdueReturns[j].MinutesLate
			}
			return out.OverdueReturns[i].ReservationID < out.OverdueReturns[j].ReservationID
		})

		for _, ov := range vMap {
			out.Vehicles = append(out.Vehicles, *ov)
		}
		sort.SliceStable(out.Vehicles, func(i, j int) bool {
			if out.Vehicles[i].Km != out.Vehicles[j].Km {
				return out.Vehicles[i].Km > out.Vehicles[j].Km
			}
			return domain.IDLess(out.Vehicles[i].VehicleID, out.Vehicles[j].VehicleID)
		})

		for _, op := range pMap {
			out.People = append(out.People, *op)
		}
		sort.SliceStable(out.People, func(i, j int) bool {
			if out.People[i].Km != out.People[j].Km {
				return out.People[i].Km > out.People[j].Km
			}
			return domain.IDLess(out.People[i].EmployeeID, out.People[j].EmployeeID)
		})

		// Legal alert badge count (S6, A1).
		maint, err := tx.Maintenance()
		if err != nil {
			return err
		}
		var allAlerts []fleet.Alert
		for id, rawVeh := range wd.vehicles {
			vv := wd.vehicleView(rawVeh)
			recs := fillRecordOdo(recordsOf(maint, id), wd.trips, vv)
			allAlerts = append(allAlerts, fleet.Alerts(vv, recs, now)...)
		}
		out.LegalAlertCount = fleet.BadgeCount(allAlerts)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
