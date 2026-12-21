package api

import (
	"net/http"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// pastGrace lets people book "now" without tripping RESERVATION_IN_PAST.
const pastGrace = 10 * time.Minute

type reservationInput struct {
	VehicleID   *string `json:"vehicleId"`
	EmployeeID  *string `json:"employeeId"`
	StartAt     *string `json:"startAt"`
	EndAt       *string `json:"endAt"`
	Usage       *string `json:"usage"`
	Destination *string `json:"destination"`
	ProjectCode *string `json:"projectCode"`
	ProjectName *string `json:"projectName"`
	Purpose     *string `json:"purpose"`
}

// projectName: the name sent with the code, else the one remembered from
// ERP search (projects table), else empty.
func projectName(tx *store.Tx, code string, sent *string) string {
	if n := strings.TrimSpace(deref(sent)); n != "" || code == "" {
		return n
	}
	if p, err := tx.Project(code); err == nil && p != nil {
		return p.Name
	}
	return ""
}

func overlaps(aStart, aEnd, bStart, bEnd time.Time) bool {
	return aStart.Before(bEnd) && aEnd.After(bStart)
}

// findConflict returns the first blocking reservation on vehicleID that
// overlaps [start, end), skipping excludeID, plus a suggested free slot.
// The slot also keeps clear of running trips; when the car has a trip past
// its planned return (반납 지연) nobody knows when it comes back, so no slot
// is suggested.
func findConflict(wd *world, vehicleID string, start, end time.Time, excludeID string, now time.Time) *domain.ReservationConflict {
	var hit *domain.Reservation
	var res []domain.Reservation
	for _, r := range wd.reservations {
		if r.VehicleID == vehicleID && r.ID != excludeID && r.Blocking() {
			res = append(res, r)
		}
	}
	sortReservationsAsc(res)
	for i := range res {
		if overlaps(start, end, domain.MustTime(res[i].StartAt), domain.MustTime(res[i].EndAt)) {
			hit = &res[i]
			break
		}
	}
	if hit == nil {
		return nil
	}
	c := &domain.ReservationConflict{Reservation: *hit}
	setSuggestion(c, wd, vehicleID, start, end, excludeID, now)
	return c
}

// busyIntervals lists what keeps vehicleID busy: its blocking reservations
// and the windows of its running trips that are still on schedule. open is
// true when a running trip is past its planned return (or has none): such a
// trip holds the car from its start until someone ends it.
func busyIntervals(wd *world, vehicleID, excludeID string, now time.Time) (blocking []domain.Reservation, open bool) {
	for _, r := range wd.reservations {
		if r.VehicleID == vehicleID && r.ID != excludeID && r.Blocking() {
			blocking = append(blocking, r)
		}
	}
	for _, t := range wd.trips {
		if t.VehicleID != vehicleID || !t.Open() || t.Cancelled() {
			continue
		}
		if excludeID != "" && t.ReservationID != nil && *t.ReservationID == excludeID {
			continue
		}
		tStart, effEnd, _, unbounded, ok := openTripWindow(wd, t, now)
		if !ok {
			continue
		}
		if unbounded {
			open = true
			continue
		}
		blocking = append(blocking, domain.Reservation{StartAt: domain.FormatTime(tStart), EndAt: domain.FormatTime(effEnd)})
	}
	return blocking, open
}

// setSuggestion fills the nearest free slot of the same length (none while a
// late trip holds the car).
func setSuggestion(c *domain.ReservationConflict, wd *world, vehicleID string, start, end time.Time, excludeID string, now time.Time) {
	c.SuggestedStartAt, c.SuggestedEndAt = nil, nil
	blocking, open := busyIntervals(wd, vehicleID, excludeID, now)
	if open {
		return
	}
	if s, ok := suggestSlot(blocking, start, end, now); ok {
		ss, se := domain.FormatTime(s), domain.FormatTime(s.Add(end.Sub(start)))
		c.SuggestedStartAt, c.SuggestedEndAt = &ss, &se
	}
}

// suggestSlot finds the free start (same length) closest to start: right
// after or right before each blocking reservation, never in the past.
func suggestSlot(blocking []domain.Reservation, start, end time.Time, now time.Time) (time.Time, bool) {
	d := end.Sub(start)
	free := func(s time.Time) bool {
		if s.Before(now.Add(-pastGrace)) {
			return false
		}
		for _, r := range blocking {
			if overlaps(s, s.Add(d), domain.MustTime(r.StartAt), domain.MustTime(r.EndAt)) {
				return false
			}
		}
		return true
	}
	var best time.Time
	found := false
	consider := func(s time.Time) {
		if !free(s) {
			return
		}
		if !found || absDur(s.Sub(start)) < absDur(best.Sub(start)) {
			best, found = s, true
		}
	}
	for _, r := range blocking {
		consider(domain.MustTime(r.EndAt))
		consider(domain.MustTime(r.StartAt).Add(-d))
	}
	return best, found
}

func absDur(d time.Duration) time.Duration {
	if d < 0 {
		return -d
	}
	return d
}

// vehicleUnavailable refuses cars that are in maintenance or that ERP marks as
// not in service (the web already hides them; the server must agree).
func vehicleUnavailable(v domain.Vehicle) *apiError {
	if v.Status == "maintenance" {
		return errf(http.StatusConflict, "VEHICLE_UNAVAILABLE", "정비 중인 차량은 예약할 수 없습니다")
	}
	if !v.Selectable() {
		return errf(http.StatusConflict, "VEHICLE_UNAVAILABLE", "지금 운행할 수 없는 차량입니다")
	}
	return nil
}

// findEmployeeConflict checks whether empID already holds a blocking reservation
// on a different vehicle overlapping [start, end), skipping excludeID (usertest #24).
func findEmployeeConflict(rs []domain.Reservation, empID, targetVehicleID string, start, end time.Time, excludeID string) *domain.ReservationConflict {
	if strings.TrimSpace(empID) == "" {
		return nil
	}
	var hits []domain.Reservation
	for _, r := range rs {
		if r.EmployeeID != empID || r.ID == excludeID || r.VehicleID == targetVehicleID || !r.Blocking() {
			continue
		}
		if overlaps(start, end, domain.MustTime(r.StartAt), domain.MustTime(r.EndAt)) {
			hits = append(hits, r)
		}
	}
	if len(hits) == 0 {
		return nil
	}
	sortReservationsAsc(hits)
	return &domain.ReservationConflict{Reservation: hits[0]}
}

func employeeConflictError(c *domain.ReservationConflict, wd *world) *apiError {
	c.Reservation = wd.reservationView(c.Reservation)
	car := strings.TrimSpace(c.Reservation.Model)
	if car == "" {
		car = strings.TrimSpace(c.Reservation.PlateNo)
	}
	if car == "" {
		car = "다른 차량"
	}
	rs, ok1 := domain.ParseTime(c.Reservation.StartAt)
	re, ok2 := domain.ParseTime(c.Reservation.EndAt)
	var e *apiError
	if ok1 && ok2 {
		when := rs.Format("1/2 15:04") + "~" + re.Format("15:04")
		if rs.Format("2006-01-02") != re.Format("2006-01-02") {
			when = rs.Format("1/2 15:04") + "~" + re.Format("1/2 15:04")
		}
		e = errf(http.StatusConflict, "EMPLOYEE_RESERVATION_CONFLICT", "같은 시간(%s)에 이미 %s 예약이 있습니다. 다른 시간을 골라 주세요.", when, car)
	} else {
		e = errf(http.StatusConflict, "EMPLOYEE_RESERVATION_CONFLICT", "같은 시간에 이미 %s 예약이 있습니다. 다른 시간을 골라 주세요.", car)
	}
	e.Conflict = c
	return e
}

// openTripWindow returns the effective busy interval [start, effEnd) of an open
// trip on a vehicle at now: effEnd is max(now, plannedEnd). unbounded is true
// when the planned return is not after now (반납 지연, or no reservation to
// plan from): the trip then holds the car past now for as long as it stays
// open, so callers treat any later time as taken too.
func openTripWindow(wd *world, t domain.Trip, now time.Time) (tStart, effEnd, planned time.Time, unbounded, ok bool) {
	if !t.Open() || t.Cancelled() {
		return time.Time{}, time.Time{}, time.Time{}, false, false
	}
	tStart, ok = domain.ParseTime(t.StartedAt)
	if !ok {
		return time.Time{}, time.Time{}, time.Time{}, false, false
	}
	planned = tStart
	if sch, okSch := rules.CheckReturn(t, wd.reservations, now); okSch {
		planned = sch.PlannedEnd
	}
	unbounded = !planned.After(now)
	effEnd = now
	if planned.After(effEnd) {
		effEnd = planned
	}
	if !effEnd.After(tStart) {
		effEnd = tStart.Add(time.Minute)
	}
	return tStart, effEnd, planned, unbounded, true
}

// openTripBusyEnd is where an open trip's hold ends for a request ending at
// reqEnd: its window end, or — for a late trip — at least reqEnd.
func openTripBusyEnd(effEnd time.Time, unbounded bool, reqEnd time.Time) time.Time {
	if unbounded && reqEnd.After(effEnd) {
		return reqEnd
	}
	return effEnd
}

func syntheticReservationForOpenTrip(wd *world, t domain.Trip, effEnd time.Time) domain.Reservation {
	name, dept := wd.fillPerson(t.EmployeeID, t.EmployeeName, t.Department)
	dest := strings.TrimSpace(t.Destination)
	if dest == "" {
		dest = wd.reservationDestination(t.ReservationID)
	}
	tid := t.ID
	r := domain.Reservation{
		ID:           "trip:" + t.ID,
		VehicleID:    t.VehicleID,
		EmployeeID:   t.EmployeeID,
		EmployeeName: name,
		Department:   dept,
		StartAt:      t.StartedAt,
		EndAt:        domain.FormatTime(effEnd),
		Destination:  dest,
		Usage:        t.Usage,
		ProjectCode:  t.ProjectCode,
		ProjectName:  t.ProjectName,
		Status:       "in_use",
		TripID:       &tid,
		UpdatedAt:    t.StartedAt,
	}
	return wd.reservationView(r)
}

// findOpenTripConflict returns a conflict when an open trip on vehicleID (other
// than one linked to excludeReservationID) holds the car during [start, end):
// [tStart, max(now, plannedEnd)) while on schedule, and from tStart on with no
// end while late (AX-03, usertest #23).
func findOpenTripConflict(wd *world, vehicleID string, start, end time.Time, excludeReservationID string, now time.Time) *domain.ReservationConflict {
	for _, raw := range wd.trips {
		if raw.VehicleID != vehicleID || !raw.Open() || raw.Cancelled() {
			continue
		}
		if excludeReservationID != "" && raw.ReservationID != nil && *raw.ReservationID == excludeReservationID {
			continue
		}
		tStart, effEnd, _, unbounded, ok := openTripWindow(wd, raw, now)
		if !ok {
			continue
		}
		busyEnd := openTripBusyEnd(effEnd, unbounded, end)
		if !overlaps(start, end, tStart, busyEnd) {
			continue
		}
		c := &domain.ReservationConflict{Reservation: syntheticReservationForOpenTrip(wd, raw, busyEnd)}
		setSuggestion(c, wd, vehicleID, start, end, excludeReservationID, now)
		return c
	}
	return nil
}

func conflictError(c *domain.ReservationConflict, wd *world) *apiError {
	c.Reservation = wd.reservationView(c.Reservation)
	rs, ok1 := domain.ParseTime(c.Reservation.StartAt)
	re, ok2 := domain.ParseTime(c.Reservation.EndAt)
	var e *apiError
	if ok1 && ok2 {
		when := rs.Format("1/2 15:04") + "~" + re.Format("15:04")
		if rs.Format("2006-01-02") != re.Format("2006-01-02") {
			when = rs.Format("1/2 15:04") + "~" + re.Format("1/2 15:04")
		}
		if strings.TrimSpace(c.Reservation.EmployeeName) != "" {
			e = errf(http.StatusConflict, "RESERVATION_CONFLICT", "%s에 %s님 예약이 있습니다. 다른 시간을 골라 주세요.", when, c.Reservation.EmployeeName)
		} else {
			e = errf(http.StatusConflict, "RESERVATION_CONFLICT", "%s 예약과 시간이 겹칩니다. 다른 시간을 골라 주세요.", when)
		}
	} else {
		e = errf(http.StatusConflict, "RESERVATION_CONFLICT", "다른 예약과 시간이 겹칩니다. 다른 시간을 골라 주세요.")
	}
	e.Conflict = c
	return e
}

func (s *Server) listReservations(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	now := s.now()
	var from, to time.Time
	var hasFrom, hasTo bool
	if mRaw := strings.TrimSpace(q.Get("month")); mRaw != "" {
		_, mStart, mEnd, perr := parseMonthParam(mRaw, now)
		if perr != nil {
			return perr
		}
		from, to, hasFrom, hasTo = mStart, mEnd, true, true
	}
	f, tEnd, hf, ht, perr := parseDayRange(q.Get("from"), q.Get("to"))
	if perr != nil {
		return perr
	}
	if hf {
		from, hasFrom = f, true
	}
	if ht {
		to, hasTo = tEnd, true
	}
	if hasFrom && hasTo {
		if to.Before(from) {
			return badField("to", "to가 from보다 빠릅니다")
		}
		if err := checkDateSpan(from, to); err != nil {
			return err
		}
	}
	statuses := splitList(q.Get("status"))
	out := []domain.Reservation{}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		for _, res := range wd.reservations {
			if v := q.Get("vehicleId"); v != "" && res.VehicleID != v {
				continue
			}
			if e := q.Get("employeeId"); e != "" && res.EmployeeID != e {
				continue
			}
			if statuses != nil && !statuses[res.Status] {
				continue
			}
			rs, re := domain.MustTime(res.StartAt), domain.MustTime(res.EndAt)
			if hasFrom && re.Before(from) {
				continue
			}
			if hasTo && rs.After(to) {
				continue
			}
			out = append(out, wd.reservationView(res))
		}
		return nil
	})
	if err != nil {
		return err
	}
	sortReservationsAsc(out)
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) getReservation(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var out domain.Reservation
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		res, err := tx.Reservation(id)
		if err != nil {
			return err
		}
		if res == nil {
			return notFound("예약", id)
		}
		out = wd.reservationView(*res)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// validateTimes checks order and past; checkPast is false when startAt did
// not change on PATCH.
func validateTimes(startS, endS string, checkPast bool, now time.Time) (time.Time, time.Time, error) {
	start, ok := domain.ParseTime(startS)
	if !ok {
		return start, start, badField("startAt", "startAt 형식 오류")
	}
	end, ok := domain.ParseTime(endS)
	if !ok {
		return start, end, badField("endAt", "endAt 형식 오류")
	}
	if !end.After(start) {
		return start, end, errf(http.StatusBadRequest, "RESERVATION_END_BEFORE_START", "반납 시각이 출발 시각보다 늦어야 합니다")
	}
	if checkPast && start.Before(now.Add(-pastGrace)) {
		return start, end, errf(http.StatusBadRequest, "RESERVATION_IN_PAST", "지난 시각은 예약할 수 없습니다")
	}
	return start, end, nil
}

func (s *Server) createReservation(w http.ResponseWriter, r *http.Request) error {
	var in reservationInput
	if err := decode(r, &in); err != nil {
		return err
	}
	now := s.now()
	for field, p := range map[string]*string{"vehicleId": in.VehicleID, "employeeId": in.EmployeeID, "startAt": in.StartAt, "endAt": in.EndAt} {
		if p == nil || strings.TrimSpace(*p) == "" {
			return badField(field, "%s 필요", field)
		}
	}
	start, end, err := validateTimes(*in.StartAt, *in.EndAt, true, now)
	if err != nil {
		return err
	}
	s.ensureEmployee(r.Context(), *in.EmployeeID)
	usage := "general"
	if in.Usage != nil && *in.Usage != "" {
		usage = *in.Usage
	}
	if usage != "general" && usage != "commute" {
		return badField("usage", "usage는 general 또는 commute")
	}
	var out domain.Reservation
	err = s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		v, ok := wd.vehicles[*in.VehicleID]
		if !ok || v.DeletedAt != nil {
			return badField("vehicleId", "선택한 차량을 찾을 수 없습니다")
		}
		if v.Kind != "corporate" {
			return badField("vehicleId", "법인차량만 예약할 수 있습니다")
		}
		if e := vehicleUnavailable(v); e != nil {
			return e
		}
		emp, ok := wd.employees[*in.EmployeeID]
		if !ok {
			return badField("employeeId", "사원 %s 없음", *in.EmployeeID)
		}
		if c := findConflict(wd, v.ID, start, end, "", now); c != nil {
			return conflictError(c, wd)
		}
		if c := findOpenTripConflict(wd, v.ID, start, end, "", now); c != nil {
			return conflictError(c, wd)
		}
		if c := findEmployeeConflict(wd.reservations, emp.ID, v.ID, start, end, ""); c != nil {
			return employeeConflictError(c, wd)
		}
		id, err := tx.NextID("reservations", "R")
		if err != nil {
			return err
		}
		res := domain.Reservation{
			ID: id, VehicleID: v.ID, EmployeeID: emp.ID, EmployeeName: emp.Name,
			StartAt: domain.FormatTime(start), EndAt: domain.FormatTime(end),
			Destination: deref(in.Destination), Usage: usage, ProjectCode: deref(in.ProjectCode),
			Department: emp.Department, Status: "active", UpdatedAt: domain.FormatTime(now),
			Purpose: deref(in.Purpose),
		}
		res.ProjectName = projectName(tx, res.ProjectCode, in.ProjectName)
		if err := tx.PutReservation(&res); err != nil {
			return err
		}
		out = wd.reservationView(res)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, out)
	return nil
}

