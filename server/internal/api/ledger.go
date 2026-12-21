package api

// 차량별 장부 보기 (docs/plan/17-final-scope.md §2.3):
//
//	GET  /api/admin/ledger?month=YYYY-MM
//	GET  /api/admin/ledger/{vehicleId}?month=YYYY-MM
//	POST /api/admin/ledger/{vehicleId}/gaps/ack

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
	ledgerStateTodo  = "todo"
	ledgerStateDone  = "done"
	ledgerStateEmpty = "empty"
)

var ledgerStateOrder = map[string]int{
	ledgerStateTodo:  0,
	ledgerStateDone:  1,
	ledgerStateEmpty: 2,
}

type ledgerListVehicle struct {
	VehicleID string `json:"vehicleId"`
	Model     string `json:"model"`
	PlateNo   string `json:"plateNo"`
	TripCount int    `json:"tripCount"`
	Confirmed int    `json:"confirmed"`
	Waiting   int    `json:"waiting"`
	Gaps      int    `json:"gaps"`
	State     string `json:"state"` // todo | done | empty
}

type ledgerListResponse struct {
	Month    string              `json:"month"`
	Vehicles []ledgerListVehicle `json:"vehicles"`
}

type ledgerRemaining struct {
	Waiting  int `json:"waiting"`
	Mismatch int `json:"mismatch"`
	Gaps     int `json:"gaps"`
	Missing  int `json:"missing"`
	InUse    int `json:"inUse"`
}

type ledgerSummary struct {
	DoneTrips int  `json:"doneTrips"`
	Km        int  `json:"km"`
	Confirmed int  `json:"confirmed"`
	GapCount  int  `json:"gapCount"`
	GapKm     int  `json:"gapKm"`
	LastOdo   *int `json:"lastOdo"`
}

type ledgerTripRow struct {
	ID              string  `json:"id"`
	StartedAt       string  `json:"startedAt"`
	EndedAt         *string `json:"endedAt"`
	Status          string  `json:"status"`
	EmployeeID      string  `json:"employeeId"`
	EmployeeName    string  `json:"employeeName"`
	Department      string  `json:"department"`
	Origin          string  `json:"origin"`
	Destination     string  `json:"destination"`
	Usage           string  `json:"usage"`
	StartOdo        *int    `json:"startOdo"`
	EndOdo          *int    `json:"endOdo"`
	DistanceKm      *int    `json:"distanceKm"`
	UsualDistanceKm *int    `json:"usualDistanceKm,omitempty"`
	Verdict         string  `json:"verdict"`
	ReasonWord      string  `json:"reasonWord"`
	ReasonMore      int     `json:"reasonMore"`
	ReviewStatus    string  `json:"reviewStatus"`
}

type ledgerTripRowItem struct {
	Type string        `json:"type"` // "trip"
	Trip ledgerTripRow `json:"trip"`
}

type ledgerGapReservation struct {
	ID           string `json:"id"`
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	Department   string `json:"department"`
}

type ledgerGapAckView struct {
	Reason string `json:"reason"`
	ByName string `json:"byName"`
	At     string `json:"at"`
}

type ledgerGapRowItem struct {
	Type         string `json:"type"` // "gap"
	VehicleID    string `json:"vehicleId"`
	AfterTripID  string `json:"afterTripId"`
	BeforeTripID string `json:"beforeTripId"`
	FromOdo      int    `json:"fromOdo"`
	ToOdo        int    `json:"toOdo"`
	Km           int    `json:"km"`
	// From is the earlier trip's arrival, To the later trip's start.
	From        string                `json:"from"`
	To          string                `json:"to"`
	Reservation *ledgerGapReservation `json:"reservation"`
	// Candidates are who may have driven the gap, in this order: who booked
	// the car in it, the driver before, the driver after (one row each).
	Candidates        []gapCandidate `json:"candidates"`
	DefaultEmployeeID string         `json:"defaultEmployeeId"`
	RequestedAt       *string        `json:"requestedAt"`
	// Request is the newest 입력 요청 for this gap (open or answered).
	Request *gapRequestView   `json:"request"`
	Ack     *ledgerGapAckView `json:"ack"`
}

type gapCandidate struct {
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	Department   string `json:"department"`
	// Role: reservation (booked the car in the gap) | prev | next.
	Role string `json:"role"`
	// At: the reservation start, the earlier trip's arrival or the later
	// trip's start.
	At string `json:"at"`
}

