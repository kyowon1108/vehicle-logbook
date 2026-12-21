package api

// Start photo decision (POL-201, docs/plan/09-api.md §3): whether starting
// this car now needs a photo, why, and what value a photo-less start would
// carry over. The same computation runs again inside the save (POL-212).

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// Condition codes (09-api.md §3.1).
const (
	condAlways          = "always"
	condNoHistory       = "no_history"
	condPrevOpen        = "prev_open"
	condPrevEndMissing  = "prev_end_missing"
	condHoursPassed     = "hours_passed"
	condUnrecordedRes   = "unrecorded_reservation"
	msgAlways           = "출발할 때마다 계기판 사진을 받습니다. 출발 계기판을 찍어 주세요."            // V2-04
	msgNoHistory        = "이 차의 운행 기록이 없습니다. 출발 계기판을 찍어 주세요."                // V2-03
	msgQuickNeedsStart  = "직전 기록에서 출발값을 이어받지 못했습니다. 출발할 때 누적 주행거리를 입력해 주세요." // V2-32
	timeLabel           = "1/2 15:04"
	reservationLeadTime = time.Hour
)

type startCondition struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type startCheck struct {
	VehicleID         string           `json:"vehicleId"`
	Kind              string           `json:"kind"`
	Policy            string           `json:"policy"`
	ConditionalHours  int              `json:"conditionalHours"`
	PhotoRequired     bool             `json:"photoRequired"`
	Conditions        []startCondition `json:"conditions"`
	CarriedOdo        *int             `json:"carriedOdo"`
	CarriedFromTripID *string          `json:"carriedFromTripId"`
	LastEndedAt       *string          `json:"lastEndedAt"`
	PrevTrip          *domain.OpenTrip `json:"prevTrip"`
	ReturnDate        string           `json:"returnDate"`
	ReservationID     *string          `json:"reservationId"`
}

func (c startCheck) codes() []string {
	out := []string{}
	for _, x := range c.Conditions {
		out = append(out, x.Code)
	}
	return out
}

func prevOpenMessage(p *domain.OpenTrip) string { // V2-02
	return fmt.Sprintf("%s님의 %s 출발 운행에 도착 기록이 없습니다. 계기판을 찍으면 그 값으로 앞 운행을 마무리합니다.",
		p.EmployeeName, domain.MustTime(p.StartedAt).Format(timeLabel))
}

func quickPrevOpenMessage(p *domain.OpenTrip) string { // V2-31
	return fmt.Sprintf("%s님의 %s 출발 운행이 끝나지 않아 출발값을 이어받지 못했습니다. 출발할 때 누적 주행거리를 입력해 주세요.",
		p.EmployeeName, domain.MustTime(p.StartedAt).Format(timeLabel))
}

// ownReservation is the employee's active booking of the car that covers
// at (from an hour before its start until its end), as the start uses it.
func (w *world) ownReservation(vehicleID, empID string, at time.Time) *domain.Reservation {
	if empID == "" {
		return nil
	}
	for i := range w.reservations {
		r := w.reservations[i]
		if r.VehicleID == vehicleID && r.EmployeeID == empID && r.Status == "active" &&
			!at.Before(domain.MustTime(r.StartAt).Add(-reservationLeadTime)) && at.Before(domain.MustTime(r.EndAt)) {
			return &r
		}
	}
	return nil
}

// lastArrived is the car's trip that arrived latest at or before at.
// Route-distance trips have no odometer values and are skipped (POL-206).
func (w *world) lastArrived(vehicleID string, at time.Time) *domain.Trip {
	var best *domain.Trip
	var bestAt time.Time
	for i := range w.trips {
		t := &w.trips[i]
		if t.VehicleID != vehicleID || t.Cancelled() || t.EndedAt == nil || t.IsRoute() {
			continue
		}
		e := domain.MustTime(*t.EndedAt)
		if e.After(at) {
			continue
		}
		if best == nil || e.After(bestAt) || (e.Equal(bestAt) && domain.MustTime(t.StartedAt).After(domain.MustTime(best.StartedAt))) {
			best, bestAt = t, e
		}
	}
	return best
}

// drivenAfter: a live odometer trip of the car started after at, or
// arrived after at (route-distance trips have no odometer, POL-206).
func (w *world) drivenAfter(vehicleID string, at time.Time) bool {
	for _, t := range w.trips {
		if t.VehicleID != vehicleID || t.Cancelled() || t.IsRoute() {
			continue
		}
		if domain.MustTime(t.StartedAt).After(at) || (t.EndedAt != nil && domain.MustTime(*t.EndedAt).After(at)) {
			return true
		}
	}
	return false
}