func deref(p *string) string {
	if p == nil {
		return ""
	}
	return strings.TrimSpace(*p)
}

func (s *Server) patchReservation(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in reservationInput
	if err := decode(r, &in); err != nil {
		return err
	}
	if in.EmployeeID == nil || *in.EmployeeID == "" {
		return badField("employeeId", "employeeId 필요")
	}
	now := s.now()
	var out domain.Reservation
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		res, err := tx.Reservation(id)
		if err != nil {
			return err
		}
		if res == nil {
			return notFound("예약", id)
		}
		if res.EmployeeID != *in.EmployeeID {
			return errf(http.StatusForbidden, "NOT_OWNER", "본인 예약만 바꿀 수 있습니다")
		}
		if !res.Blocking() {
			return badField("status", "%s 상태 예약은 바꿀 수 없습니다", res.Status)
		}
		startS, endS := res.StartAt, res.EndAt
		startChanged := false
		if in.StartAt != nil && *in.StartAt != "" {
			if t, ok := domain.ParseTime(*in.StartAt); ok && !t.Equal(domain.MustTime(res.StartAt)) {
				startChanged = true
			}
			startS = *in.StartAt
		}
		if in.EndAt != nil && *in.EndAt != "" {
			endS = *in.EndAt
		}
		start, end, err := validateTimes(startS, endS, startChanged, now)
		if err != nil {
			return err
		}
		vehicleID := res.VehicleID
		if in.VehicleID != nil && *in.VehicleID != "" {
			v, ok := wd.vehicles[*in.VehicleID]
			if !ok || v.DeletedAt != nil {
				return badField("vehicleId", "선택한 차량을 찾을 수 없습니다")
			}
			vehicleID = v.ID
		}
		targetVeh, ok := wd.vehicles[vehicleID]
		if !ok || targetVeh.DeletedAt != nil {
			return badField("vehicleId", "선택한 차량을 찾을 수 없습니다")
		}
		if targetVeh.Kind != "corporate" {
			return badField("vehicleId", "법인차량만 예약할 수 있습니다")
		}
		// A new car or a new start time is a new booking: the car must be bookable.
		if vehicleID != res.VehicleID || startChanged {
			if e := vehicleUnavailable(targetVeh); e != nil {
				return e
			}
		}
		// The car is already out: only the return time and details can change.
		if res.Status == "in_use" && (startChanged || vehicleID != res.VehicleID) {
			return badField("status", "운행 중인 예약은 차량과 출발 시각을 바꿀 수 없습니다")
		}
		if in.Usage != nil && *in.Usage != "" {
			if *in.Usage != "general" && *in.Usage != "commute" {
				return badField("usage", "usage는 general 또는 commute")
			}
			res.Usage = *in.Usage
		}
		if c := findConflict(wd, vehicleID, start, end, res.ID, now); c != nil {
			return conflictError(c, wd)
		}
		if c := findOpenTripConflict(wd, vehicleID, start, end, res.ID, now); c != nil {
			return conflictError(c, wd)
		}
		if c := findEmployeeConflict(wd.reservations, res.EmployeeID, vehicleID, start, end, res.ID); c != nil {
			return employeeConflictError(c, wd)
		}
		res.VehicleID = vehicleID
		res.StartAt, res.EndAt = domain.FormatTime(start), domain.FormatTime(end)
		if in.Destination != nil {
			res.Destination = deref(in.Destination)
		}
		if in.Purpose != nil {
			res.Purpose = deref(in.Purpose)
		}
		if in.ProjectCode != nil {
			code := deref(in.ProjectCode)
			if code != res.ProjectCode || in.ProjectName != nil {
				res.ProjectName = projectName(tx, code, in.ProjectName)
			}
			res.ProjectCode = code
		}
		res.UpdatedAt = domain.FormatTime(now)
		if err := tx.PutReservation(res); err != nil {
			return err
		}
		out = wd.reservationView(*res)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) deleteReservation(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	emp := strings.TrimSpace(r.URL.Query().Get("employeeId"))
	if emp == "" {
		return badField("employeeId", "employeeId 필요")
	}
	now := s.now()
	var out domain.Reservation
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		res, err := tx.Reservation(id)
		if err != nil {
			return err
		}
		if res == nil {
			return notFound("예약", id)
		}
		if res.EmployeeID != emp {
			return errf(http.StatusForbidden, "NOT_OWNER", "본인 예약만 취소할 수 있습니다")
		}
		switch res.Status {
		case "cancelled", "cancelled_by_admin":
			// already cancelled: idempotent
		case "active":
			res.Status = "cancelled"
			res.UpdatedAt = domain.FormatTime(now)
			if err := tx.PutReservation(res); err != nil {
				return err
			}
		default:
			return badField("status", "%s 상태 예약은 취소할 수 없습니다", res.Status)
		}
		out = wd.reservationView(*res)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) adminCancelReservation(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in struct {
		Reason *string `json:"reason"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	reason := deref(in.Reason)
	if reason == "" {
		return badField("reason", "취소 사유가 필요합니다")
	}
	now := s.now()
	var out domain.Reservation
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		res, err := tx.Reservation(id)
		if err != nil {
			return err
		}
		if res == nil {
			return notFound("예약", id)
		}
		if res.Status == "returned" {
			return badField("status", "반납된 예약은 취소할 수 없습니다")
		}
		res.Status = "cancelled_by_admin"
		res.CancelReason = &reason
		res.UpdatedAt = domain.FormatTime(now)
		if err := tx.PutReservation(res); err != nil {
			return err
		}
		out = wd.reservationView(*res)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) availability(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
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
		return errf(http.StatusBadRequest, "RESERVATION_END_BEFORE_START", "to가 from보다 늦어야 합니다")
	}
	if err := checkDateSpan(from, to); err != nil {
		return err
	}
	exclude := q.Get("excludeReservationId")
	now := s.now()
	var out map[string]any
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		v, ok := wd.vehicles[id]
		if !ok || v.DeletedAt != nil {
			return notFound("차량", id)
		}
		if v.Kind != "corporate" {
			return badField("vehicleId", "법인차량만 예약할 수 있습니다")
		}
		vv := wd.vehicleView(v)
		list := []domain.Reservation{}
		coveredTrip := map[string]bool{}
		for _, res := range wd.reservations {
			if res.VehicleID == id && res.ID != exclude && res.Blocking() &&
				overlaps(from, to, domain.MustTime(res.StartAt), domain.MustTime(res.EndAt)) {
				list = append(list, wd.reservationView(res))
				if res.TripID != nil {
					coveredTrip[*res.TripID] = true
				}
			}
		}
		// Reflect unreserved or overdue open trips whose effective busy window
		// overlaps [from, to) so timetables and availability agree (AX-03, usertest #23).
		for _, raw := range wd.trips {
			if raw.VehicleID != id || !raw.Open() || raw.Cancelled() {
				continue
			}
			if exclude != "" && raw.ReservationID != nil && *raw.ReservationID == exclude {
				continue
			}
			tStart, effEnd, _, unbounded, okW := openTripWindow(wd, raw, now)
			if !okW {
				continue
			}
			busyEnd := openTripBusyEnd(effEnd, unbounded, to)
			if !overlaps(from, to, tStart, busyEnd) {
				continue
			}
			if !coveredTrip[raw.ID] {
				list = append(list, syntheticReservationForOpenTrip(wd, raw, busyEnd))
			}
		}
		sortReservationsAsc(list)
		var conflict *domain.ReservationConflict
		if c := findConflict(wd, id, from, to, exclude, now); c != nil {
			c.Reservation = wd.reservationView(c.Reservation)
			conflict = c
		} else if c := findOpenTripConflict(wd, id, from, to, exclude, now); c != nil {
			conflict = c
		}
		out = map[string]any{
			"vehicleId": id, "from": domain.FormatTime(from), "to": domain.FormatTime(to),
			"available": conflict == nil && vehicleUnavailable(v) == nil, "reservations": list, "conflict": conflict,
			"openTrip": vv.OpenTrip,
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

type adminReservationsResponse struct {
	Summary             adminReservationSummary `json:"summary"`
	Reservations        []domain.Reservation    `json:"reservations"`
	UnreservedOpenTrips []domain.Trip           `json:"unreservedOpenTrips"`
}

// buildAdminReservationView computes the unified reservation + open-trip summary
// using the same canonical classifyOpenTrip and isWaitingTrip functions as
// dispatch, overview, export preview, and stats (AX-07, AX-16, usertest #8).
func buildAdminReservationView(
	wd *world,
	allViewed []domain.Trip,
	from, to *time.Time,
	vehicleID, employeeID string,
	statuses map[string]bool,
	now time.Time,
) (adminReservationSummary, []domain.Reservation, []domain.Trip) {
	var sum adminReservationSummary
	nowDayStart := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, domain.KST)
	tripByID := make(map[string]domain.Trip, len(allViewed))
	tripByResID := map[string]domain.Trip{}
	linkedRes := map[string]bool{}
	for _, tv := range allViewed {
		tripByID[tv.ID] = tv
		if !tv.Cancelled() && tv.ReservationID != nil {
			linkedRes[*tv.ReservationID] = true
			tripByResID[*tv.ReservationID] = tv
		}
	}

	resList := []domain.Reservation{}
	countedOpenTrip := map[string]bool{}
	for _, rawRes := range wd.reservations {
		if vehicleID != "" && rawRes.VehicleID != vehicleID {
			continue
		}
		if employeeID != "" && rawRes.EmployeeID != employeeID {
			continue
		}
		if statuses != nil && !statuses[rawRes.Status] {
			continue
		}
		rs, re := domain.MustTime(rawRes.StartAt), domain.MustTime(rawRes.EndAt)
		var linkedOpen *domain.Trip
		if rawRes.TripID != nil {
			if tv, ok := tripByID[*rawRes.TripID]; ok && tv.Open() && !tv.Cancelled() {
				cp := tv
				linkedOpen = &cp
			}
		}
		if linkedOpen == nil {
			if tv, ok := tripByResID[rawRes.ID]; ok && tv.Open() && !tv.Cancelled() {
				cp := tv
				linkedOpen = &cp
			}
		}
		effEnd := re
		if linkedOpen != nil {
			if now.After(effEnd) {
				effEnd = now
			}
			_, isLate := classifyOpenTrip(*linkedOpen, wd.reservations, now)
			if isLate && from != nil && from.After(nowDayStart) && to != nil && rs.Before(*to) && to.After(effEnd) {
				effEnd = *to
			}
		}
		if from != nil && effEnd.Before(*from) {
			continue
		}
		if to != nil && rs.After(*to) {
			continue
		}
		rv := wd.reservationView(rawRes)
		resList = append(resList, rv)
		sum.Total++
		switch rv.Status {
		case "cancelled", "cancelled_by_admin":
			sum.Cancelled++
		case "returned":
			sum.Returned++
		case "in_use":
			if linkedOpen != nil {
				countedOpenTrip[linkedOpen.ID] = true
				iu, lt := classifyOpenTrip(*linkedOpen, wd.reservations, now)
				if lt {
					sum.Late++
				} else if iu {
					sum.InUse++
				}
				sum.InProgress++
			} else {
				isLate, _ := rules.IsReservationOverdue(re, now)
				if isLate {
					sum.Late++
				} else {
					sum.InUse++
				}
				sum.InProgress++
			}
		case "active":
			if !now.Before(rs.Add(dispatchNotStartedGrace)) {
				sum.NotStarted++
			} else {
				sum.Active++
			}
		}
	}
	sortReservationsAsc(resList)

	unreservedOpen := []domain.Trip{}
	for _, tv := range allViewed {
		if tv.Cancelled() {
			continue
		}
		tk := tv.Kind
		if tk == "" {
			if veh, ok := wd.vehicles[tv.VehicleID]; ok {
				tk = veh.Kind
			}
		}
		if tk != "corporate" {
			continue
		}
		if vehicleID != "" && tv.VehicleID != vehicleID {
			continue
		}
		if employeeID != "" && tv.EmployeeID != employeeID {
			continue
		}
		st, ok := domain.ParseTime(tv.StartedAt)
		if !ok {
			continue
		}
		inTripScope := (from == nil || !st.Before(*from)) && (to == nil || !st.After(*to))
		if inTripScope && isWaitingTrip(tv) {
			sum.Waiting++
		}
		if !tv.Open() || countedOpenTrip[tv.ID] {
			continue
		}
		if tv.ReservationID != nil && linkedRes[*tv.ReservationID] {
			// Linked to a reservation outside the status filter, skip from unreserved list.
			if statuses != nil {
				continue
			}
		}
		_, effEnd, _, _, okW := openTripWindow(wd, tv, now)
		if !okW {
			effEnd = now
		}
		_, isLateOpen := classifyOpenTrip(tv, wd.reservations, now)
		if isLateOpen && from != nil && from.After(nowDayStart) && to != nil && st.Before(*to) && to.After(effEnd) {
			effEnd = *to
		}
		if from != nil && effEnd.Before(*from) {
			continue
		}
		if to != nil && st.After(*to) {
			continue
		}
		if statuses != nil && !statuses["in_use"] {
			continue
		}
		unreservedOpen = append(unreservedOpen, tv)
		iu, lt := classifyOpenTrip(tv, wd.reservations, now)
		if lt {
			sum.Late++
		} else if iu {
			sum.InUse++
		}
		sum.InProgress++
	}
	sortTripsDesc(unreservedOpen)
	return sum, resList, unreservedOpen
}

// GET /api/admin/reservations?month=YYYY-MM|from=&to=&date=&vehicleId=&employeeId=&status=
func (s *Server) listAdminReservations(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	now := s.now().In(domain.KST)
	var from, to *time.Time
	if dRaw := strings.TrimSpace(q.Get("date")); dRaw != "" {
		d, err := time.ParseInLocation("2006-01-02", dRaw, domain.KST)
		if len(dRaw) != 10 || err != nil {
			return badField("date", "date는 YYYY-MM-DD 형식입니다: %s", dRaw)
		}
		dEnd := d.AddDate(0, 0, 1).Add(-time.Nanosecond)
		from, to = &d, &dEnd
	}
	if mRaw := strings.TrimSpace(q.Get("month")); mRaw != "" {
		_, mStart, mEnd, perr := parseMonthParam(mRaw, now)
		if perr != nil {
			return perr
		}
		from, to = &mStart, &mEnd
	}
	f, tEnd, hf, ht, perr := parseDayRange(q.Get("from"), q.Get("to"))
	if perr != nil {
		return perr
	}
	if hf {
		from = &f
	}
	if ht {
		to = &tEnd
	}
	if from != nil && to != nil {
		if to.Before(*from) {
			return badField("to", "to가 from보다 빠릅니다")
		}
		if err := checkDateSpan(*from, *to); err != nil {
			return err
		}
	}
	statuses := splitList(q.Get("status"))
	var out adminReservationsResponse
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		allViewed := wd.viewedAllTrips(now)
		out.Summary, out.Reservations, out.UnreservedOpenTrips = buildAdminReservationView(
			wd, allViewed, from, to, strings.TrimSpace(q.Get("vehicleId")), strings.TrimSpace(q.Get("employeeId")), statuses, now,
		)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