type gapRequestView struct {
	ID           string  `json:"id"`
	At           string  `json:"at"`
	EmployeeID   string  `json:"employeeId"`
	EmployeeName string  `json:"employeeName"`
	State        string  `json:"state"`
	Open         bool    `json:"open"`
	Reply        string  `json:"reply,omitempty"`
	RepliedAt    *string `json:"repliedAt,omitempty"`
}

func gapKeyOf(afterID, beforeID string) string { return afterID + "→" + beforeID }

// gapRequestMap: gap (after→before) → the newest gap_fill request.
func gapRequestMap(reqs []domain.RecordRequest) map[string]gapRequestView {
	out := map[string]gapRequestView{}
	for _, req := range reqs {
		for _, it := range req.Items {
			if it.Kind != domain.RequestGapFill {
				continue
			}
			k := gapKeyOf(it.AfterTripID, it.BeforeTripID)
			if cur, ok := out[k]; ok && !domain.MustTime(req.CreatedAt).After(domain.MustTime(cur.At)) {
				continue
			}
			out[k] = gapRequestView{ID: req.ID, At: req.CreatedAt, EmployeeID: req.EmployeeID, EmployeeName: req.EmployeeName,
				State: it.State, Open: req.ResolvedAt == nil && !it.Resolved, Reply: it.Reply, RepliedAt: it.RepliedAt}
		}
	}
	return out
}

// gapCandidatesOf lists who may have driven the gap between prev and
// before: reservations of the car in it (not the two trips' own, not one
// already used by a trip), then prev's and before's drivers. Each person
// once, first role wins.
func (w *world) gapCandidatesOf(vehicleID string, prev, before domain.Trip) []gapCandidate {
	out := []gapCandidate{}
	seen := map[string]bool{}
	push := func(c gapCandidate) {
		if c.EmployeeID == "" || seen[c.EmployeeID] {
			return
		}
		seen[c.EmployeeID] = true
		c.EmployeeName, c.Department = w.fillPerson(c.EmployeeID, c.EmployeeName, c.Department)
		out = append(out, c)
	}
	if prev.EndedAt != nil {
		from, ok1 := domain.ParseTime(*prev.EndedAt)
		to, ok2 := domain.ParseTime(before.StartedAt)
		if ok1 && ok2 && to.After(from) {
			isRes := func(p *string, id string) bool { return p != nil && *p == id }
			var rs []domain.Reservation
			for i := range w.reservations {
				r := w.reservationView(w.reservations[i])
				if r.VehicleID != vehicleID || r.Status == "cancelled" || r.Status == "cancelled_by_admin" {
					continue
				}
				if r.TripID != nil || isRes(before.ReservationID, r.ID) || isRes(prev.ReservationID, r.ID) {
					continue
				}
				a, okA := domain.ParseTime(r.StartAt)
				b, okB := domain.ParseTime(r.EndAt)
				if okA && okB && a.Before(to) && b.After(from) {
					rs = append(rs, r)
				}
			}
			sort.SliceStable(rs, func(i, j int) bool { return domain.MustTime(rs[i].StartAt).Before(domain.MustTime(rs[j].StartAt)) })
			for _, r := range rs {
				push(gapCandidate{EmployeeID: r.EmployeeID, EmployeeName: r.EmployeeName, Department: r.Department, Role: "reservation", At: r.StartAt})
			}
		}
		push(gapCandidate{EmployeeID: prev.EmployeeID, EmployeeName: prev.EmployeeName, Department: prev.Department, Role: "prev", At: *prev.EndedAt})
	}
	push(gapCandidate{EmployeeID: before.EmployeeID, EmployeeName: before.EmployeeName, Department: before.Department, Role: "next", At: before.StartedAt})
	return out
}

