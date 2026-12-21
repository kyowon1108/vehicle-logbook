package api

import (
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/fleet"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// Reasons a corporate car cannot be booked for a time range (새 예약의 "쓸 수 없는 차").
const (
	optionInUse             = "in_use"             // 운행 중 ○○님
	optionReserved          = "reserved"           // 다른 예약 있음 · ○○님
	optionMaintenance       = "maintenance"        // 정비 중
	optionInspectionExpired = "inspection_expired" // 검사 만료
)

// inspectionExpired reports whether the statutory inspection window (due date
// + 31 days) has ended before the booking day starts, by the same expiry the
// alerts and legalAlert use (fleet.InspectionDueOf: vehicle date or the newest
// 정기검사 record). The booking screen lists such cars as not usable; POST
// /api/reservations does not refuse them (17-final-scope 1.3: inform, do not
// block).
func (w *world) inspectionExpired(v domain.Vehicle, start time.Time) bool {
	return fleet.InspectionExpired(v, recordsOf(w.maintenance, v.ID), start)
}

type reservationOption struct {
	Vehicle      domain.Vehicle      `json:"vehicle"`
	Available    bool                `json:"available"`
	Reason       string              `json:"reason"`
	EmployeeName string              `json:"employeeName"`
	Reservation  *domain.Reservation `json:"reservation"`
}

type reservationOptions struct {
	From    string              `json:"from"`
	To      string              `json:"to"`
	Options []reservationOption `json:"options"`
	// EmployeeConflict is the asker's own blocking reservation (on any car)
	// overlapping the range: the screen warns before they pick a car.
	EmployeeConflict *domain.Reservation `json:"employeeConflict"`
}

// GET /api/reservations/options?from=&to=&employeeId=&excludeReservationId=
//
// Every bookable corporate car for the range, split into available and not,
// with the reason. The same checks as POST /api/reservations, in the order
// the screen shows them: maintenance, inspection, running trip, other booking.
func (s *Server) reservationOptionsHandler(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	from, ok := domain.ParseTime(q.Get("from"))
	if !ok {
		return badField("from", "from 형식 오류")
	}
	to, ok := domain.ParseTime(q.Get("to"))
	if !ok {
		return badField("to", "to 형식 오류")
	}
	if !to.After(from) {
		return errf(http.StatusBadRequest, "RESERVATION_END_BEFORE_START", "반납 시각이 출발 시각보다 늦어야 합니다")
	}
	if err := checkDateSpan(from, to); err != nil {
		return err
	}
	emp := strings.TrimSpace(q.Get("employeeId"))
	exclude := strings.TrimSpace(q.Get("excludeReservationId"))
	now := s.now()
	out := reservationOptions{From: domain.FormatTime(from), To: domain.FormatTime(to), Options: []reservationOption{}}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		for _, v := range wd.vehicles {
			if v.Kind != "corporate" || v.DeletedAt != nil || !v.Selectable() {
				continue
			}
			o := reservationOption{Vehicle: wd.vehicleView(v), Available: true}
			switch {
			case v.Status == "maintenance":
				o.Available, o.Reason = false, optionMaintenance
			case wd.inspectionExpired(v, from):
				o.Available, o.Reason = false, optionInspectionExpired
			default:
				if c := findOpenTripConflict(wd, v.ID, from, to, exclude, now); c != nil {
					res := wd.reservationView(c.Reservation)
					o.Available, o.Reason, o.EmployeeName, o.Reservation = false, optionInUse, res.EmployeeName, &res
				} else if c := findConflict(wd, v.ID, from, to, exclude, now); c != nil {
					res := wd.reservationView(c.Reservation)
					o.Available, o.Reason, o.EmployeeName, o.Reservation = false, optionReserved, res.EmployeeName, &res
				}
			}
			out.Options = append(out.Options, o)
		}
		sort.SliceStable(out.Options, func(i, j int) bool {
			a, b := out.Options[i], out.Options[j]
			if a.Available != b.Available {
				return a.Available
			}
			return a.Vehicle.ID < b.Vehicle.ID
		})
		if emp != "" {
			if c := findEmployeeConflict(wd.reservations, emp, "", from, to, exclude); c != nil {
				res := wd.reservationView(c.Reservation)
				out.EmployeeConflict = &res
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
