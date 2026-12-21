package api

import (
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/fleet"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// world is a snapshot of everything views need, loaded once per request.
type world struct {
	vehicles     map[string]domain.Vehicle
	employees    map[string]domain.Employee
	trips        []domain.Trip
	reservations []domain.Reservation
	maintenance  []domain.MaintenanceRecord
	gapAcks      map[string]domain.GapAck
	settings     domain.AdminSettings
	// now is the request time (vehicle views compute openTrip with it).
	now time.Time
}

func gapAckKey(vehicleID, afterTripID, beforeTripID string) string {
	return vehicleID + ":" + afterTripID + ":" + beforeTripID
}

// loadWorld reads the snapshot with the server clock (tests replace it).
func (s *Server) loadWorld(tx *store.Tx) (*world, error) { return loadWorldAt(tx, s.now()) }

func loadWorldAt(tx *store.Tx, now time.Time) (*world, error) {
	w := &world{
		vehicles:  map[string]domain.Vehicle{},
		employees: map[string]domain.Employee{},
		gapAcks:   map[string]domain.GapAck{},
		now:       now,
	}
	vs, err := tx.Vehicles()
	if err != nil {
		return nil, err
	}
	for _, v := range vs {
		w.vehicles[v.ID] = v
	}
	es, err := tx.Employees()
	if err != nil {
		return nil, err
	}
	for _, e := range es {
		w.employees[e.ID] = e
	}
	if w.trips, err = tx.Trips(); err != nil {
		return nil, err
	}
	if w.reservations, err = tx.Reservations(); err != nil {
		return nil, err
	}
	if w.maintenance, err = tx.Maintenance(); err != nil {
		return nil, err
	}
	acks, err := tx.GapAcks()
	if err != nil {
		return nil, err
	}
	for _, a := range acks {
		w.gapAcks[a.ID] = a
	}
	if w.settings, err = tx.Settings(); err != nil {
		return nil, err
	}
	return w, nil
}

// usualOrigin is the 출발지 filled when a driver leaves it empty: the one
// the car's trips started from most, else the one the company's trips
// started from most ("" when no trip has one). A tie goes to the place used
// last. Company cars usually come back to the office, so the previous
// arrival is the wrong guess (판교 연구소 → 판교 연구소).
func (w *world) usualOrigin(vehicleID string) string {
	pick := func(match func(domain.Trip) bool) string {
		count := map[string]int{}
		last := map[string]time.Time{}
		for _, t := range w.trips {
			o := strings.TrimSpace(t.Origin)
			if o == "" || t.Cancelled() || !match(t) {
				continue
			}
			count[o]++
			if st, ok := domain.ParseTime(t.StartedAt); ok && st.After(last[o]) {
				last[o] = st
			}
		}
		best := ""
		for o, n := range count {
			switch {
			case best == "", n > count[best]:
				best = o
			case n == count[best] && (last[o].After(last[best]) || (last[o].Equal(last[best]) && o < best)):
				best = o
			}
		}
		return best
	}
	if o := pick(func(t domain.Trip) bool { return t.VehicleID == vehicleID }); o != "" {
		return o
	}
	kind := ""
	if v, ok := w.vehicles[vehicleID]; ok {
		kind = v.Kind
	}
	return pick(func(t domain.Trip) bool {
		if v, ok := w.vehicles[t.VehicleID]; ok && kind != "" {
			return v.Kind == kind
		}
		return true
	})
}

// replaceTrip puts t into w.trips (insert or update).
func (w *world) replaceTrip(t domain.Trip) {
	for i := range w.trips {
		if w.trips[i].ID == t.ID {
			w.trips[i] = t
			return
		}
	}
	w.trips = append(w.trips, t)
}

// vehicleView computes status, lastOdo, lastDestination and openTrip.
// lastOdo is the arrival value of the trip that arrived latest (NFR-404);
// a trip that arrived without a value is skipped for the hint.
func (w *world) vehicleView(v domain.Vehicle) domain.Vehicle {
	if v.Category == "" {
		v.Category = "승용"
	}
	if v.Status != "maintenance" {
		v.Status = "available"
	}
	if v.Ownership == "" {
		v.Ownership = "owned"
	}
	v.HarshUse = domain.Ptr(v.Harsh())
	v.OpenTrip = nil
	var last *domain.Trip
	var lastAt time.Time
	for i := range w.trips {
		t := &w.trips[i]
		if t.VehicleID != v.ID || t.Cancelled() {
			continue
		}
		if t.Open() {
			v.Status = "in_use"
			continue
		}
		if t.EndOdo == nil || t.EndedAt == nil {
			continue
		}
		at := domain.MustTime(*t.EndedAt)
		if last == nil || at.After(lastAt) {
			last, lastAt = t, at
		}
	}
	if last != nil {
		odo := *last.EndOdo
		dest := last.Destination
		v.LastOdo = &odo
		v.LastDestination = &dest
	}
	if o := w.usualOrigin(v.ID); o != "" {
		v.UsualOrigin = &o
	}
	if o := w.openTripOf(v.ID, ""); o != nil {
		v.OpenTrip = w.openTripInfo(*o, w.now)
	}
	if v.Kind == "corporate" {
		// The dates shown are the ones alerts and 새 예약 judge by (a newer
		// 정기검사·보험 갱신 record wins over a stale vehicle date).
		recs := recordsOf(w.maintenance, v.ID)
		if due, ok, estimated := fleet.InspectionDueOf(v, recs, w.now); ok && !estimated {
			s := due.Format("2006-01-02")
			v.InspectionDueAt = &s
		}
		if due, ok := fleet.InsuranceDueOf(v, recs); ok {
			s := due.Format("2006-01-02")
			v.InsuranceDueAt = &s
		}
	}
	v.LegalAlert = w.vehicleLegalAlert(v)
	return v
}

func (w *world) vehicleLegalAlert(v domain.Vehicle) *domain.VehicleLegalAlert {
	if v.Kind != "corporate" || v.DeletedAt != nil {
		return nil
	}
	recs := fillRecordOdo(recordsOf(w.maintenance, v.ID), w.trips, v)
	alerts := fleet.Alerts(v, recs, w.now)
	var best *domain.VehicleLegalAlert
	bestRem := 1 << 30
	for _, a := range alerts {
		if a.Group != fleet.GroupLegal || (a.Level != fleet.LevelMismatch && a.Level != fleet.LevelCheck) || a.DueAt == nil {
			continue
		}
		rem := 0
		if a.RemainingDays != nil {
			rem = *a.RemainingDays
		}
		expired := a.Level == fleet.LevelMismatch || rem < 0 || (a.Kind == "insurance" && rem <= 0)
		lv := "due"
		if expired {
			lv = "overdue"
		}
		cand := &domain.VehicleLegalAlert{
			Level:   lv,
			Kind:    a.Kind,
			Label:   a.Item,
			Date:    *a.DueAt,
			Expired: expired,
		}
		if best == nil ||
			(cand.Level == "overdue" && best.Level != "overdue") ||
			(cand.Level == best.Level && rem < bestRem) {
			best = cand
			bestRem = rem
		}
	}
	return best
}

// openTripOf is the latest running trip on the vehicle, leaving out the
// given employee's own ("" = anyone).
func (w *world) openTripOf(vehicleID, exceptEmployee string) *domain.Trip {
	var best *domain.Trip
	for i := range w.trips {
		t := &w.trips[i]
		if t.VehicleID != vehicleID || !t.Open() || (exceptEmployee != "" && t.EmployeeID == exceptEmployee) {
			continue
		}
		if best == nil || domain.MustTime(t.StartedAt).After(domain.MustTime(best.StartedAt)) {
			best = t
		}
	}
	return best
}

func (w *world) openTripInfo(t domain.Trip, now time.Time) *domain.OpenTrip {
	name := t.EmployeeName
	if e, ok := w.employees[t.EmployeeID]; ok {
		name = e.Name
	}
	day := rules.ReturnDay(t, w.reservations)
	var start *int
	if t.StartOdo != nil {
		start = domain.Ptr(*t.StartOdo)
	}
	return &domain.OpenTrip{TripID: t.ID, EmployeeID: t.EmployeeID, EmployeeName: name, StartedAt: t.StartedAt,
		StartOdo: start, ReturnDate: day, ReturnDatePassed: rules.ReturnDayPassed(day, now), Open: t.Open()}
}

// tripView refreshes copied vehicle fields, derives the v2 fields older
// documents lack (NFR-402) and the read-time checks.
func (w *world) tripView(t domain.Trip, now time.Time) domain.Trip {
	if v, ok := w.vehicles[t.VehicleID]; ok {
		t.PlateNo, t.Model = v.PlateNo, v.Model
		if t.Kind == "" {
			t.Kind = v.Kind
		}
	}
	if t.Checks == nil {
		t.Checks = []domain.TripCheck{}
	}
	if t.Status == "" {
		t.Status = domain.TripCompleted
		if t.EndedAt == nil {
			t.Status = domain.TripInUse
		}
	}
	normalizeTrip(&t, w.reservations)
	if !t.IsRoute() {
		t.RouteKm, t.RouteMinutes, t.RouteProvider = nil, nil, ""
	}
	rules.RefreshOpen(&t, w.trips, w.reservations, w.settings, now)
	t.OrganizeStatus = rules.OrganizeStatus(t)
	t.NeedsSupplement = rules.NeedsSupplement(t)
	t.SuggestedDestination = ""
	if !t.Cancelled() && strings.TrimSpace(t.Destination) == "" {
		t.SuggestedDestination = w.reservationDestination(t.ReservationID)
	}
	t.UsualDistanceKm = rules.UsualDistance(t, w.trips)
	t.ReasonWord, t.ReasonMore = rules.ReasonSummary(t, w.trips, now)
	return t
}

// prevEndView is the previous trip's arrival summary shown only on trip detail (§3.1).
type prevEndView struct {
	Odo          int    `json:"odo"`
	EndedAt      string `json:"endedAt"`
	EmployeeName string `json:"employeeName"`
}

func (w *world) prevEndOf(t domain.Trip) *prevEndView {
	if t.IsRoute() {
		return nil
	}
	prev := rules.PreviousWithValue(t, w.trips)
	if prev == nil || prev.EndOdo == nil || prev.EndedAt == nil {
		return nil
	}
	name := prev.EmployeeName
	if emp, ok := w.employees[prev.EmployeeID]; ok && emp.Name != "" {
		name = emp.Name
	}
	return &prevEndView{
		Odo:          *prev.EndOdo,
		EndedAt:      *prev.EndedAt,
		EmployeeName: name,
	}
}

func (w *world) reservationDestination(resID *string) string {
	if resID == nil {
		return ""
	}
	for _, r := range w.reservations {
		if r.ID == *resID {
			return strings.TrimSpace(r.Destination)
		}
	}
	return ""
}

// normalizeTrip fills the v2 fields from their older meaning (NFR-402).
func normalizeTrip(t *domain.Trip, res []domain.Reservation) {
	t.StartOdoSource = t.StartSource()
	t.EndOdoSource = t.EndSource()
	t.Stops = t.StopList()
	t.Fuels = t.FuelList()
	t.ReturnDate = rules.ReturnDay(*t, res)
	t.StartPhotoPolicy = t.Policy()
	if t.StartPhotoConditions == nil {
		t.StartPhotoConditions = []string{}
	}
	if t.ReturnDateHistory == nil {
		t.ReturnDateHistory = []domain.ReturnDateChange{}
	}
	if t.Edits == nil {
		t.Edits = []domain.TripEdit{}
	}
}

func (w *world) reservationView(r domain.Reservation) domain.Reservation {
	if v, ok := w.vehicles[r.VehicleID]; ok {
		r.PlateNo, r.Model = v.PlateNo, v.Model
	}
	if e, ok := w.employees[r.EmployeeID]; ok {
		r.EmployeeName, r.Department = e.Name, e.Department
	}
	if r.Usage == "" {
		r.Usage = "general"
	}
	r.BlockedBy = nil
	if r.Status == "active" {
		if o := w.openTripOf(r.VehicleID, ""); o != nil && (r.TripID == nil || *r.TripID != o.ID) {
			if sch, ok := rules.CheckReturn(*o, w.reservations, w.now); ok && (sch.Overdue || w.now.After(sch.PlannedEnd)) {
				name, dept := w.fillPerson(o.EmployeeID, o.EmployeeName, o.Department)
				mins := sch.LateMinutes
				if mins <= 0 {
					mins = int(w.now.Sub(sch.PlannedEnd) / time.Minute)
					if mins < 1 {
						mins = 1
					}
				}
				r.BlockedBy = &domain.ReservationBlocker{
					TripID:       o.ID,
					EmployeeID:   o.EmployeeID,
					EmployeeName: name,
					Department:   dept,
					StartedAt:    o.StartedAt,
					PlannedEndAt: domain.FormatTime(sch.PlannedEnd),
					Overdue:      sch.Overdue,
					LateMinutes:  mins,
				}
			}
		}
	}
	return r
}

// judge runs rules on t against the current world.
func (w *world) judge(t *domain.Trip, now time.Time) {
	rules.Apply(t, w.trips, w.reservations, w.settings, now)
}

// rejudgeNext re-evaluates the trips whose checks depend on t: the
// neighbours by start time (ODO_ORDER), the trip t follows by arrival time
// and the trips that follow t (ODO_GAP/ODO_BACKWARD, NFR-404), and trips t
// closed or failed to close (POL-202). A confirmed trip that gains a new
// check or mismatch needs review again.
//
// Nothing depends on a route-distance trip (POL-206): continuity skips it
// and route trips are not compared with each other. A route trip is
// compared in time with the same person's other trips, so those overlapping
// t (or flagged TIME_OVERLAP before) are judged again.
func (w *world) rejudgeNext(tx *store.Tx, t domain.Trip, now time.Time) error {
	return w.rejudgeEdited(tx, t, t, now)
}

func eqStrPtr(a, b *string) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

func samePhotoHash(a, b domain.Trip) bool {
	for _, h := range []*string{a.StartPhotoHash, a.EndPhotoHash} {
		if h == nil || *h == "" {
			continue
		}
		if (b.StartPhotoHash != nil && *b.StartPhotoHash == *h) || (b.EndPhotoHash != nil && *b.EndPhotoHash == *h) {
			return true
		}
	}
	return false
}

// rejudgeEdited re-evaluates trips affected when a trip changes from before to
// after (including start/arrival timestamp edits, destination/stops edits for
// USUAL_FAR, cross-vehicle DUPLICATE_PHOTO, 3-way TIME_OVERLAP, and cancellations).
func (w *world) rejudgeEdited(tx *store.Tx, before, after domain.Trip, now time.Time) error {
	if before.IsRoute() && after.IsRoute() {
		return nil
	}
	ids := map[string]bool{}
	collect := func(ref domain.Trip, universe []domain.Trip) {
		normDest := ""
		if ref.Kind != "personal" && !ref.IsRoute() {
			normDest = rules.NormDestination(ref.Destination)
		}
		for i := range universe {
			o := &universe[i]
			if o.ID == after.ID {
				continue
			}
			if (o.ClosedBy != nil && o.ClosedBy.TripID == after.ID) || (o.CloseBlock != nil && o.CloseBlock.TripID == after.ID) {
				ids[o.ID] = true
			}
			if o.Cancelled() {
				continue
			}
			if o.EmployeeID == ref.EmployeeID && o.IsRoute() &&
				(timesOverlap(*o, ref) || hasCheck(o.Checks, "TIME_OVERLAP")) {
				ids[o.ID] = true
			}
			if samePhotoHash(ref, *o) {
				ids[o.ID] = true
			}
			if normDest != "" && o.Kind != "personal" && !o.IsRoute() && rules.NormDestination(o.Destination) == normDest {
				ids[o.ID] = true
			}
			if o.VehicleID == ref.VehicleID {
				ids[o.ID] = true
			}
		}
	}

	collect(after, w.trips)
	if before.ID == after.ID {
		beforeUniverse := make([]domain.Trip, len(w.trips))
		copy(beforeUniverse, w.trips)
		for i := range beforeUniverse {
			if beforeUniverse[i].ID == before.ID {
				beforeUniverse[i] = before
				break
			}
		}
		collect(before, beforeUniverse)
	}
	delete(ids, after.ID)
	for i := range w.trips {
		if !ids[w.trips[i].ID] {
			continue
		}
		n := w.trips[i]
		if err := w.rejudge(tx, &n, now); err != nil {
			return err
		}
	}
	return nil
}

// timesOverlap: both trips have arrived and their times overlap.
func timesOverlap(a, b domain.Trip) bool {
	if a.EndedAt == nil || b.EndedAt == nil {
		return false
	}
	as, ae := domain.MustTime(a.StartedAt), domain.MustTime(*a.EndedAt)
	bs, be := domain.MustTime(b.StartedAt), domain.MustTime(*b.EndedAt)
	return as.Before(be) && ae.After(bs)
}

func hasCheck(cs []domain.TripCheck, code string) bool {
	for _, c := range cs {
		if c.Code == code {
			return true
		}
	}
	return false
}

// rejudge re-evaluates one stored trip and saves it.
func (w *world) rejudge(tx *store.Tx, n *domain.Trip, now time.Time) error {
	before := map[string]bool{}
	for _, c := range n.Checks {
		before[c.Code] = true
	}
	w.judge(n, now)
	if n.ReviewStatus == "confirmed" {
		for _, c := range n.Checks {
			if !before[c.Code] && (c.Level == rules.LevelCheck || c.Level == rules.LevelMismatch) {
				n.ReviewStatus, n.ConfirmedBy, n.ConfirmedAt = "unconfirmed", nil, nil
				break
			}
		}
	}
	w.replaceTrip(*n)
	return tx.PutTrip(n)
}

// ---------- query helpers ----------

// maxQuerySpan caps date-range queries to at most 1 year (366 days).
const maxQuerySpan = 366 * 24 * time.Hour

func checkDateSpan(from, to time.Time) *apiError {
	f := from.In(domain.KST)
	t := to.In(domain.KST)
	fDay := time.Date(f.Year(), f.Month(), f.Day(), 0, 0, 0, 0, domain.KST)
	tDay := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, domain.KST)
	if tDay.Sub(fDay) > maxQuerySpan {
		return badField("to", "조회 기간은 최대 1년입니다")
	}
	return nil
}

