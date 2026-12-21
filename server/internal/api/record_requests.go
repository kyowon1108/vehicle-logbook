package api

// 기록 요청 (docs/plan/12-redesign-spec.md §3 S3):
//
//	POST /api/admin/record-requests  — group chosen trips by employee and store
//	GET  /api/record-requests        — open requests for one driver (?employeeId=)
//	GET  /api/admin/record-requests  — list requests (?month=YYYY-MM optional)
//
// Open requests close automatically (resolvedAt set) once every item's trip
// satisfies the condition for its kind.

import (
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

func carDisplay(v domain.Trip) string {
	if m := strings.TrimSpace(v.Model); m != "" {
		return m
	}
	if p := strings.TrimSpace(v.PlateNo); p != "" {
		return p
	}
	return "차량"
}

// requestKindTodoText is what the driver is asked to do for an item kind.
// The label shows on the driver's home, so it says the task, never a
// judgment word (숫자 확인 필요 · 도착 기록 없음 …).
func requestKindTodoText(kind string, odoMissing bool) string {
	switch kind {
	case domain.RequestArrivalMissing:
		return "반납해 주세요"
	case domain.RequestDestinationEmpty:
		return "도착지를 적어 주세요"
	case domain.RequestSupplement:
		return "도착지와 시각을 채워 주세요"
	case domain.RequestOrganizeOverdue:
		return "운행 기록을 정리해 주세요"
	case domain.RequestReservationCheck:
		return "예약 출발을 확인해 주세요"
	case domain.RequestGapFill:
		return "운행을 기록해 주세요"
	}
	if odoMissing {
		return "계기판 숫자를 채워 주세요"
	}
	return "계기판 숫자를 확인해 주세요"
}

// requestItemLabel is "MM.DD 차 할 일" from the trip as it is now (the car's
// model can change after the request, e.g. the worksite seed put on ERP cars).
func requestItemLabel(v domain.Trip, kind string) string {
	dayLabel := ""
	if st, ok := domain.ParseTime(v.StartedAt); ok {
		dayLabel = st.In(domain.KST).Format("01.02")
	}
	odoMissing := kind == domain.RequestMismatch && !v.IsRoute() && (v.StartOdo == nil || v.EndOdo == nil)
	return strings.TrimSpace(fmt.Sprintf("%s %s %s", dayLabel, carDisplay(v), requestKindTodoText(kind, odoMissing)))
}

// gapItemLabel is "12.17~12.20 쏘나타 운행을 기록해 주세요" (one day: "12.17 …").
func gapItemLabel(from, to, car string) string {
	day := func(s string) string {
		if t, ok := domain.ParseTime(s); ok {
			return t.In(domain.KST).Format("01.02")
		}
		return ""
	}
	a, b := day(from), day(to)
	span := a
	if b != "" && b != a {
		span = strings.TrimPrefix(a+"~"+b, "~")
	}
	if strings.TrimSpace(car) == "" {
		car = "차량"
	}
	return strings.TrimSpace(fmt.Sprintf("%s %s %s", span, car, requestKindTodoText(domain.RequestGapFill, false)))
}

// requestItemState: the driver changed the record (fixed), answered in words
// only (replied), or has not answered yet (requested). An item resolved by
// its own condition (the record was fixed some other way) reads fixed.
func requestItemState(it domain.RecordRequestItem, condResolved bool) string {
	switch {
	case len(it.Fixed) > 0:
		return domain.RequestStateFixed
	case strings.TrimSpace(it.Reply) != "":
		return domain.RequestStateReplied
	case condResolved:
		return domain.RequestStateFixed
	}
	return domain.RequestStateRequested
}

// requestTargetKind classifies a viewed trip for S4 overview.requestTargets.
// Running trips that are still within their planned return time are not targets.
func (w *world) requestTargetKind(v domain.Trip, now time.Time) (string, bool) {
	if v.Cancelled() {
		return "", false
	}
	switch {
	case v.Open():
		if hasCheck(v.Checks, "OPEN_TOO_LONG") || rules.IsTripOverdue(v, w.reservations, now) {
			return domain.RequestArrivalMissing, true
		}
		return "", false
	case v.NeedsSupplement:
		return domain.RequestSupplement, true
	case hasCheck(v.Checks, "ORGANIZE_OVERDUE"):
		return domain.RequestOrganizeOverdue, true
	case strings.TrimSpace(v.Destination) == "":
		return domain.RequestDestinationEmpty, true
	case v.ReviewStatus != "confirmed" && (v.Level == "mismatch" || hasCheck(v.Checks, "ODO_MISSING")):
		return domain.RequestMismatch, true
	}
	return "", false
}

func hasRelevantMismatchEdit(edits []domain.TripEdit, since int) bool {
	if since < 0 {
		since = 0
	}
	for i := since; i < len(edits); i++ {
		for _, f := range edits[i].Fields {
			switch f {
			case "startOdo", "endOdo", "startedAt", "endedAt", "destination", "objection", "startPhoto", "endPhoto":
				return true
			}
		}
	}
	return false
}

func buildRequestItem(v domain.Trip) domain.RecordRequestItem {
	kind := domain.RequestMismatch
	wasCheck := false
	switch {
	case v.Open():
		kind = domain.RequestArrivalMissing
	case v.NeedsSupplement:
		kind = domain.RequestSupplement
	case hasCheck(v.Checks, "ORGANIZE_OVERDUE"):
		kind = domain.RequestOrganizeOverdue
	case strings.TrimSpace(v.Destination) == "":
		kind = domain.RequestDestinationEmpty
	default:
		kind = domain.RequestMismatch
		wasCheck = v.Level != "mismatch" && !hasCheck(v.Checks, "ODO_MISSING")
	}
	return domain.RecordRequestItem{
		TripID:    v.ID,
		Kind:      kind,
		Label:     requestItemLabel(v, kind),
		WasCheck:  wasCheck,
		EditCount: len(v.Edits),
	}
}

func isRequestItemResolved(it domain.RecordRequestItem, tripsByID map[string]domain.Trip, wd *world, now time.Time) bool {
	// The driver answered (a reply or a changed record): the person in charge
	// decides from here, so the item leaves the driver's home.
	if strings.TrimSpace(it.Reply) != "" || len(it.Fixed) > 0 {
		return true
	}
	return requestConditionMet(it, tripsByID, wd, now)
}

// requestConditionMet: the record now satisfies what the item asked for.
func requestConditionMet(it domain.RecordRequestItem, tripsByID map[string]domain.Trip, wd *world, now time.Time) bool {
	if it.Kind == domain.RequestGapFill {
		// Closed once the gap is gone: a trip was recorded in it (the later
		// trip has another previous trip), the person in charge marked it
		// 이상 없음, or one of its trips was cancelled.
		if _, ok := wd.gapAcks[gapAckKey(it.VehicleID, it.AfterTripID, it.BeforeTripID)]; ok {
			return true
		}
		before, ok := tripsByID[it.BeforeTripID]
		if !ok || before.Cancelled() {
			return true
		}
		if after, ok := tripsByID[it.AfterTripID]; !ok || after.Cancelled() {
			return true
		}
		prev := rules.PreviousTrip(before, wd.trips)
		return prev == nil || prev.ID != it.AfterTripID
	}
	if it.Kind == domain.RequestReservationCheck {
		// Closed once the booker started (in_use/returned) or the
		// reservation was cancelled or removed.
		for _, rv := range wd.reservations {
			if rv.ID == it.ReservationID {
				return rv.Status != "active"
			}
		}
		return true
	}
	raw, ok := tripsByID[it.TripID]
	if !ok || raw.Cancelled() {
		return true
	}
	v := wd.tripView(raw, now)
	switch it.Kind {
	case domain.RequestArrivalMissing:
		return !v.Open()
	case domain.RequestSupplement:
		return !v.NeedsSupplement
	case domain.RequestOrganizeOverdue, domain.RequestDestinationEmpty:
		return !v.Open() && strings.TrimSpace(v.Destination) != ""
	case domain.RequestMismatch:
		if it.WasCheck {
			return v.ReviewStatus == "confirmed" || v.Level == "ok" || hasRelevantMismatchEdit(v.Edits, it.EditCount)
		}
		hasOdo := v.IsRoute() || (v.StartOdo != nil && v.EndOdo != nil)
		return v.ReviewStatus == "confirmed" || (hasOdo && v.Level != "mismatch" && !hasCheck(v.Checks, "ODO_MISSING"))
	}
	return false
}

// refreshRecordRequests updates item resolution and auto-closes requests whose
// items are all resolved.
func refreshRecordRequests(tx *store.Tx, wd *world, now time.Time) ([]domain.RecordRequest, error) {
	reqs, err := tx.RecordRequests()
	if err != nil {
		return nil, err
	}
	tripsByID := make(map[string]domain.Trip, len(wd.trips))
	for _, t := range wd.trips {
		tripsByID[t.ID] = t
	}
	nowStr := domain.FormatTime(now)
	for i := range reqs {
		req := &reqs[i]
		if req.TripIDs == nil {
			req.TripIDs = []string{}
		}
		if req.Items == nil {
			req.Items = []domain.RecordRequestItem{}
		}
		if emp, ok := wd.employees[req.EmployeeID]; ok {
			if req.EmployeeName == "" {
				req.EmployeeName = emp.Name
			}
			if req.Department == "" {
				req.Department = emp.Department
			}
		}
		// Labels are answered from the trip as it is now, in the task wording
		// (older requests were saved with a status word or another car name).
		for k := range req.Items {
			it := &req.Items[k]
			if it.Kind == domain.RequestGapFill {
				if veh, ok := wd.vehicles[it.VehicleID]; ok {
					it.Label = gapItemLabel(it.From, it.To, veh.Model)
				}
				continue
			}
			if it.Kind == domain.RequestReservationCheck || it.TripID == "" {
				continue
			}
			if raw, ok := tripsByID[it.TripID]; ok {
				if veh, ok := wd.vehicles[raw.VehicleID]; ok && strings.TrimSpace(veh.Model) != "" {
					raw.Model, raw.PlateNo = veh.Model, veh.PlateNo
				}
				it.Label = requestItemLabel(raw, it.Kind)
			}
		}
		for k := range req.Items {
			it := &req.Items[k]
			it.State = requestItemState(*it, requestConditionMet(*it, tripsByID, wd, now))
		}
		if req.ResolvedAt != nil {
			for k := range req.Items {
				req.Items[k].Resolved = true
			}
			continue
		}
		changed := false
		allResolved := len(req.Items) > 0
		for k := range req.Items {
			res := isRequestItemResolved(req.Items[k], tripsByID, wd, now)
			if req.Items[k].Resolved != res {
				req.Items[k].Resolved = res
				changed = true
			}
			if !res {
				allResolved = false
			}
		}
		if allResolved {
			req.ResolvedAt = &nowStr
			changed = true
		}
		if changed {
			if err := tx.PutRecordRequest(req); err != nil {
				return nil, err
			}
		}
	}
	sort.SliceStable(reqs, func(i, j int) bool {
		ci, cj := domain.MustTime(reqs[i].CreatedAt), domain.MustTime(reqs[j].CreatedAt)
		if !ci.Equal(cj) {
			return ci.After(cj)
		}
		return domain.IDLess(reqs[j].ID, reqs[i].ID)
	})
	return reqs, nil
}

// POST /api/admin/record-requests
func (s *Server) createRecordRequests(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		TripIDs []string `json:"tripIds"`
		Note    string   `json:"note"`
		// Gap asks EmployeeID (any employee: who booked the car then, the
		// driver before or after) to record the trip in an unrecorded gap.
		Gap        *gapRef `json:"gap"`
		EmployeeID string  `json:"employeeId"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	if in.Gap != nil {
		return s.createGapRequest(w, *in.Gap, strings.TrimSpace(in.EmployeeID), strings.TrimSpace(in.Note))
	}
	var ids []string
	seen := map[string]bool{}
	for _, id := range in.TripIDs {
		id = strings.TrimSpace(id)
		if id != "" && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return badField("tripIds", "요청할 운행(tripIds)을 골라 주세요")
	}
	note := strings.TrimSpace(in.Note)
	now := s.now()
	created := []domain.RecordRequest{}

	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		tripsByID := make(map[string]domain.Trip, len(wd.trips))
		for _, t := range wd.trips {
			tripsByID[t.ID] = t
		}

		type empGroup struct {
			empID, name, dept string
			tripIDs           []string
			items             []domain.RecordRequestItem
		}
		var order []string
		byEmp := map[string]*empGroup{}

		for _, id := range ids {
			raw, ok := tripsByID[id]
			if !ok {
				return notFound("운행", id)
			}
			if raw.Cancelled() {
				return badField("tripIds", "취소된 운행은 기록을 요청할 수 없습니다")
			}
			v := wd.tripView(raw, now)
			name, dept := v.EmployeeName, v.Department
			if emp, ok := wd.employees[v.EmployeeID]; ok {
				if name == "" {
					name = emp.Name
				}
				if dept == "" {
					dept = emp.Department
				}
			}
			g := byEmp[v.EmployeeID]
			if g == nil {
				g = &empGroup{empID: v.EmployeeID, name: name, dept: dept}
				byEmp[v.EmployeeID] = g
				order = append(order, v.EmployeeID)
			}
			g.tripIDs = append(g.tripIDs, v.ID)
			g.items = append(g.items, buildRequestItem(v))
		}

		existing, err := tx.RecordRequests()
		if err != nil {
			return err
		}
		nowStr := domain.FormatTime(now)
		// Supersede an older open request of the same employee when every one of
		// its unresolved trips is included in the new request, so the driver's
		// home card does not double-count re-requested trips.
		for i := range existing {
			old := &existing[i]
			if old.ResolvedAt != nil {
				continue
			}
			g := byEmp[old.EmployeeID]
			if g == nil {
				continue
			}
			newSet := toSet(g.tripIDs)
			covered := true
			for _, it := range old.Items {
				if !isRequestItemResolved(it, tripsByID, wd, now) && !newSet[it.TripID] {
					covered = false
					break
				}
			}
			if covered {
				old.ResolvedAt = &nowStr
				if err := tx.PutRecordRequest(old); err != nil {
					return err
				}
			}
		}

		for _, empID := range order {
			g := byEmp[empID]
			rid, err := tx.NextID("record_requests", "RR")
			if err != nil {
				return err
			}
			req := domain.RecordRequest{
				ID:           rid,
				EmployeeID:   g.empID,
				EmployeeName: g.name,
				Department:   g.dept,
				TripIDs:      g.tripIDs,
				Items:        g.items,
				Note:         note,
				CreatedAt:    nowStr,
				ResolvedAt:   nil,
			}
			if err := tx.PutRecordRequest(&req); err != nil {
				return err
			}
			created = append(created, req)
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"requests": created})
	return nil
}

type gapRef struct {
	VehicleID    string `json:"vehicleId"`
	AfterTripID  string `json:"afterTripId"`
	BeforeTripID string `json:"beforeTripId"`
}

// createGapRequest: POST /api/admin/record-requests with gap — one request
// to the chosen employee. An older open request for the same gap is closed
// (the newest one asks the right person).
func (s *Server) createGapRequest(w http.ResponseWriter, ref gapRef, empID, note string) error {
	if strings.TrimSpace(ref.BeforeTripID) == "" {
		return badField("gap.beforeTripId", "기록 없는 구간 뒤 운행(beforeTripId)이 필요합니다")
	}
	if empID == "" {
		return badField("employeeId", "요청 받을 사람(employeeId)을 골라 주세요")
	}
	now := s.now()
	var out domain.RecordRequest
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		g, ok := wd.gapBefore(strings.TrimSpace(ref.BeforeTripID), now)
		if !ok || (ref.AfterTripID != "" && g.AfterTripID != strings.TrimSpace(ref.AfterTripID)) ||
			(ref.VehicleID != "" && g.VehicleID != strings.TrimSpace(ref.VehicleID)) {
			return notFound("기록 없는 구간", ref.AfterTripID+"→"+ref.BeforeTripID)
		}
		emp, ok := wd.employees[empID]
		if !ok {
			return badField("employeeId", "사원 %s 없음", empID)
		}
		nowStr := domain.FormatTime(now)
		existing, err := tx.RecordRequests()
		if err != nil {
			return err
		}
		for i := range existing {
			old := &existing[i]
			if old.ResolvedAt != nil {
				continue
			}
			for _, it := range old.Items {
				if it.Kind == domain.RequestGapFill && it.AfterTripID == g.AfterTripID && it.BeforeTripID == g.BeforeTripID {
					old.ResolvedAt = &nowStr
					if err := tx.PutRecordRequest(old); err != nil {
						return err
					}
					break
				}
			}
		}
		rid, err := tx.NextID("record_requests", "RR")
		if err != nil {
			return err
		}
		car := ""
		if veh, ok := wd.vehicles[g.VehicleID]; ok {
			car = veh.Model
		}
		out = domain.RecordRequest{
			ID:           rid,
			EmployeeID:   emp.ID,
			EmployeeName: emp.Name,
			Department:   emp.Department,
			TripIDs:      []string{},
			Items: []domain.RecordRequestItem{{
				Kind:         domain.RequestGapFill,
				Label:        gapItemLabel(g.From, g.To, car),
				VehicleID:    g.VehicleID,
				AfterTripID:  g.AfterTripID,
				BeforeTripID: g.BeforeTripID,
				From:         g.From,
				To:           g.To,
				FromOdo:      domain.Ptr(g.FromOdo),
				ToOdo:        domain.Ptr(g.ToOdo),
				State:        domain.RequestStateRequested,
			}},
			Note:      note,
			CreatedAt: nowStr,
		}
		return tx.PutRecordRequest(&out)
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"requests": []domain.RecordRequest{out}})
	return nil
}

// answerRecordRequests stores the driver's answer on the open request items
// of a trip (POST /api/trips/organize): the reply and the fields changed.
// It reports whether the trip had an open item.
func answerRecordRequests(tx *store.Tx, emp, tripID, reply string, fields []string, now time.Time) (bool, error) {
	reqs, err := tx.RecordRequests()
	if err != nil {
		return false, err
	}
	found := false
	nowStr := domain.FormatTime(now)
	for i := range reqs {
		req := &reqs[i]
		if req.ResolvedAt != nil || req.EmployeeID != emp {
			continue
		}
		changed := false
		for k := range req.Items {
			it := &req.Items[k]
			if it.TripID != tripID || it.Resolved {
				continue
			}
			found = true
			if reply == "" && len(fields) == 0 {
				continue
			}
			if reply != "" {
				it.Reply = reply
			}
			it.Fixed = mergeFields(it.Fixed, fields)
			it.RepliedAt = &nowStr
			changed = true
		}
		if changed {
			if err := tx.PutRecordRequest(req); err != nil {
				return found, err
			}
		}
	}
	return found, nil
}

func mergeFields(a, b []string) []string {
	seen := map[string]bool{}
	for _, f := range a {
		seen[f] = true
	}
	out := append([]string(nil), a...)
	for _, f := range b {
		if !seen[f] {
			seen[f] = true
			out = append(out, f)
		}
	}
	return out
}

// POST /api/admin/reservations/{id}/check-request — asks the booker of a
// reservation that has not started to confirm it. The request shows on the
// driver's home with the other record requests (GET /api/record-requests)
// and closes by itself once the reservation is no longer active.
func (s *Server) createReservationCheckRequest(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in struct {
		Note string `json:"note"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	now := s.now()
	var out domain.RecordRequest
	err := s.st.Do(func(tx *store.Tx) error {
		rv, err := tx.Reservation(id)
		if err != nil {
			return err
		}
		if rv == nil {
			return notFound("예약", id)
		}
		if rv.Status != "active" {
			return errf(http.StatusConflict, "RESERVATION_NOT_ACTIVE", "출발 전 예약만 확인을 요청할 수 있습니다")
		}
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		name, dept := rv.EmployeeName, rv.Department
		if emp, ok := wd.employees[rv.EmployeeID]; ok {
			if name == "" {
				name = emp.Name
			}
			if dept == "" {
				dept = emp.Department
			}
		}
		car := strings.TrimSpace(rv.Model)
		if veh, ok := wd.vehicles[rv.VehicleID]; ok && strings.TrimSpace(veh.Model) != "" {
			car = strings.TrimSpace(veh.Model)
		}
		if car == "" {
			car = "차량"
		}
		dayLabel := ""
		if st, ok := domain.ParseTime(rv.StartAt); ok {
			dayLabel = st.In(domain.KST).Format("01.02 15:04")
		}
		nowStr := domain.FormatTime(now)
		// One open check request per reservation: a new one replaces the old.
		existing, err := tx.RecordRequests()
		if err != nil {
			return err
		}
		for i := range existing {
			old := &existing[i]
			if old.ResolvedAt != nil {
				continue
			}
			for _, it := range old.Items {
				if it.ReservationID == rv.ID {
					old.ResolvedAt = &nowStr
					if err := tx.PutRecordRequest(old); err != nil {
						return err
					}
					break
				}
			}
		}
		rid, err := tx.NextID("record_requests", "RR")
		if err != nil {
			return err
		}
		out = domain.RecordRequest{
			ID:           rid,
			EmployeeID:   rv.EmployeeID,
			EmployeeName: name,
			Department:   dept,
			TripIDs:      []string{},
			Items: []domain.RecordRequestItem{{
				ReservationID: rv.ID,
				Kind:          domain.RequestReservationCheck,
				Label:         strings.TrimSpace(fmt.Sprintf("%s %s %s", dayLabel, car, requestKindTodoText(domain.RequestReservationCheck, false))),
			}},
			Note:      strings.TrimSpace(in.Note),
			CreatedAt: nowStr,
		}
		return tx.PutRecordRequest(&out)
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"request": out})
	return nil
}

// GET /api/record-requests?employeeId=
func (s *Server) listDriverRecordRequests(w http.ResponseWriter, r *http.Request) error {
	empID := strings.TrimSpace(r.URL.Query().Get("employeeId"))
	if empID == "" {
		return badField("employeeId", "employeeId 필요")
	}
	now := s.now()
	open := []domain.RecordRequest{}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		all, err := refreshRecordRequests(tx, wd, now)
		if err != nil {
			return err
		}
		for _, req := range all {
			if req.EmployeeID == empID && req.ResolvedAt == nil {
				open = append(open, req)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"requests": open})
	return nil
}

// GET /api/admin/record-requests?month=YYYY-MM
func (s *Server) listAdminRecordRequests(w http.ResponseWriter, r *http.Request) error {
	monthRaw := strings.TrimSpace(r.URL.Query().Get("month"))
	var mStart, mEnd time.Time
	hasMonth := false
	if monthRaw != "" {
		var perr *apiError
		_, mStart, mEnd, perr = parseMonthParam(monthRaw, s.now())
		if perr != nil {
			return perr
		}
		hasMonth = true
	}
	now := s.now()
	out := []domain.RecordRequest{}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		all, err := refreshRecordRequests(tx, wd, now)
		if err != nil {
			return err
		}
		if !hasMonth {
			out = all
			return nil
		}
		tripsByID := make(map[string]domain.Trip, len(wd.trips))
		for _, t := range wd.trips {
			tripsByID[t.ID] = t
		}
		for _, req := range all {
			if requestInMonth(req, tripsByID, mStart, mEnd) {
				out = append(out, req)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"requests": out})
	return nil
}

func requestInMonth(req domain.RecordRequest, tripsByID map[string]domain.Trip, mStart, mEnd time.Time) bool {
	if ct, ok := domain.ParseTime(req.CreatedAt); ok && !ct.Before(mStart) && !ct.After(mEnd) {
		return true
	}
	for _, it := range req.Items {
		if it.Kind == domain.RequestGapFill {
			if t, ok := domain.ParseTime(it.To); ok && !t.Before(mStart) && !t.After(mEnd) {
				return true
			}
		}
	}
	for _, tid := range req.TripIDs {
		if t, ok := tripsByID[tid]; ok {
			if st, okS := domain.ParseTime(t.StartedAt); okS && !st.Before(mStart) && !st.After(mEnd) {
				return true
			}
		}
	}
	return false
}
