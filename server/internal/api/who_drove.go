package api

// 운전자 찾기 (docs/plan/12-redesign-spec.md §3 S2):
//
//	GET /api/admin/who-drove?plate=12가3456&at=2026-12-18T14:20
//
// Returns trips covering the timestamp (or, when none cover it, the single
// nearest trip within ±3 hours) together with reservations covering that
// timestamp. Either plate or vehicleId may filter to one car; when neither is
// given, all vehicles are searched. With one car and no covering trip, before
// and after carry that car's closest earlier and later trips (no window).

import (
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const whoDroveNearestWindow = 3 * time.Hour

type whoDroveTrip struct {
	TripID               string   `json:"tripId"`
	VehicleID            string   `json:"vehicleId"`
	PlateNo              string   `json:"plateNo"`
	Plate                string   `json:"plate"`
	Model                string   `json:"model"`
	EmployeeID           string   `json:"employeeId"`
	EmployeeName         string   `json:"employeeName"`
	Department           string   `json:"department"`
	StartAt              string   `json:"startAt"`
	EndAt                *string  `json:"endAt"`
	Origin               string   `json:"origin"`
	Destination          string   `json:"destination"`
	SuggestedDestination string   `json:"suggestedDestination,omitempty"`
	Stops                []string `json:"stops"`
	Status               string   `json:"status"`
	Match                string   `json:"match"` // covering | nearest | before | after
}

type whoDroveReservation struct {
	ID           string `json:"id"`
	VehicleID    string `json:"vehicleId"`
	PlateNo      string `json:"plateNo"`
	Plate        string `json:"plate"`
	Model        string `json:"model"`
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	Department   string `json:"department"`
	StartAt      string `json:"startAt"`
	EndAt        string `json:"endAt"`
	Destination  string `json:"destination"`
	Status       string `json:"status"`
}

type whoDroveResponse struct {
	At           string                `json:"at"`
	Vehicle      *domain.Vehicle       `json:"vehicle"`
	Trips        []whoDroveTrip        `json:"trips"`
	Reservations []whoDroveReservation `json:"reservations"`
	Before       *whoDroveTrip         `json:"before"`
	After        *whoDroveTrip         `json:"after"`
}

func cleanPlate(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) || r == '-' {
			return -1
		}
		return unicode.ToLower(r)
	}, s)
}

func findVehicleByQuery(wd *world, vehicleID, plate string) (*domain.Vehicle, bool) {
	vehicleID = strings.TrimSpace(vehicleID)
	wantPlate := cleanPlate(plate)
	if vehicleID == "" && wantPlate == "" {
		return nil, false
	}
	if vehicleID != "" {
		v, ok := wd.vehicles[vehicleID]
		if !ok {
			return nil, true
		}
		if wantPlate != "" && cleanPlate(v.PlateNo) != wantPlate {
			return nil, true
		}
		vv := wd.vehicleView(v)
		return &vv, true
	}
	var fallback *domain.Vehicle
	ids := make([]string, 0, len(wd.vehicles))
	for id := range wd.vehicles {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return domain.IDLess(ids[i], ids[j]) })
	for _, id := range ids {
		v := wd.vehicles[id]
		if cleanPlate(v.PlateNo) != wantPlate {
			continue
		}
		vv := wd.vehicleView(v)
		if v.DeletedAt == nil {
			return &vv, true
		}
		if fallback == nil {
			cp := vv
			fallback = &cp
		}
	}
	return fallback, true
}