// gapRow builds the 기록 없는 구간 row between prev and t (t has ODO_GAP).
func (w *world) gapRow(vehicleID string, prev, t domain.Trip, sameVehTrips []domain.Trip, openReqByTrip map[string]string, gapReqs map[string]gapRequestView) ledgerGapRowItem {
	var ackView *ledgerGapAckView
	if ack, ok := w.gapAcks[gapAckKey(vehicleID, prev.ID, t.ID)]; ok {
		ackView = &ledgerGapAckView{Reason: ack.Reason, ByName: ack.ByName, At: ack.At}
	}
	cands := w.gapCandidatesOf(vehicleID, prev, t)
	def := ""
	for _, c := range cands {
		if c.Role == "reservation" {
			def = c.EmployeeID
			break
		}
	}
	if def == "" {
		for _, c := range cands {
			if c.Role == "prev" {
				def = c.EmployeeID
				break
			}
		}
	}
	row := ledgerGapRowItem{
		Type:              "gap",
		VehicleID:         vehicleID,
		AfterTripID:       prev.ID,
		BeforeTripID:      t.ID,
		FromOdo:           *prev.EndOdo,
		ToOdo:             *t.StartOdo,
		Km:                *t.StartOdo - *prev.EndOdo,
		From:              deref(prev.EndedAt),
		To:                t.StartedAt,
		Reservation:       w.gapReservationOf(vehicleID, prev, t, sameVehTrips),
		Candidates:        cands,
		DefaultEmployeeID: def,
		RequestedAt:       reqAtPtr(openReqByTrip, t.ID),
		Ack:               ackView,
	}
	if gr, ok := gapReqs[gapKeyOf(prev.ID, t.ID)]; ok {
		row.Request = &gr
		if gr.Open {
			row.RequestedAt = domain.Ptr(gr.At)
		}
	}
	return row
}

// gapBefore is the 기록 없는 구간 that ends at trip beforeID (false when the
// trip has none: no ODO_GAP, or the previous trip's arrival is within 5km).
func (w *world) gapBefore(beforeID string, now time.Time) (ledgerGapRowItem, bool) {
	return w.gapBeforeWith(beforeID, now, nil, nil)
}

func (w *world) gapBeforeWith(beforeID string, now time.Time, openReqByTrip map[string]string, gapReqs map[string]gapRequestView) (ledgerGapRowItem, bool) {
	allViewed := w.viewedAllTrips(now)
	var t *domain.Trip
	var same []domain.Trip
	for i := range allViewed {
		if allViewed[i].ID == beforeID {
			t = &allViewed[i]
		}
	}
	if t == nil || t.Cancelled() || t.IsRoute() || !hasCheck(t.Checks, "ODO_GAP") || t.StartOdo == nil {
		return ledgerGapRowItem{}, false
	}
	for _, o := range allViewed {
		if o.VehicleID == t.VehicleID && !o.Cancelled() && !o.IsRoute() {
			same = append(same, o)
		}
	}
	prev := rules.PreviousTrip(*t, allViewed)
	if prev == nil || prev.EndOdo == nil || *t.StartOdo-*prev.EndOdo <= rules.GapMinKm {
		return ledgerGapRowItem{}, false
	}
	return w.gapRow(t.VehicleID, *prev, *t, same, openReqByTrip, gapReqs), true
}

