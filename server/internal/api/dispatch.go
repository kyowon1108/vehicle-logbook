package api

// 배차 현황 (docs/plan/15-admin-rework-spec.md §2, §3.2):
//
//	GET /api/admin/dispatch?date=YYYY-MM-DD
//
// Returns the 12-row corporate fleet timetable for the selected day (bars and
// summary counted from that day's overlapping bars) together with each
// vehicle's live status ("지금" 기준, evaluated at server now) and urgent todos.

import (
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const (
	dispatchNotStartedGrace = 30 * time.Minute
	dispatchDefaultReturnHr = 18
	dispatchMaxTodos        = 20
)

type dispatchSummary struct {
	Late       int `json:"late"`
	NotStarted int `json:"notStarted"`
	InUse      int `json:"inUse"`
	InProgress int `json:"inProgress"`
	Scheduled  int `json:"scheduled"`
	Returned   int `json:"returned"`
	Waiting    int `json:"waiting"`
}

type adminReservationSummary struct {
	Total      int `json:"total"`
	Active     int `json:"active"`
	NotStarted int `json:"notStarted"`
	InUse      int `json:"inUse"`
	Late       int `json:"late"`
	InProgress int `json:"inProgress"`
	Returned   int `json:"returned"`
	Cancelled  int `json:"cancelled"`
	Waiting    int `json:"waiting"`
}

type dispatchLegalAlert struct {
	Level string `json:"level"` // overdue | due
	Label string `json:"label"`
	Date  string `json:"date"`
}

type dispatchBar struct {
	ID            string  `json:"id"`
	TripID        *string `json:"tripId"`
	ReservationID *string `json:"reservationId"`
	State         string  `json:"state"` // scheduled | in_use | returned | returned_untidy | late | not_started
	StartAt       string  `json:"startAt"`
	EndAt         *string `json:"endAt"`
	PlannedEndAt  string  `json:"plannedEndAt"`
	EmployeeID    string  `json:"employeeId"`
	EmployeeName  string  `json:"employeeName"`
	Department    string  `json:"department"`
	Destination   string  `json:"destination"`
	Overlap       bool    `json:"overlap"`

	startTime  time.Time
	effEndTime time.Time
}

type dispatchGap struct {
	AfterTripID  string `json:"afterTripId"`
	BeforeTripID string `json:"beforeTripId"`
	Km           int    `json:"km"`
	At           string `json:"at"`
}

type dispatchNext struct {
	StartAt      string `json:"startAt"`
	EmployeeName string `json:"employeeName"`
}

type dispatchStatus struct {
	Kind          string        `json:"kind"` // late | not_started | no_arrival | in_use | returned | returned_untidy | maintenance | last_return | none
	At            *string       `json:"at"`
	EmployeeName  string        `json:"employeeName"`
	LateMinutes   int           `json:"lateMinutes"`
	TripID        *string       `json:"tripId"`
	ReservationID *string       `json:"reservationId"`
	Next          *dispatchNext `json:"next"`
	RequestedAt   *string       `json:"requestedAt"`
}

type dispatchVehicle struct {
	VehicleID   string              `json:"vehicleId"`
	Model       string              `json:"model"`
	PlateNo     string              `json:"plateNo"`
	LegalAlert  *dispatchLegalAlert `json:"legalAlert"`
	Maintenance bool                `json:"maintenance"`
	Bars        []dispatchBar       `json:"bars"`
	Gaps        []dispatchGap       `json:"gaps"`
	Status      dispatchStatus      `json:"status"`
}

type dispatchTodo struct {
	Kind          string  `json:"kind"` // late | not_started | no_arrival
	At            string  `json:"at"`
	LateMinutes   int     `json:"lateMinutes"`
	VehicleID     string  `json:"vehicleId"`
	Model         string  `json:"model"`
	PlateNo       string  `json:"plateNo"`
	EmployeeID    string  `json:"employeeId"`
	EmployeeName  string  `json:"employeeName"`
	Department    string  `json:"department"`
	Place         string  `json:"place"`
	TripID        *string `json:"tripId"`
	ReservationID *string `json:"reservationId"`
	RequestedAt   *string `json:"requestedAt"`
}

type dispatchResponse struct {
	Date               string                  `json:"date"`
	Now                string                  `json:"now"`
	Summary            dispatchSummary         `json:"summary"`
	ReservationSummary adminReservationSummary `json:"reservationSummary"`
	Vehicles           []dispatchVehicle       `json:"vehicles"`
	Todos              []dispatchTodo          `json:"todos"`
}

func openRequestAtMap(reqs []domain.RecordRequest) map[string]string {
	out := map[string]string{}
	for _, req := range reqs {
		if req.ResolvedAt != nil {
			continue
		}
		for _, it := range req.Items {
			if it.Resolved || it.TripID == "" {
				continue
			}
			if cur, ok := out[it.TripID]; !ok || domain.MustTime(req.CreatedAt).After(domain.MustTime(cur)) {
				out[it.TripID] = req.CreatedAt
			}
		}
	}
	return out
}

// openReservationRequestAtMap: reservation id → newest open check request
// time (POST /api/admin/reservations/{id}/check-request).
func openReservationRequestAtMap(reqs []domain.RecordRequest) map[string]string {
	out := map[string]string{}
	for _, req := range reqs {
		if req.ResolvedAt != nil {
			continue
		}
		for _, it := range req.Items {
			if it.Resolved || it.ReservationID == "" {
				continue
			}
			if cur, ok := out[it.ReservationID]; !ok || domain.MustTime(req.CreatedAt).After(domain.MustTime(cur)) {
				out[it.ReservationID] = req.CreatedAt
			}
		}
	}
	return out
}

func reqAtPtr(m map[string]string, tripID string) *string {
	if at, ok := m[tripID]; ok && at != "" {
		return domain.Ptr(at)
	}
	return nil
}

// plannedEndOf returns the planned return timestamp of a trip (§2): the linked
// active reservation's endAt, or 18:00 KST on the trip's returnDate.
func plannedEndOf(t domain.Trip, resID *string, resByID map[string]domain.Reservation, allRes []domain.Reservation) (string, time.Time) {
	if resID != nil {
		if rv, ok := resByID[*resID]; ok && rv.Status != "cancelled" && rv.Status != "cancelled_by_admin" {
			if end, okE := domain.ParseTime(rv.EndAt); okE {
				end = end.In(domain.KST)
				return domain.FormatTime(end), end
			}
		}
	}
	dayStr := rules.ReturnDay(t, allRes)
	d, err := time.ParseInLocation("2006-01-02", dayStr, domain.KST)
	if err != nil {
		st := domain.MustTime(t.StartedAt).In(domain.KST)
		d = time.Date(st.Year(), st.Month(), st.Day(), 0, 0, 0, 0, domain.KST)
	}
	pe := time.Date(d.Year(), d.Month(), d.Day(), dispatchDefaultReturnHr, 0, 0, 0, domain.KST)
	return domain.FormatTime(pe), pe
}

func legalAlertOf(v domain.Vehicle, wd *world) *dispatchLegalAlert {
	vv := wd.vehicleView(v)
	if vv.LegalAlert == nil {
		return nil
	}
	return &dispatchLegalAlert{
		Level: vv.LegalAlert.Level,
		Label: vv.LegalAlert.Label,
		Date:  vv.LegalAlert.Date,
	}
}

func (w *world) corporateVehiclesSorted() []domain.Vehicle {
	out := make([]domain.Vehicle, 0, len(w.vehicles))
	for _, v := range w.vehicles {
		if v.Kind == "corporate" && v.DeletedAt == nil {
			out = append(out, v)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return domain.IDLess(out[i].ID, out[j].ID)
	})
	return out
}

func (w *world) fillPerson(empID, curName, curDept string) (string, string) {
	if emp, ok := w.employees[empID]; ok {
		if curName == "" {
			curName = emp.Name
		}
		if curDept == "" {
			curDept = emp.Department
		}
	}
	return curName, curDept
}

// GET /api/admin/dispatch?date=YYYY-MM-DD
func (s *Server) adminDispatch(w http.ResponseWriter, r *http.Request) error {
	now := s.now().In(domain.KST)
	dateStr := strings.TrimSpace(r.URL.Query().Get("date"))
	if dateStr == "" {
		dateStr = now.Format("2006-01-02")
	}
	dayStart, perr := time.ParseInLocation("2006-01-02", dateStr, domain.KST)
	if len(dateStr) != 10 || perr != nil {
		return badField("date", "date는 YYYY-MM-DD 형식입니다: %s", dateStr)
	}
	dayEnd := dayStart.AddDate(0, 0, 1)
	nowDayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, domain.KST)
	nowDayEnd := nowDayStart.AddDate(0, 0, 1)

	out := dispatchResponse{
		Date:     dayStart.Format("2006-01-02"),
		Now:      domain.FormatTime(now),
		Vehicles: []dispatchVehicle{},
		Todos:    []dispatchTodo{},
	}

	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		reqs, err := refreshRecordRequests(tx, wd, now)
		if err != nil {
			return err
		}
		openReqByTrip := openRequestAtMap(reqs)
		openReqByReservation := openReservationRequestAtMap(reqs)

		allViewed := make([]domain.Trip, len(wd.trips))
		tripsByVeh := map[string][]domain.Trip{}
		for i, raw := range wd.trips {
			tv := wd.tripView(raw, now)
			tv.EmployeeName, tv.Department = wd.fillPerson(tv.EmployeeID, tv.EmployeeName, tv.Department)
			allViewed[i] = tv
			if !tv.Cancelled() {
				tripsByVeh[tv.VehicleID] = append(tripsByVeh[tv.VehicleID], tv)
			}
		}
		for vid := range tripsByVeh {
			ts := tripsByVeh[vid]
			sort.SliceStable(ts, func(i, j int) bool {
				si, sj := domain.MustTime(ts[i].StartedAt), domain.MustTime(ts[j].StartedAt)
				if !si.Equal(sj) {
					return si.Before(sj)
				}
				return domain.IDLess(ts[i].ID, ts[j].ID)
			})
			tripsByVeh[vid] = ts
		}

		resByID := make(map[string]domain.Reservation, len(wd.reservations))
		resByVeh := map[string][]domain.Reservation{}
		for _, rawRes := range wd.reservations {
			rv := wd.reservationView(rawRes)
			resByID[rv.ID] = rv
			if rv.Status != "cancelled" && rv.Status != "cancelled_by_admin" {
				resByVeh[rv.VehicleID] = append(resByVeh[rv.VehicleID], rv)
			}
		}
		for vid := range resByVeh {
			sortReservationsAsc(resByVeh[vid])
		}

		var lateTodos, notStartedTodos, noArrivalTodos []dispatchTodo

		for _, veh := range wd.corporateVehiclesSorted() {
			vTrips := tripsByVeh[veh.ID]
			vRes := resByVeh[veh.ID]

			// Link reservations and trips so a reservation that became a trip
			// produces a single trip bar with reservationId attached (§3.2).
			resUsed := map[string]bool{}
			tripResID := map[string]*string{}
			tripSet := map[string]int{}
			for i, t := range vTrips {
				tripSet[t.ID] = i
				if t.ReservationID != nil {
					if rv, ok := resByID[*t.ReservationID]; ok && rv.Status != "cancelled" && rv.Status != "cancelled_by_admin" {
						resUsed[rv.ID] = true
						cp := rv.ID
						tripResID[t.ID] = &cp
					}
				}
			}
			for _, rv := range vRes {
				if rv.TripID != nil && !resUsed[rv.ID] {
					if _, ok := tripSet[*rv.TripID]; ok {
						resUsed[rv.ID] = true
						if tripResID[*rv.TripID] == nil {
							cp := rv.ID
							tripResID[*rv.TripID] = &cp
						}
					}
				}
			}

			// 1. Build bars overlapping [dayStart, dayEnd).
			bars := []dispatchBar{}
			for _, t := range vTrips {
				tStart := domain.MustTime(t.StartedAt)
				resID := tripResID[t.ID]
				plannedStr, plannedTime := plannedEndOf(t, resID, resByID, wd.reservations)
				sch, hasSch := rules.CheckReturn(t, wd.reservations, now)
				if hasSch {
					plannedTime = sch.PlannedEnd
					plannedStr = domain.FormatTime(sch.PlannedEnd)
				}
				var state string
				var effEnd time.Time
				if t.Open() {
					_, isLate := classifyOpenTrip(t, wd.reservations, now)
					if isLate {
						state = "late"
					} else {
						state = "in_use"
					}
					effEnd = now
					if plannedTime.After(effEnd) {
						effEnd = plannedTime
					}
					if isLate && dayStart.After(nowDayStart) && tStart.Before(dayEnd) && dayEnd.After(effEnd) {
						// Unreturned overdue trips stay visible on future days until closed.
						effEnd = dayEnd
					}
					if !effEnd.After(tStart) {
						effEnd = tStart.Add(time.Minute)
					}
				} else {
					effEnd = domain.MustTime(*t.EndedAt)
					if strings.TrimSpace(t.Destination) == "" || (!t.IsRoute() && t.EndOdo == nil) {
						state = "returned_untidy"
					} else {
						state = "returned"
					}
				}
				overlapsDay := (tStart.Before(dayEnd) && effEnd.After(dayStart)) || (!tStart.Before(dayStart) && tStart.Before(dayEnd))
				if !overlapsDay {
					continue
				}
				dest := strings.TrimSpace(t.Destination)
				if t.Open() && dest == "" {
					dest = t.SuggestedDestination
				}
				bars = append(bars, dispatchBar{
					ID:            t.ID,
					TripID:        domain.Ptr(t.ID),
					ReservationID: resID,
					State:         state,
					StartAt:       t.StartedAt,
					EndAt:         t.EndedAt,
					PlannedEndAt:  plannedStr,
					EmployeeID:    t.EmployeeID,
					EmployeeName:  t.EmployeeName,
					Department:    t.Department,
					Destination:   dest,
					startTime:     tStart,
					effEndTime:    effEnd,
				})
			}

			for _, rv := range vRes {
				if resUsed[rv.ID] {
					continue
				}
				rStart, rEnd := domain.MustTime(rv.StartAt), domain.MustTime(rv.EndAt)
				if !(rStart.Before(dayEnd) && rEnd.After(dayStart)) {
					continue
				}
				state := "scheduled"
				if !now.Before(rStart.Add(dispatchNotStartedGrace)) {
					state = "not_started"
				}
				endCopy := rv.EndAt
				bars = append(bars, dispatchBar{
					ID:            rv.ID,
					TripID:        nil,
					ReservationID: domain.Ptr(rv.ID),
					State:         state,
					StartAt:       rv.StartAt,
					EndAt:         &endCopy,
					PlannedEndAt:  rv.EndAt,
					EmployeeID:    rv.EmployeeID,
					EmployeeName:  rv.EmployeeName,
					Department:    rv.Department,
					Destination:   strings.TrimSpace(rv.Destination),
					startTime:     rStart,
					effEndTime:    rEnd,
				})
			}

			sort.SliceStable(bars, func(i, j int) bool {
				if !bars[i].startTime.Equal(bars[j].startTime) {
					return bars[i].startTime.Before(bars[j].startTime)
				}
				return domain.IDLess(bars[i].ID, bars[j].ID)
			})
			for i := range bars {
				for j := i + 1; j < len(bars); j++ {
					if bars[i].startTime.Before(bars[j].effEndTime) && bars[i].effEndTime.After(bars[j].startTime) {
						bars[i].Overlap = true
						bars[j].Overlap = true
					}
				}
				switch bars[i].State {
				case "late":
					out.Summary.Late++
					out.Summary.InProgress++
				case "not_started":
					out.Summary.NotStarted++
				case "in_use":
					out.Summary.InUse++
					out.Summary.InProgress++
				case "scheduled":
					out.Summary.Scheduled++
				case "returned", "returned_untidy":
					out.Summary.Returned++
				}
			}

			// 2. Build gaps on the selected date.
			gaps := []dispatchGap{}
			for _, t := range vTrips {
				if !hasCheck(t.Checks, "ODO_GAP") {
					continue
				}
				prev := rules.PreviousTrip(t, allViewed)
				if prev == nil || prev.EndOdo == nil || t.StartOdo == nil || *t.StartOdo-*prev.EndOdo <= rules.GapMinKm {
					continue
				}
				if _, acked := wd.gapAcks[gapAckKey(veh.ID, prev.ID, t.ID)]; acked {
					continue
				}
				tStart := domain.MustTime(t.StartedAt)
				if !tStart.Before(dayStart) && tStart.Before(dayEnd) {
					gaps = append(gaps, dispatchGap{
						AfterTripID:  prev.ID,
						BeforeTripID: t.ID,
						Km:           *t.StartOdo - *prev.EndOdo,
						At:           t.StartedAt,
					})
				}
			}

			// 3. Evaluate live vehicle status ("지금" 기준, at now) and collect todos.
			var nextRes *dispatchNext
			var notStartedNow []domain.Reservation
			for _, rv := range vRes {
				if resUsed[rv.ID] {
					continue
				}
				rStart, rEnd := domain.MustTime(rv.StartAt), domain.MustTime(rv.EndAt)
				if !now.Before(rStart.Add(dispatchNotStartedGrace)) {
					if rStart.Before(nowDayEnd) && rEnd.After(nowDayStart) {
						notStartedNow = append(notStartedNow, rv)
					}
					continue
				}
				if rEnd.After(now) && nextRes == nil {
					nextRes = &dispatchNext{StartAt: rv.StartAt, EmployeeName: rv.EmployeeName}
				}
			}

			type liveLate struct {
				trip       domain.Trip
				resID      *string
				plannedStr string
				mins       int
			}
			type liveInUse struct {
				trip  domain.Trip
				resID *string
			}
			type liveNoArr struct {
				trip  domain.Trip
				resID *string
				atStr string
			}

			var curLate *liveLate
			var curInUse *liveInUse
			var noArrivals []liveNoArr
			var lastToday *domain.Trip
			var lastTodayAt time.Time
			var lastPast *domain.Trip
			var lastPastAt time.Time

			for i, t := range vTrips {
				resID := tripResID[t.ID]
				plannedStr, _ := plannedEndOf(t, resID, resByID, wd.reservations)
				sch, hasSch := rules.CheckReturn(t, wd.reservations, now)
				if hasSch {
					plannedStr = domain.FormatTime(sch.PlannedEnd)
				}
				hasLater := i < len(vTrips)-1

				if t.Open() {
					if hasLater {
						// Next driver already took the car while this trip has no arrival.
						noArrivals = append(noArrivals, liveNoArr{trip: t, resID: resID, atStr: plannedStr})
					} else if hasSch && sch.Overdue {
						mins := sch.LateMinutes
						if curLate == nil || mins > curLate.mins {
							cp := t
							curLate = &liveLate{trip: cp, resID: resID, plannedStr: plannedStr, mins: mins}
						}
					} else {
						cp := t
						curInUse = &liveInUse{trip: cp, resID: resID}
					}
					continue
				}

				// Arrived trip (t.EndedAt != nil).
				if !t.IsRoute() && t.EndOdo == nil && t.EndReading != domain.ReadingPending {
					noArrivals = append(noArrivals, liveNoArr{trip: t, resID: resID, atStr: *t.EndedAt})
					continue
				}
				tEnd := domain.MustTime(*t.EndedAt)
				if !tEnd.Before(nowDayStart) && tEnd.Before(nowDayEnd) {
					if lastToday == nil || tEnd.After(lastTodayAt) {
						cp := t
						lastToday, lastTodayAt = &cp, tEnd
					}
				} else if tEnd.Before(nowDayStart) {
					if lastPast == nil || tEnd.After(lastPastAt) {
						cp := t
						lastPast, lastPastAt = &cp, tEnd
					}
				}
			}

			if curLate != nil {
				place := strings.TrimSpace(curLate.trip.Destination)
				if place == "" {
					place = curLate.trip.SuggestedDestination
				}
				lateTodos = append(lateTodos, dispatchTodo{
					Kind:          "late",
					At:            curLate.plannedStr,
					LateMinutes:   curLate.mins,
					VehicleID:     veh.ID,
					Model:         veh.Model,
					PlateNo:       veh.PlateNo,
					EmployeeID:    curLate.trip.EmployeeID,
					EmployeeName:  curLate.trip.EmployeeName,
					Department:    curLate.trip.Department,
					Place:         place,
					TripID:        domain.Ptr(curLate.trip.ID),
					ReservationID: curLate.resID,
					RequestedAt:   reqAtPtr(openReqByTrip, curLate.trip.ID),
				})
			}
			for _, rv := range notStartedNow {
				rStart := domain.MustTime(rv.StartAt)
				mins := int(now.Sub(rStart) / time.Minute)
				if mins < 1 {
					mins = 1
				}
				notStartedTodos = append(notStartedTodos, dispatchTodo{
					Kind:          "not_started",
					At:            rv.StartAt,
					LateMinutes:   mins,
					VehicleID:     veh.ID,
					Model:         veh.Model,
					PlateNo:       veh.PlateNo,
					EmployeeID:    rv.EmployeeID,
					EmployeeName:  rv.EmployeeName,
					Department:    rv.Department,
					Place:         strings.TrimSpace(rv.Destination),
					TripID:        nil,
					ReservationID: domain.Ptr(rv.ID),
					RequestedAt:   reqAtPtr(openReqByReservation, rv.ID),
				})
			}
			for _, na := range noArrivals {
				place := strings.TrimSpace(na.trip.Destination)
				if place == "" {
					place = na.trip.SuggestedDestination
				}
				noArrivalTodos = append(noArrivalTodos, dispatchTodo{
					Kind:          "no_arrival",
					At:            na.atStr,
					LateMinutes:   0,
					VehicleID:     veh.ID,
					Model:         veh.Model,
					PlateNo:       veh.PlateNo,
					EmployeeID:    na.trip.EmployeeID,
					EmployeeName:  na.trip.EmployeeName,
					Department:    na.trip.Department,
					Place:         place,
					TripID:        domain.Ptr(na.trip.ID),
					ReservationID: na.resID,
					RequestedAt:   reqAtPtr(openReqByTrip, na.trip.ID),
				})
			}

			// Priority: late → not_started → no_arrival → in_use → returned / returned_untidy → maintenance → last_return → none (§3.2).
			var st dispatchStatus
			switch {
			case curLate != nil:
				st = dispatchStatus{
					Kind:          "late",
					At:            domain.Ptr(curLate.plannedStr),
					EmployeeName:  curLate.trip.EmployeeName,
					LateMinutes:   curLate.mins,
					TripID:        domain.Ptr(curLate.trip.ID),
					ReservationID: curLate.resID,
					Next:          nextRes,
					RequestedAt:   reqAtPtr(openReqByTrip, curLate.trip.ID),
				}
			case len(notStartedNow) > 0:
				rv := notStartedNow[0]
				mins := int(now.Sub(domain.MustTime(rv.StartAt)) / time.Minute)
				if mins < 1 {
					mins = 1
				}
				st = dispatchStatus{
					Kind:          "not_started",
					At:            domain.Ptr(rv.StartAt),
					EmployeeName:  rv.EmployeeName,
					LateMinutes:   mins,
					TripID:        nil,
					ReservationID: domain.Ptr(rv.ID),
					Next:          nextRes,
					RequestedAt:   reqAtPtr(openReqByReservation, rv.ID),
				}
			case len(noArrivals) > 0:
				na := noArrivals[0]
				st = dispatchStatus{
					Kind:          "no_arrival",
					At:            domain.Ptr(na.atStr),
					EmployeeName:  na.trip.EmployeeName,
					LateMinutes:   0,
					TripID:        domain.Ptr(na.trip.ID),
					ReservationID: na.resID,
					Next:          nextRes,
					RequestedAt:   reqAtPtr(openReqByTrip, na.trip.ID),
				}
			case curInUse != nil:
				st = dispatchStatus{
					Kind:          "in_use",
					At:            domain.Ptr(curInUse.trip.StartedAt),
					EmployeeName:  curInUse.trip.EmployeeName,
					LateMinutes:   0,
					TripID:        domain.Ptr(curInUse.trip.ID),
					ReservationID: curInUse.resID,
					Next:          nextRes,
					RequestedAt:   reqAtPtr(openReqByTrip, curInUse.trip.ID),
				}
			case lastToday != nil:
				k := "returned"
				if strings.TrimSpace(lastToday.Destination) == "" || (!lastToday.IsRoute() && lastToday.EndOdo == nil) {
					k = "returned_untidy"
				}
				st = dispatchStatus{
					Kind:          k,
					At:            lastToday.EndedAt,
					EmployeeName:  lastToday.EmployeeName,
					LateMinutes:   0,
					TripID:        domain.Ptr(lastToday.ID),
					ReservationID: tripResID[lastToday.ID],
					Next:          nextRes,
					RequestedAt:   reqAtPtr(openReqByTrip, lastToday.ID),
				}
			case veh.Status == "maintenance":
				st = dispatchStatus{Kind: "maintenance", At: veh.MaintenanceUntil, Next: nextRes}
			case lastPast != nil:
				st = dispatchStatus{
					Kind:          "last_return",
					At:            lastPast.EndedAt,
					EmployeeName:  lastPast.EmployeeName,
					LateMinutes:   0,
					TripID:        domain.Ptr(lastPast.ID),
					ReservationID: tripResID[lastPast.ID],
					Next:          nextRes,
					RequestedAt:   reqAtPtr(openReqByTrip, lastPast.ID),
				}
			default:
				st = dispatchStatus{Kind: "none", Next: nextRes}
			}

			out.Vehicles = append(out.Vehicles, dispatchVehicle{
				VehicleID:   veh.ID,
				Model:       veh.Model,
				PlateNo:     veh.PlateNo,
				LegalAlert:  legalAlertOf(veh, wd),
				Maintenance: veh.Status == "maintenance",
				Bars:        bars,
				Gaps:        gaps,
				Status:      st,
			})
		}

		// Canonical corporate waiting & reservation summary for the selected date's month.
		mStart := time.Date(dayStart.Year(), dayStart.Month(), 1, 0, 0, 0, 0, domain.KST)
		mEnd := mStart.AddDate(0, 1, 0).Add(-time.Nanosecond)
		for _, tv := range allViewed {
			tk := tv.Kind
			if tk == "" {
				if veh, ok := wd.vehicles[tv.VehicleID]; ok {
					tk = veh.Kind
				}
			}
			if tk != "corporate" {
				continue
			}
			if st, ok := domain.ParseTime(tv.StartedAt); ok && !st.Before(mStart) && !st.After(mEnd) && isWaitingTrip(tv) {
				out.Summary.Waiting++
			}
		}
		out.ReservationSummary, _, _ = buildAdminReservationView(wd, allViewed, &mStart, &mEnd, "", "", nil, now)

		// Order todos: late → not_started → no_arrival, most overdue first within each kind, capped at 20.
		sort.SliceStable(lateTodos, func(i, j int) bool {
			if lateTodos[i].LateMinutes != lateTodos[j].LateMinutes {
				return lateTodos[i].LateMinutes > lateTodos[j].LateMinutes
			}
			return domain.IDLess(lateTodos[i].VehicleID, lateTodos[j].VehicleID)
		})
		sort.SliceStable(notStartedTodos, func(i, j int) bool {
			if notStartedTodos[i].LateMinutes != notStartedTodos[j].LateMinutes {
				return notStartedTodos[i].LateMinutes > notStartedTodos[j].LateMinutes
			}
			return domain.IDLess(notStartedTodos[i].VehicleID, notStartedTodos[j].VehicleID)
		})
		sort.SliceStable(noArrivalTodos, func(i, j int) bool {
			ai, aj := domain.MustTime(noArrivalTodos[i].At), domain.MustTime(noArrivalTodos[j].At)
			if !ai.Equal(aj) {
				return ai.Before(aj)
			}
			return domain.IDLess(noArrivalTodos[i].VehicleID, noArrivalTodos[j].VehicleID)
		})
		out.Todos = append(out.Todos, lateTodos...)
		out.Todos = append(out.Todos, notStartedTodos...)
		out.Todos = append(out.Todos, noArrivalTodos...)
		if len(out.Todos) > dispatchMaxTodos {
			out.Todos = out.Todos[:dispatchMaxTodos]
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