func (s *Server) whoDrove(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	atRaw := strings.TrimSpace(q.Get("at"))
	if atRaw == "" {
		return badField("at", "조회할 일시(at)를 입력해 주세요")
	}
	at, ok := domain.ParseTime(atRaw)
	if !ok {
		return badField("at", "at 형식 오류: %s", atRaw)
	}
	now := s.now()
	out := whoDroveResponse{
		At:           domain.FormatTime(at),
		Trips:        []whoDroveTrip{},
		Reservations: []whoDroveReservation{},
	}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		veh, filtered := findVehicleByQuery(wd, q.Get("vehicleId"), q.Get("plate"))
		out.Vehicle = veh
		if filtered && veh == nil {
			return nil
		}

		toItem := func(t domain.Trip, match string) whoDroveTrip {
			v := wd.tripView(t, now)
			name, dept := v.EmployeeName, v.Department
			if emp, ok := wd.employees[v.EmployeeID]; ok {
				if name == "" {
					name = emp.Name
				}
				if dept == "" {
					dept = emp.Department
				}
			}
			return whoDroveTrip{
				TripID:               v.ID,
				VehicleID:            v.VehicleID,
				PlateNo:              v.PlateNo,
				Plate:                v.PlateNo,
				Model:                v.Model,
				EmployeeID:           v.EmployeeID,
				EmployeeName:         name,
				Department:           dept,
				StartAt:              v.StartedAt,
				EndAt:                v.EndedAt,
				Origin:               v.Origin,
				Destination:          v.Destination,
				SuggestedDestination: v.SuggestedDestination,
				Stops:                v.StopList(),
				Status:               v.Status,
				Match:                match,
			}
		}

		type nearCand struct {
			trip  domain.Trip
			gap   time.Duration
			start time.Time
		}
		var covering []domain.Trip
		var nearest, before, after *nearCand

		for _, t := range wd.trips {
			if t.Cancelled() {
				continue
			}
			if veh != nil && t.VehicleID != veh.ID {
				continue
			}
			ts, okS := domain.ParseTime(t.StartedAt)
			if !okS {
				continue
			}
			var te time.Time
			if t.EndedAt != nil {
				var okE bool
				te, okE = domain.ParseTime(*t.EndedAt)
				if !okE {
					continue
				}
			} else {
				te = now
				if rd, err := time.ParseInLocation("2006-01-02", rules.ReturnDay(t, wd.reservations), domain.KST); err == nil {
					dayEnd := rd.AddDate(0, 0, 1).Add(-time.Second)
					if dayEnd.After(te) {
						te = dayEnd
					}
				}
				if te.Before(ts) {
					te = ts
				}
			}
			if !at.Before(ts) && !at.After(te) {
				covering = append(covering, t)
				continue
			}
			var gap time.Duration
			if at.Before(ts) {
				gap = ts.Sub(at)
				if after == nil || gap < after.gap {
					after = &nearCand{trip: t, gap: gap, start: ts}
				}
			} else {
				gap = at.Sub(te)
				if before == nil || gap < before.gap {
					before = &nearCand{trip: t, gap: gap, start: ts}
				}
			}
			if gap <= whoDroveNearestWindow {
				if nearest == nil || gap < nearest.gap || (gap == nearest.gap && ts.Before(nearest.start)) {
					cp := t
					nearest = &nearCand{trip: cp, gap: gap, start: ts}
				}
			}
		}

		if len(covering) > 0 {
			sort.SliceStable(covering, func(i, j int) bool {
				return domain.MustTime(covering[i].StartedAt).Before(domain.MustTime(covering[j].StartedAt))
			})
			for _, t := range covering {
				out.Trips = append(out.Trips, toItem(t, "covering"))
			}
		} else if nearest != nil {
			out.Trips = append(out.Trips, toItem(nearest.trip, "nearest"))
		}
		if len(covering) == 0 && veh != nil {
			if before != nil {
				it := toItem(before.trip, "before")
				out.Before = &it
			}
			if after != nil {
				it := toItem(after.trip, "after")
				out.After = &it
			}
		}

		var resList []domain.Reservation
		for _, res := range wd.reservations {
			if res.Status == "cancelled" || res.Status == "cancelled_by_admin" {
				continue
			}
			if veh != nil && res.VehicleID != veh.ID {
				continue
			}
			rs, okS := domain.ParseTime(res.StartAt)
			re, okE := domain.ParseTime(res.EndAt)
			if !okS || !okE {
				continue
			}
			if !at.Before(rs) && !at.After(re) {
				resList = append(resList, wd.reservationView(res))
			}
		}
		sortReservationsAsc(resList)
		for _, rv := range resList {
			out.Reservations = append(out.Reservations, whoDroveReservation{
				ID:           rv.ID,
				VehicleID:    rv.VehicleID,
				PlateNo:      rv.PlateNo,
				Plate:        rv.PlateNo,
				Model:        rv.Model,
				EmployeeID:   rv.EmployeeID,
				EmployeeName: rv.EmployeeName,
				Department:   rv.Department,
				StartAt:      rv.StartAt,
				EndAt:        rv.EndAt,
				Destination:  rv.Destination,
				Status:       rv.Status,
			})
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