// GET /api/admin/trips/{id}/gap — the 기록 없는 구간 just before trip id
// (404 NO_GAP when there is none), with who may have driven it.
func (s *Server) getTripGap(w http.ResponseWriter, r *http.Request) error {
	id := strings.TrimSpace(r.PathValue("id"))
	now := s.now().In(domain.KST)
	var out ledgerGapRowItem
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		reqs, err := refreshRecordRequests(tx, wd, now)
		if err != nil {
			return err
		}
		g, ok := wd.gapBeforeWith(id, now, openRequestAtMap(reqs), gapRequestMap(reqs))
		if !ok {
			return errf(http.StatusNotFound, "NO_GAP", "이 운행 앞에 기록 없는 구간이 없습니다")
		}
		out = g
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

type vehicleLedgerDetail struct {
	VehicleID string          `json:"vehicleId"`
	Model     string          `json:"model"`
	PlateNo   string          `json:"plateNo"`
	Month     string          `json:"month"`
	State     string          `json:"state"` // empty | todo | done
	Remaining ledgerRemaining `json:"remaining"`
	Summary   ledgerSummary   `json:"summary"`
	Rows      []any           `json:"rows"`

	tripCount int
}

// gapReservationOf finds an unrecorded reservation overlapping (prev.EndedAt, before.StartedAt)
// on the same vehicle, following the same exclusion rules as rules.gapHolders.
func (w *world) gapReservationOf(vehicleID string, prev, before domain.Trip, sameVehTrips []domain.Trip) *ledgerGapReservation {
	if prev.EndedAt == nil {
		return nil
	}
	from, ok1 := domain.ParseTime(*prev.EndedAt)
	to, ok2 := domain.ParseTime(before.StartedAt)
	if !ok1 || !ok2 || !to.After(from) {
		return nil
	}
	isRes := func(p *string, id string) bool { return p != nil && *p == id }
	var best *domain.Reservation
	var bestStart time.Time
	for i := range w.reservations {
		r := w.reservationView(w.reservations[i])
		if r.VehicleID != vehicleID || r.Status == "cancelled" || r.Status == "cancelled_by_admin" {
			continue
		}
		if r.TripID != nil || isRes(before.ReservationID, r.ID) || isRes(prev.ReservationID, r.ID) {
			continue
		}
		rs, okS := domain.ParseTime(r.StartAt)
		re, okE := domain.ParseTime(r.EndAt)
		if !okS || !okE || !(rs.Before(to) && re.After(from)) {
			continue
		}
		if r.EmployeeID == before.EmployeeID && re.After(to) {
			continue
		}
		if hadCompletedTripInSlot(sameVehTrips, r.EmployeeID, rs, re) {
			continue
		}
		if best == nil || rs.Before(bestStart) {
			cp := r
			best, bestStart = &cp, rs
		}
	}
	if best == nil {
		return nil
	}
	return &ledgerGapReservation{
		ID:           best.ID,
		EmployeeID:   best.EmployeeID,
		EmployeeName: best.EmployeeName,
		Department:   best.Department,
	}
}

func hadCompletedTripInSlot(same []domain.Trip, empID string, rs, re time.Time) bool {
	for _, o := range same {
		if o.EmployeeID != empID || o.EndedAt == nil || o.Cancelled() {
			continue
		}
		os, ok1 := domain.ParseTime(o.StartedAt)
		oe, ok2 := domain.ParseTime(*o.EndedAt)
		if ok1 && ok2 && os.Before(re) && oe.After(rs) {
			return true
		}
	}
	return false
}

func (w *world) viewedAllTrips(now time.Time) []domain.Trip {
	out := make([]domain.Trip, len(w.trips))
	for i, raw := range w.trips {
		tv := w.tripView(raw, now)
		tv.EmployeeName, tv.Department = w.fillPerson(tv.EmployeeID, tv.EmployeeName, tv.Department)
		out[i] = tv
	}
	return out
}

func (w *world) buildVehicleLedger(veh domain.Vehicle, month string, mStart, mEnd time.Time, allViewed []domain.Trip, openReqByTrip map[string]string, gapReqs map[string]gapRequestView) vehicleLedgerDetail {
	var monthTrips []domain.Trip
	var sameVehTrips []domain.Trip

	for _, t := range allViewed {
		if t.VehicleID != veh.ID || t.Cancelled() {
			continue
		}
		if !t.IsRoute() {
			sameVehTrips = append(sameVehTrips, t)
		}
		st, ok := domain.ParseTime(t.StartedAt)
		if !ok {
			continue
		}
		if !st.Before(mStart) && !st.After(mEnd) {
			monthTrips = append(monthTrips, t)
		}
	}
	sort.SliceStable(monthTrips, func(i, j int) bool {
		si, sj := domain.MustTime(monthTrips[i].StartedAt), domain.MustTime(monthTrips[j].StartedAt)
		if !si.Equal(sj) {
			return si.Before(sj)
		}
		return domain.IDLess(monthTrips[i].ID, monthTrips[j].ID)
	})

	sum := summarizePeriodTrips(monthTrips, allViewed, w.reservations, w.now)
	var lastOdo *int
	var lastOdoEnd, lastOdoStart time.Time
	rows := []any{}
	totalGapCount := 0
	totalGapKm := 0
	unackedGaps := 0
	inUseCount := 0
	missingCount := 0

	for _, t := range monthTrips {
		if hasCheck(t.Checks, "ODO_GAP") {
			if prev := rules.PreviousTrip(t, allViewed); prev != nil && prev.EndOdo != nil && t.StartOdo != nil && *t.StartOdo-*prev.EndOdo > rules.GapMinKm {
				gapKm := *t.StartOdo - *prev.EndOdo
				totalGapCount++
				totalGapKm += gapKm
				row := w.gapRow(veh.ID, *prev, t, sameVehTrips, openReqByTrip, gapReqs)
				if row.Ack == nil {
					unackedGaps++
				}
				rows = append(rows, row)
			}
		}

		if t.Open() {
			inUseCount++
		} else {
			if strings.TrimSpace(t.Destination) == "" || (!t.IsRoute() && (t.StartOdo == nil || t.EndOdo == nil)) {
				missingCount++
			}
			if t.EndOdo != nil && t.EndedAt != nil {
				e := domain.MustTime(*t.EndedAt)
				s := domain.MustTime(t.StartedAt)
				if lastOdo == nil || e.After(lastOdoEnd) || (e.Equal(lastOdoEnd) && s.After(lastOdoStart)) {
					lastOdo = domain.Ptr(*t.EndOdo)
					lastOdoEnd, lastOdoStart = e, s
				}
			}
		}

		rows = append(rows, ledgerTripRowItem{
			Type: "trip",
			Trip: ledgerTripRow{
				ID:              t.ID,
				StartedAt:       t.StartedAt,
				EndedAt:         t.EndedAt,
				Status:          t.Status,
				EmployeeID:      t.EmployeeID,
				EmployeeName:    t.EmployeeName,
				Department:      t.Department,
				Origin:          t.Origin,
				Destination:     t.Destination,
				Usage:           t.Usage,
				StartOdo:        t.StartOdo,
				EndOdo:          t.EndOdo,
				DistanceKm:      t.DistanceKm,
				UsualDistanceKm: t.UsualDistanceKm,
				Verdict:         t.Level,
				ReasonWord:      t.ReasonWord,
				ReasonMore:      t.ReasonMore,
				ReviewStatus:    t.ReviewStatus,
			},
		})
	}

	var state string
	switch {
	case len(monthTrips) == 0:
		state = ledgerStateEmpty
	case sum.Review.Waiting == 0 && inUseCount == 0 && missingCount == 0 && unackedGaps == 0:
		state = ledgerStateDone
	default:
		state = ledgerStateTodo
	}

	return vehicleLedgerDetail{
		VehicleID: veh.ID,
		Model:     veh.Model,
		PlateNo:   veh.PlateNo,
		Month:     month,
		State:     state,
		Remaining: ledgerRemaining{
			Waiting:  sum.Review.Waiting,
			Mismatch: sum.Review.Mismatch,
			Gaps:     unackedGaps,
			Missing:  missingCount,
			InUse:    inUseCount,
		},
		Summary: ledgerSummary{
			DoneTrips: sum.Trips.Done,
			Km:        sum.TotalKm,
			Confirmed: sum.Trips.Confirmed,
			GapCount:  totalGapCount,
			GapKm:     totalGapKm,
			LastOdo:   lastOdo,
		},
		Rows:      rows,
		tripCount: sum.Trips.Total,
	}
}

// onlyGapFlagged: ODO_GAP is the trip's only check that waits on a person.
func onlyGapFlagged(t domain.Trip) bool {
	gap := false
	for _, c := range t.Checks {
		if c.Level != rules.LevelCheck && c.Level != rules.LevelMismatch {
			continue
		}
		if c.Code != "ODO_GAP" {
			return false
		}
		gap = true
	}
	return gap
}

func (w *world) requireCorporateVehicle(vehicleID string) (domain.Vehicle, error) {
	veh, ok := w.vehicles[vehicleID]
	if !ok || veh.DeletedAt != nil {
		return domain.Vehicle{}, notFound("차량", vehicleID)
	}
	if veh.Kind != "corporate" {
		return domain.Vehicle{}, badField("vehicleId", "차량별 보기는 법인차량만 조회할 수 있습니다")
	}
	return veh, nil
}

func (w *world) adminNameOf(empID string) string {
	empID = strings.TrimSpace(empID)
	if emp, ok := w.employees[empID]; ok && emp.Name != "" {
		return emp.Name
	}
	return empID
}

// GET /api/admin/ledger?month=YYYY-MM
func (s *Server) listLedger(w http.ResponseWriter, r *http.Request) error {
	now := s.now().In(domain.KST)
	month, mStart, mEnd, perr := parseMonthParam(r.URL.Query().Get("month"), now)
	if perr != nil {
		return perr
	}
	out := ledgerListResponse{Month: month, Vehicles: []ledgerListVehicle{}}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		allViewed := wd.viewedAllTrips(now)
		for _, veh := range wd.corporateVehiclesSorted() {
			d := wd.buildVehicleLedger(veh, month, mStart, mEnd, allViewed, nil, nil)
			out.Vehicles = append(out.Vehicles, ledgerListVehicle{
				VehicleID: veh.ID,
				Model:     veh.Model,
				PlateNo:   veh.PlateNo,
				TripCount: d.tripCount,
				Confirmed: d.Summary.Confirmed,
				Waiting:   d.Remaining.Waiting,
				Gaps:      d.Remaining.Gaps,
				State:     d.State,
			})
		}
		sort.SliceStable(out.Vehicles, func(i, j int) bool {
			ri, rj := ledgerStateOrder[out.Vehicles[i].State], ledgerStateOrder[out.Vehicles[j].State]
			if ri != rj {
				return ri < rj
			}
			return domain.IDLess(out.Vehicles[i].VehicleID, out.Vehicles[j].VehicleID)
		})
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// GET /api/admin/ledger/{vehicleId}?month=YYYY-MM
func (s *Server) getVehicleLedger(w http.ResponseWriter, r *http.Request) error {
	vehicleID := strings.TrimSpace(r.PathValue("vehicleId"))
	now := s.now().In(domain.KST)
	month, mStart, mEnd, perr := parseMonthParam(r.URL.Query().Get("month"), now)
	if perr != nil {
		return perr
	}
	var out vehicleLedgerDetail
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		veh, err := wd.requireCorporateVehicle(vehicleID)
		if err != nil {
			return err
		}
		reqs, err := refreshRecordRequests(tx, wd, now)
		if err != nil {
			return err
		}
		allViewed := wd.viewedAllTrips(now)
		out = wd.buildVehicleLedger(veh, month, mStart, mEnd, allViewed, openRequestAtMap(reqs), gapRequestMap(reqs))
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// POST /api/admin/ledger/{vehicleId}/gaps/ack
func (s *Server) ackVehicleGap(w http.ResponseWriter, r *http.Request) error {
	vehicleID := strings.TrimSpace(r.PathValue("vehicleId"))
	var in struct {
		Month        string `json:"month"`
		AfterTripID  string `json:"afterTripId"`
		BeforeTripID string `json:"beforeTripId"`
		Reason       string `json:"reason"`
		EmployeeID   string `json:"employeeId"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	if strings.TrimSpace(in.Month) == "" {
		return badField("month", "month가 필요합니다")
	}
	reason := strings.TrimSpace(in.Reason)
	afterID := strings.TrimSpace(in.AfterTripID)
	beforeID := strings.TrimSpace(in.BeforeTripID)
	if afterID == "" {
		return badField("afterTripId", "afterTripId가 필요합니다")
	}
	if beforeID == "" {
		return badField("beforeTripId", "beforeTripId가 필요합니다")
	}
	now := s.now().In(domain.KST)
	month, mStart, mEnd, perr := parseMonthParam(in.Month, now)
	if perr != nil {
		return perr
	}
	var out vehicleLedgerDetail
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		veh, err := wd.requireCorporateVehicle(vehicleID)
		if err != nil {
			return err
		}
		reqs, err := refreshRecordRequests(tx, wd, now)
		if err != nil {
			return err
		}
		openReqs := openRequestAtMap(reqs)
		gapReqs := gapRequestMap(reqs)
		allViewed := wd.viewedAllTrips(now)
		cur := wd.buildVehicleLedger(veh, month, mStart, mEnd, allViewed, openReqs, gapReqs)

		found := false
		for _, row := range cur.Rows {
			if g, ok := row.(ledgerGapRowItem); ok && g.AfterTripID == afterID && g.BeforeTripID == beforeID {
				found = true
				break
			}
		}
		if !found {
			return notFound("기록 없는 구간", afterID+"→"+beforeID)
		}

		empID := strings.TrimSpace(in.EmployeeID)
		ack := domain.GapAck{
			ID:           gapAckKey(veh.ID, afterID, beforeID),
			VehicleID:    veh.ID,
			Month:        month,
			AfterTripID:  afterID,
			BeforeTripID: beforeID,
			Reason:       reason,
			EmployeeID:   empID,
			ByName:       wd.adminNameOf(empID),
			At:           domain.FormatTime(now),
		}
		if err := tx.PutGapAck(&ack); err != nil {
			return err
		}
		wd.gapAcks[ack.ID] = ack
		// 이상 없음 settles the later trip when the gap was all it waited on.
		if t, err := tx.Trip(beforeID); err != nil {
			return err
		} else if t != nil && t.EndedAt != nil && !t.Cancelled() && t.ReviewStatus != "confirmed" && onlyGapFlagged(*t) {
			confirm(t, empID, now)
			if err := tx.PutTrip(t); err != nil {
				return err
			}
			wd.replaceTrip(*t)
			allViewed = wd.viewedAllTrips(now)
		}
		if reqs, err = refreshRecordRequests(tx, wd, now); err != nil {
			return err
		}
		out = wd.buildVehicleLedger(veh, month, mStart, mEnd, allViewed, openRequestAtMap(reqs), gapRequestMap(reqs))
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