// parseDayRange reads from/to as YYYY-MM-DD (KST whole day) or full times.
func parseDayRange(fromS, toS string) (from, to time.Time, hasFrom, hasTo bool, err *apiError) {
	if fromS != "" {
		t, ok := parseDayOrTime(fromS, false)
		if !ok {
			return from, to, false, false, badField("from", "from 형식 오류: %s", fromS)
		}
		from, hasFrom = t, true
	}
	if toS != "" {
		t, ok := parseDayOrTime(toS, true)
		if !ok {
			return from, to, false, false, badField("to", "to 형식 오류: %s", toS)
		}
		to, hasTo = t, true
	}
	return from, to, hasFrom, hasTo, nil
}

func parseDayOrTime(s string, endOfDay bool) (time.Time, bool) {
	if d, err := time.ParseInLocation("2006-01-02", s, domain.KST); err == nil {
		if endOfDay {
			return d.AddDate(0, 0, 1).Add(-time.Nanosecond), true // 23:59:59.999…: a time with a fraction of a second is still that day
		}
		return d, true
	}
	return domain.ParseTime(s)
}

func splitList(s string) map[string]bool {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	m := map[string]bool{}
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			m[p] = true
		}
	}
	return m
}

func sortTripsDesc(ts []domain.Trip) {
	sort.SliceStable(ts, func(i, j int) bool {
		return domain.MustTime(ts[i].StartedAt).After(domain.MustTime(ts[j].StartedAt))
	})
}

func sortReservationsAsc(rs []domain.Reservation) {
	sort.SliceStable(rs, func(i, j int) bool {
		return domain.MustTime(rs[i].StartAt).Before(domain.MustTime(rs[j].StartAt))
	})
}