// startCheck computes POL-201 for empID starting v at at.
func (w *world) startCheck(v domain.Vehicle, empID string, at time.Time) startCheck {
	s := w.settings.WithDefaults()
	c := startCheck{VehicleID: v.ID, Kind: v.Kind, Policy: s.StartPhotoPolicy, Conditions: []startCondition{}}
	add := func(code, msg string) { c.Conditions = append(c.Conditions, startCondition{code, msg}) }

	last := w.lastArrived(v.ID, at)
	if last != nil {
		c.CarriedFromTripID, c.LastEndedAt = domain.Ptr(last.ID), domain.Ptr(*last.EndedAt)
		if last.EndOdo != nil {
			c.CarriedOdo = domain.Ptr(*last.EndOdo)
		}
	} else if stored, ok := w.vehicles[v.ID]; ok && stored.LastOdo != nil && !w.drivenAfter(v.ID, at) {
		// The registered value has no date: it is a start value only while
		// no trip of the car runs past at (a past at, or 다녀온 기록, could
		// otherwise carry a value read after it).
		c.CarriedOdo = domain.Ptr(*stored.LastOdo)
	}
	if o := w.openTripOf(v.ID, empID); o != nil {
		c.PrevTrip = w.openTripInfo(*o, w.now)
	} else if last != nil && last.EndOdo == nil {
		c.PrevTrip = w.openTripInfo(*last, w.now)
	}
	if r := w.ownReservation(v.ID, empID, at); r != nil {
		c.ReservationID = domain.Ptr(r.ID)
		c.ReturnDate = domain.MustTime(r.EndAt).Format("2006-01-02")
	} else {
		c.ReturnDate = at.In(domain.KST).Format("2006-01-02")
	}

	if v.Kind != "corporate" {
		// POL-201 is for company cars; personal cars keep the photo flow.
		c.Policy = domain.PolicyAlways
		add(condAlways, msgAlways)
		c.PhotoRequired = true
		return c
	}
	if c.Policy == domain.PolicyConditional {
		c.ConditionalHours = s.ConditionalHours
	}
	if c.Policy == domain.PolicyAlways {
		add(condAlways, msgAlways)
	}
	if last == nil && c.CarriedOdo == nil {
		add(condNoHistory, msgNoHistory)
	}
	if c.PrevTrip != nil && c.PrevTrip.Open {
		add(condPrevOpen, prevOpenMessage(c.PrevTrip))
	} else if c.PrevTrip != nil {
		add(condPrevEndMissing, fmt.Sprintf("%s님의 %s 출발 운행에 도착 누적 주행거리가 없습니다. 계기판을 찍으면 그 값으로 앞 운행을 마무리합니다.",
			c.PrevTrip.EmployeeName, domain.MustTime(c.PrevTrip.StartedAt).Format(timeLabel)))
	}
	if c.Policy == domain.PolicyConditional && last != nil {
		lastEnd := domain.MustTime(*last.EndedAt)
		if at.Sub(lastEnd) >= time.Duration(s.ConditionalHours)*time.Hour {
			add(condHoursPassed, fmt.Sprintf("직전 도착 뒤 %d시간이 지났습니다. 출발 계기판을 찍어 주세요.", s.ConditionalHours))
		}
		if r := w.unrecordedReservation(v.ID, empID, lastEnd, at); r != nil {
			rs, re := domain.MustTime(r.StartAt), domain.MustTime(r.EndAt)
			endLabel := re.Format("15:04")
			if re.Format("2006-01-02") != rs.Format("2006-01-02") {
				endLabel = re.Format(timeLabel)
			}
			name := r.EmployeeName
			if e, ok := w.employees[r.EmployeeID]; ok {
				name = e.Name
			}
			add(condUnrecordedRes, fmt.Sprintf("%s~%s %s님 예약의 운행 기록이 없습니다. 출발 계기판을 찍어 주세요.", rs.Format(timeLabel), endLabel, name))
		}
	}
	c.PhotoRequired = len(c.Conditions) > 0
	return c
}

// unrecordedReservation (POL-201 ⑤): another employee's booking of the car
// that ran between the last arrival and at, with no trip recorded for it.
func (w *world) unrecordedReservation(vehicleID, empID string, from, at time.Time) *domain.Reservation {
	for i := range w.reservations {
		r := w.reservations[i]
		if r.VehicleID != vehicleID || r.EmployeeID == empID || r.TripID != nil ||
			r.Status == "cancelled" || r.Status == "cancelled_by_admin" {
			continue
		}
		rs, ok1 := domain.ParseTime(r.StartAt)
		re, ok2 := domain.ParseTime(r.EndAt)
		if !ok1 || !ok2 || !rs.Before(at) || !re.After(from) {
			continue
		}
		recorded := false
		for _, t := range w.trips {
			if t.VehicleID != vehicleID || t.EmployeeID != r.EmployeeID || t.Cancelled() {
				continue
			}
			ts := domain.MustTime(t.StartedAt)
			te := at
			if t.EndedAt != nil {
				te = domain.MustTime(*t.EndedAt)
			}
			if ts.Before(re) && te.After(rs) {
				recorded = true
				break
			}
		}
		if !recorded {
			return &r
		}
	}
	return nil
}

// GET /api/vehicles/{id}/start-check?employeeId=&at=
func (s *Server) getStartCheck(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	emp := strings.TrimSpace(r.URL.Query().Get("employeeId"))
	at := s.now()
	if q := strings.TrimSpace(r.URL.Query().Get("at")); q != "" {
		t, ok := domain.ParseTime(q)
		if !ok {
			return badField("at", "at 형식 오류(ISO 8601)")
		}
		at = t
	}
	var out startCheck
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		v, ok := wd.vehicles[id]
		if !ok || v.DeletedAt != nil {
			return notFound("차량", id)
		}
		out = wd.startCheck(v, emp, at)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
