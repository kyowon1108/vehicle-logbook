package api

// 정리하기, 보완, 담당자 닫기, 운행 중 바꾸기 (docs/plan/09-api.md §4.5, §5):
//
//	GET   /api/trips/organize?employeeId=   — my trips to organize and to supplement
//	POST  /api/trips/organize               — save several cards, each on its own
//	POST  /api/trips/{id}/supplement        — the previous user fills a closed trip (FR-112)
//	POST  /api/admin/trips/{id}/close       — an admin closes an open trip (FR-113)
//	PATCH /api/trips/{id}                   — stops, fuels, return day while driving

import (
	"errors"
	"log"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

type organizeItem struct {
	domain.Trip
	SuggestedDestination string `json:"suggestedDestination"`
}

type organizeList struct {
	Pending       []organizeItem `json:"pending"`
	Supplement    []domain.Trip  `json:"supplement"`
	Count         int            `json:"count"`
	OldestEndedAt *string        `json:"oldestEndedAt"`
}

// suggestDestination returns the linked reservation's destination only;
// trips without a reservation destination keep an empty suggestion (AX-04, usertest #15).
func (w *world) suggestDestination(t domain.Trip) string {
	return w.reservationDestination(t.ReservationID)
}

func (s *Server) listOrganize(w http.ResponseWriter, r *http.Request) error {
	emp := strings.TrimSpace(r.URL.Query().Get("employeeId"))
	if emp == "" {
		return badField("employeeId", "employeeId 필요")
	}
	now := s.now()
	out := organizeList{Pending: []organizeItem{}, Supplement: []domain.Trip{}}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		for _, t := range wd.trips {
			if t.EmployeeID != emp || t.Cancelled() {
				continue
			}
			v := wd.tripView(t, now)
			switch {
			case v.NeedsSupplement:
				out.Supplement = append(out.Supplement, v)
			case v.OrganizeStatus == domain.OrganizePending,
				v.OrganizeStatus == domain.OrganizeInUse && v.StartOdo == nil:
				out.Pending = append(out.Pending, organizeItem{v, wd.suggestDestination(v)})
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	endKey := func(t domain.Trip) (bool, time.Time) {
		if t.EndedAt == nil {
			return true, domain.MustTime(t.StartedAt)
		}
		return false, domain.MustTime(*t.EndedAt)
	}
	sort.SliceStable(out.Pending, func(i, j int) bool {
		oi, ai := endKey(out.Pending[i].Trip)
		oj, aj := endKey(out.Pending[j].Trip)
		if oi != oj {
			return !oi
		}
		return ai.Before(aj)
	})
	sortTripsDesc(out.Supplement)
	out.Count = len(out.Pending)
	for _, p := range out.Pending {
		if p.EndedAt != nil {
			out.OldestEndedAt = domain.Ptr(*p.EndedAt)
			break
		}
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

type organizeInput struct {
	TripID      string         `json:"tripId"`
	StartOdo    optInt         `json:"startOdo"`
	EndOdo      *int           `json:"endOdo"`
	StartedAt   *string        `json:"startedAt"`
	EndedAt     *string        `json:"endedAt"`
	Destination *string        `json:"destination"`
	Stops       *[]string      `json:"stops"`
	Fuels       *[]domain.Fuel `json:"fuels"`
	Purpose     *string        `json:"purpose"`
	// StartPhotoID / EndPhotoID attach a re-taken 계기판 photo (a photoId
	// from /api/odometer/extract). A finished reading fills the value when
	// the item sends none; a pending one is linked and read later.
	StartPhotoID *string `json:"startPhotoId"`
	EndPhotoID   *string `json:"endPhotoId"`
	// Reply answers the person in charge's request on this trip in one line
	// (담당자에게 답). Kept on the request item with the fields changed.
	Reply *string `json:"reply"`
	tripWhereInput
}

// attachOrganizePhotos puts re-taken photos on t (담당자 요청 채우기). It
// returns the edit fields ("startPhoto", "endPhoto", "startOdo", "endOdo").
func attachOrganizePhotos(tx *store.Tx, t *domain.Trip, it organizeInput) ([]string, error) {
	var fields []string
	for _, side := range []string{"start", "end"} {
		id := it.StartPhotoID
		if side == "end" {
			id = it.EndPhotoID
		}
		if !nonEmpty(id) {
			continue
		}
		field := side + "PhotoId"
		if t.IsRoute() {
			return nil, routeNoOdo(field)
		}
		if side == "end" && t.EndedAt == nil {
			return nil, errf(http.StatusConflict, "TRIP_NOT_ENDED", "도착을 기록한 뒤에 도착 사진을 올릴 수 있습니다")
		}
		ph, err := tx.Photo(strings.TrimSpace(*id))
		if err != nil {
			return nil, err
		}
		if ph == nil {
			return nil, badField(field, "사진 %s 없음", *id)
		}
		other := t.EndPhotoHash
		if side == "end" {
			other = t.StartPhotoHash
		}
		if other != nil && *other == ph.Hash {
			return nil, errf(http.StatusBadRequest, "SAME_PHOTO", "출발과 도착이 같은 사진입니다")
		}
		url := photoURL(ph.ID)
		val, reading := ph.OdoValue()
		usable := val != nil && *val > 0 && reading != domain.ReadingPending
		if side == "start" {
			if deref(t.StartPhotoURL) == *url {
				continue
			}
			t.StartPhotoURL, t.StartPhotoHash, t.StartPhotoTakenAt = url, &ph.Hash, ph.TakenAt
			t.OdoAi.Start, t.StartReading = ph.OdoAi, reading
			fields = append(fields, "startPhoto")
			if it.StartOdo.Val == nil && usable && correctStart(t, *val) {
				t.StartOdoSource = domain.SourcePhoto
				fields = append(fields, "startOdo")
			}
			continue
		}
		if deref(t.EndPhotoURL) == *url {
			continue
		}
		t.EndPhotoURL, t.EndPhotoHash, t.EndPhotoTakenAt = url, &ph.Hash, ph.TakenAt
		t.OdoAi.End, t.EndReading = ph.OdoAi, reading
		t.EndPhotoMissingReason = ""
		fields = append(fields, "endPhoto")
		locked := t.EndSource() == domain.SourceNextStart || t.EndSource() == domain.SourceAdmin
		if it.EndOdo == nil && usable && !locked && !eqIntPtr(t.EndOdo, val) {
			if err := endBelowStartBlocked(t, *val); err != nil {
				return nil, err
			}
			t.EndOdo, t.EndOdoSource = domain.Ptr(*val), domain.SourcePhoto
			fields = append(fields, "endOdo")
		}
	}
	return fields, nil
}

// applyTripTimes validates optional startedAt / endedAt edits on an existing
// trip and mutates t when they differ from the stored timestamps.
func applyTripTimes(wd *world, t *domain.Trip, inStart, inEnd *string, now time.Time, openEndConflict, checkNextStart bool) ([]string, error) {
	if inStart == nil && inEnd == nil {
		return nil, nil
	}
	start := domain.MustTime(t.StartedAt)
	startChanged := false
	if inStart != nil {
		if !nonEmpty(inStart) {
			return nil, badField("startedAt", "startedAt 형식 오류(ISO 8601)")
		}
		st, err := editedTime("startedAt", inStart, now)
		if err != nil {
			return nil, err
		}
		st = st.Truncate(time.Second)
		if !st.Equal(start) {
			start = st
			startChanged = true
		}
	}

	hasEnd := t.EndedAt != nil
	var end time.Time
	if hasEnd {
		end = domain.MustTime(*t.EndedAt)
	}
	endChanged := false
	if inEnd != nil {
		if !hasEnd {
			if openEndConflict {
				return nil, errf(http.StatusConflict, "TRIP_NOT_ENDED", "도착을 기록한 뒤에 도착 일시를 고칠 수 있습니다")
			}
			return nil, badField("endedAt", "운행 중인 운행은 endedAt을 정할 수 없습니다")
		}
		if !nonEmpty(inEnd) {
			return nil, badField("endedAt", "endedAt 형식 오류(ISO 8601)")
		}
		et, ok := domain.ParseTime(*inEnd)
		if !ok {
			return nil, badField("endedAt", "endedAt 형식 오류(ISO 8601)")
		}
		et = et.In(domain.KST).Truncate(time.Second)
		if !et.Equal(end) {
			end = et
			endChanged = true
		}
	}

	if hasEnd && !end.After(start) {
		field := "endedAt"
		if inEnd == nil && inStart != nil {
			field = "startedAt"
		}
		return nil, &apiError{status: http.StatusBadRequest, Code: "TIME_REVERSED", Field: field, Message: "도착 시각이 출발 시각보다 늦어야 합니다"}
	}
	if checkNextStart && hasEnd && t.EndSource() == domain.SourceNextStart && t.ClosedBy != nil && t.ClosedBy.TripID != "" {
		for _, o := range wd.trips {
			if o.ID == t.ClosedBy.TripID && !o.Cancelled() && end.After(domain.MustTime(o.StartedAt)) {
				return nil, &apiError{status: http.StatusBadRequest, Code: "END_AFTER_NEXT_START", Field: "endedAt",
					Message: "도착 시각은 다음 운행 출발 " + domain.MustTime(o.StartedAt).Format(timeLabel) + "보다 늦을 수 없습니다. 시각을 다시 골라 주세요."}
			}
		}
	}
	if inEnd != nil && end.After(now.Add(FutureSlack)) {
		return nil, &apiError{status: http.StatusBadRequest, Code: "TIME_IN_FUTURE", Field: "endedAt", Message: "현재 시각보다 10분 넘게 뒤인 시각은 입력할 수 없습니다"}
	}

	if !hasEnd && startChanged && t.ReturnDate != "" {
		if rd, err := parseDay("returnDate", t.ReturnDate); err == nil && rd.Before(dayOf(start)) {
			t.ReturnDate = start.Format("2006-01-02")
		}
	}
	var fields []string
	if startChanged {
		t.StartedAt = domain.FormatTime(start)
		fields = append(fields, "startedAt")
	}
	if endChanged {
		t.EndedAt = domain.Ptr(domain.FormatTime(end))
		fields = append(fields, "endedAt")
	}
	return fields, nil
}

type organizeResult struct {
	TripID string       `json:"tripId"`
	OK     bool         `json:"ok"`
	Trip   *domain.Trip `json:"trip,omitempty"`
	Error  *apiError    `json:"error,omitempty"`
}

// POST /api/trips/organize — each card in its own transaction so one bad
// card does not undo the others (V2-44).
func (s *Server) saveOrganize(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		EmployeeID string          `json:"employeeId"`
		Items      []organizeInput `json:"items"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	emp := strings.TrimSpace(in.EmployeeID)
	if emp == "" {
		return badField("employeeId", "employeeId 필요")
	}
	if len(in.Items) == 0 {
		return badField("items", "items가 비어 있습니다")
	}
	now := s.now()
	out := struct {
		Saved   int              `json:"saved"`
		Failed  int              `json:"failed"`
		Results []organizeResult `json:"results"`
	}{Results: []organizeResult{}}
	for _, it := range in.Items {
		var view domain.Trip
		err := s.st.Do(func(tx *store.Tx) error {
			v, err := s.organizeOne(tx, emp, it, now)
			view = v
			return err
		})
		res := organizeResult{TripID: it.TripID, OK: err == nil}
		if err == nil {
			res.Trip = &view
			out.Saved++
		} else {
			var ae *apiError
			if !errors.As(err, &ae) {
				log.Printf("ERROR organize %s: %v", it.TripID, err)
				ae = errf(http.StatusInternalServerError, "INTERNAL", "서버 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요.")
			}
			res.Error = ae
			out.Failed++
		}
		out.Results = append(out.Results, res)
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) organizeOne(tx *store.Tx, emp string, it organizeInput, now time.Time) (domain.Trip, error) {
	wd, err := s.loadWorld(tx)
	if err != nil {
		return domain.Trip{}, err
	}
	t, err := tx.Trip(it.TripID)
	if err != nil {
		return domain.Trip{}, err
	}
	if t == nil {
		return domain.Trip{}, notFound("운행", it.TripID)
	}
	if t.EmployeeID != emp {
		return domain.Trip{}, errf(http.StatusForbidden, "NOT_OWNER", "본인 운행만 정리할 수 있습니다")
	}
	if t.Cancelled() {
		return domain.Trip{}, badField("status", "취소된 운행입니다")
	}
	if it.StartOdo.Set && it.StartOdo.Val == nil {
		return domain.Trip{}, badField("startOdo", "출발 누적 주행거리를 입력해 주세요")
	}
	if err := negativeOdo(it.StartOdo.Val, it.EndOdo); err != nil {
		return domain.Trip{}, err
	}
	if t.IsRoute() && it.StartOdo.Val != nil {
		return domain.Trip{}, routeNoOdo("startOdo")
	}
	if t.IsRoute() && it.EndOdo != nil {
		return domain.Trip{}, routeNoOdo("endOdo")
	}
	before := *t
	var fields []string
	startBefore := t.StartOdo
	photoFields, err := attachOrganizePhotos(tx, t, it)
	if err != nil {
		return domain.Trip{}, err
	}
	fields = append(fields, photoFields...)
	if it.StartOdo.Val != nil && correctStart(t, *it.StartOdo.Val) {
		fields = append(fields, "startOdo")
	}
	if it.EndOdo != nil {
		if t.EndedAt == nil {
			return domain.Trip{}, errf(http.StatusConflict, "TRIP_NOT_ENDED", "도착을 기록한 뒤에 도착값을 넣을 수 있습니다")
		}
		if src := t.EndSource(); (src == domain.SourceNextStart || src == domain.SourceAdmin) && !eqIntPtr(t.EndOdo, it.EndOdo) {
			return domain.Trip{}, errf(http.StatusConflict, "END_LOCKED", "다음 운행 출발값이나 담당자가 마무리한 도착값은 바꿀 수 없습니다")
		}
		if err := endBelowStartBlocked(t, *it.EndOdo); err != nil {
			return domain.Trip{}, err
		}
		if !eqIntPtr(t.EndOdo, it.EndOdo) {
			fields = append(fields, "endOdo")
			t.EndOdo = domain.Ptr(*it.EndOdo)
			if t.EndSource() != domain.SourceNextStart && t.EndSource() != domain.SourceAdmin {
				t.EndOdoSource = domain.SourceManual
				if t.EndPhotoHash != nil {
					t.EndOdoSource = domain.SourcePhoto
				}
			}
		}
	} else if it.StartOdo.Val != nil && t.EndOdo != nil && !eqIntPtr(startBefore, t.StartOdo) {
		if err := endBelowStartBlocked(t, *t.EndOdo); err != nil {
			return domain.Trip{}, err
		}
	}
	timeFields, err := applyTripTimes(wd, t, it.StartedAt, it.EndedAt, now, true, true)
	if err != nil {
		return domain.Trip{}, err
	}
	fields = append(fields, timeFields...)
	// Only what really changed counts as an edit: an unchanged 도착지 sent
	// back must not close a request as if the driver fixed something.
	if it.Destination != nil {
		if d := strings.TrimSpace(*it.Destination); d != strings.TrimSpace(t.Destination) {
			t.Destination = d
			fields = append(fields, "destination")
		}
	}
	if it.Stops != nil {
		if err := checkStops(*it.Stops); err != nil {
			return domain.Trip{}, err
		}
		was := strings.Join(t.Stops, "\x00")
		t.SetStops(*it.Stops)
		if strings.Join(t.Stops, "\x00") != was {
			fields = append(fields, "stops")
		}
	}
	if it.Fuels != nil {
		fs, err := checkFuels(tx, *it.Fuels, func(i int) string { return "fuels[" + itoa(i) + "]." })
		if err != nil {
			return domain.Trip{}, err
		}
		t.SetFuels(fs)
		fields = append(fields, "fuels")
	}
	if it.Purpose != nil {
		if p := strings.TrimSpace(*it.Purpose); p != t.Purpose {
			t.Purpose = p
			fields = append(fields, "purpose")
		}
	}
	whereFields, err := applyWhere(t, it.tripWhereInput)
	if err != nil {
		return domain.Trip{}, err
	}
	fields = append(fields, whereFields...)
	reply := strings.TrimSpace(deref(it.Reply))
	if len([]rune(reply)) > 200 {
		return domain.Trip{}, badField("reply", "답은 200자까지 적을 수 있습니다")
	}
	// A trip the person in charge asked about: saving nothing and no reply
	// is refused instead of closing the request silently.
	asked, err := answerRecordRequests(tx, emp, t.ID, reply, fields, now)
	if err != nil {
		return domain.Trip{}, err
	}
	if asked && len(fields) == 0 && reply == "" {
		return domain.Trip{}, &apiError{status: http.StatusBadRequest, Code: "NOTHING_CHANGED", Field: "reply", Message: "고친 곳이나 답을 적어 주세요"}
	}
	addEdit(t, emp, "driver", now, fields...)
	wd.judge(t, now)
	markOrganized(t, now)
	reopenIfFlagged(t)
	if err := tx.PutTrip(t); err != nil {
		return domain.Trip{}, err
	}
	wd.replaceTrip(*t)
	if err := wd.rejudgeEdited(tx, before, *t, now); err != nil {
		return domain.Trip{}, err
	}
	return wd.tripView(*t, now), nil
}

// POST /api/trips/{id}/supplement (FR-112, FR-115, POL-209): destination,
// optional start/arrival time edits and an optional objection; the end value stays.
func (s *Server) supplementTrip(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in struct {
		EmployeeID  string  `json:"employeeId"`
		Destination string  `json:"destination"`
		StartedAt   *string `json:"startedAt"`
		EndedAt     *string `json:"endedAt"`
		Objection   string  `json:"objection"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	emp := strings.TrimSpace(in.EmployeeID)
	now := s.now()
	var out domain.Trip
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		t, err := tx.Trip(id)
		if err != nil {
			return err
		}
		if t == nil {
			return notFound("운행", id)
		}
		if emp == "" {
			return badField("employeeId", "employeeId 필요")
		}
		if t.EmployeeID != emp {
			return errf(http.StatusForbidden, "NOT_OWNER", "본인 운행만 보완할 수 있습니다")
		}
		if t.Cancelled() || t.EndSource() != domain.SourceNextStart {
			return errf(http.StatusConflict, "NOT_CLOSED_BY_NEXT", "다음 운행 출발값으로 마무리된 운행만 보완할 수 있습니다")
		}
		dest := strings.TrimSpace(in.Destination)
		if dest == "" {
			return badField("destination", "도착지를 입력해 주세요")
		}
		before := *t
		var inStart, inEnd *string
		if nonEmpty(in.StartedAt) {
			inStart = in.StartedAt
		}
		if nonEmpty(in.EndedAt) {
			inEnd = in.EndedAt
		}
		timeFields, err := applyTripTimes(wd, t, inStart, inEnd, now, true, true)
		if err != nil {
			return err
		}
		fields := append([]string{"destination"}, timeFields...)
		t.Destination = dest
		if reason := strings.TrimSpace(in.Objection); reason != "" {
			name := t.EmployeeName
			if e, ok := wd.employees[emp]; ok {
				name = e.Name
			}
			t.Objection = &domain.Objection{EmployeeID: emp, EmployeeName: name, Reason: reason, At: domain.FormatTime(now)}
			fields = append(fields, "objection")
		}
		t.SupplementedAt = domain.Ptr(domain.FormatTime(now))
		addEdit(t, emp, "driver", now, fields...)
		wd.judge(t, now)
		markOrganized(t, now)
		reopenIfFlagged(t)
		if err := tx.PutTrip(t); err != nil {
			return err
		}
		wd.replaceTrip(*t)
		if err := wd.rejudgeEdited(tx, before, *t, now); err != nil {
			return err
		}
		out = wd.tripView(*t, now)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// POST /api/admin/trips/{id}/close (FR-113): end value and reason
// required; the start value may be fixed at the same time. A trip that
// arrived or was cancelled meanwhile answers 409 TRIP_CHANGED with its
// latest state (V2-48).
func (s *Server) adminCloseTrip(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in struct {
		EmployeeID string  `json:"employeeId"`
		EndOdo     *int    `json:"endOdo"`
		StartOdo   *int    `json:"startOdo"`
		Reason     string  `json:"reason"`
		EndedAt    *string `json:"endedAt"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	now := s.now()
	var out domain.Trip
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		t, err := tx.Trip(id)
		if err != nil {
			return err
		}
		if t == nil {
			return notFound("운행", id)
		}
		if in.EndOdo == nil {
			return badField("endOdo", "도착 누적 주행거리를 입력해 주세요")
		}
		if strings.TrimSpace(in.Reason) == "" {
			return badField("reason", "사유를 입력해 주세요")
		}
		if err := negativeOdo(in.StartOdo, in.EndOdo); err != nil {
			return err
		}
		if t.IsRoute() {
			return routeNoOdo("endOdo") // no arrival value to put in (POL-206)
		}
		if t.Cancelled() || (t.EndedAt != nil && t.EndOdo != nil) {
			latest := wd.tripView(*t, now)
			return &apiError{status: http.StatusConflict, Code: "TRIP_CHANGED", Message: "그사이 이 운행이 바뀌었습니다. 바뀐 내용을 확인하고 다시 저장해 주세요.", Trip: &latest}
		}
		var fields []string
		if in.StartOdo != nil && correctStart(t, *in.StartOdo) {
			fields = append(fields, "startOdo")
		}
		if t.StartOdo != nil && *in.EndOdo < *t.StartOdo {
			return &apiError{status: http.StatusBadRequest, Code: "ODO_NOT_INCREASING", Field: "endOdo",
				Message: "도착 " + itoa(*in.EndOdo) + "km가 출발 " + itoa(*t.StartOdo) + "km보다 작습니다"}
		}
		if t.EndedAt == nil {
			end, err := editedTime("endedAt", in.EndedAt, now)
			if err != nil {
				return err
			}
			end = end.Truncate(time.Second)
			if !end.After(domain.MustTime(t.StartedAt)) {
				return &apiError{status: http.StatusBadRequest, Code: "TIME_REVERSED", Field: "endedAt", Message: "도착 시각이 출발 시각보다 늦어야 합니다"}
			}
			t.EndedAt = domain.Ptr(domain.FormatTime(end))
			fields = append(fields, "endedAt")
		}
		admin := strings.TrimSpace(in.EmployeeID)
		name := ""
		if e, ok := wd.employees[admin]; ok {
			name = e.Name
		}
		t.EndOdo = domain.Ptr(*in.EndOdo)
		t.EndOdoSource = domain.SourceAdmin
		t.Status = domain.TripCompleted
		t.CloseBlock = nil
		t.ClosedBy = &domain.TripClosure{EmployeeID: admin, EmployeeName: name, At: domain.FormatTime(now), Reason: strings.TrimSpace(in.Reason)}
		fields = append(fields, "endOdo")
		addEdit(t, admin, "admin", now, fields...)
		wd.judge(t, now)
		markOrganized(t, now) // done once the destination is there too (DR-307)
		t.ReviewStatus, t.ConfirmedBy, t.ConfirmedAt = "unconfirmed", nil, nil
		if err := tx.PutTrip(t); err != nil {
			return err
		}
		wd.replaceTrip(*t)
		if err := setReservation(tx, wd, t.ReservationID, "returned", &t.ID, now); err != nil {
			return err
		}
		if err := wd.rejudgeNext(tx, *t, now); err != nil {
			return err
		}
		out = wd.tripView(*t, now)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// PATCH /api/trips/{id} — the driver's stops, fuels, return day and optional
// start/arrival time edits (FR-115, FR-122, FR-123, FR-125). Lists are replaced as sent.
func (s *Server) patchTripDriver(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in struct {
		EmployeeID string         `json:"employeeId"`
		StartedAt  *string        `json:"startedAt"`
		EndedAt    *string        `json:"endedAt"`
		Stops      *[]string      `json:"stops"`
		Fuels      *[]domain.Fuel `json:"fuels"`
		ReturnDate *string        `json:"returnDate"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	emp := strings.TrimSpace(in.EmployeeID)
	now := s.now()
	var out domain.Trip
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		t, err := tx.Trip(id)
		if err != nil {
			return err
		}
		if t == nil {
			return notFound("운행", id)
		}
		if emp == "" {
			return badField("employeeId", "employeeId 필요")
		}
		if t.EmployeeID != emp {
			return errf(http.StatusForbidden, "NOT_OWNER", "본인 운행만 바꿀 수 있습니다")
		}
		if t.Cancelled() {
			return badField("status", "취소된 운행입니다")
		}
		before := *t
		timeFields, err := applyTripTimes(wd, t, in.StartedAt, in.EndedAt, now, true, true)
		if err != nil {
			return err
		}
		var fields []string
		if in.Stops != nil {
			if err := checkStops(*in.Stops); err != nil {
				return err
			}
			t.SetStops(*in.Stops)
			fields = append(fields, "stops")
		}
		if in.Fuels != nil {
			fs, err := checkFuels(tx, *in.Fuels, func(i int) string { return "fuels[" + itoa(i) + "]." })
			if err != nil {
				return err
			}
			t.SetFuels(fs)
			fields = append(fields, "fuels")
		}
		if in.ReturnDate != nil {
			if !t.Open() {
				return errf(http.StatusConflict, "TRIP_NOT_OPEN", "운행 중일 때만 돌아오는 날을 바꿀 수 있습니다")
			}
			d, err := parseDay("returnDate", *in.ReturnDate)
			if err != nil {
				return err
			}
			if d.Before(dayOf(now)) {
				return &apiError{status: http.StatusBadRequest, Code: "RETURN_DATE_PAST", Field: "returnDate", Message: "돌아오는 날은 오늘보다 앞일 수 없습니다"}
			}
			if d.Before(dayOf(domain.MustTime(t.StartedAt))) {
				return badField("returnDate", "돌아오는 날은 출발한 날보다 앞일 수 없습니다")
			}
			from := rules.ReturnDay(*t, wd.reservations)
			to := d.Format("2006-01-02")
			if from != to {
				t.ReturnDate = to
				t.ReturnDateHistory = append(t.ReturnDateHistory, domain.ReturnDateChange{From: from, To: to, At: domain.FormatTime(now), EmployeeID: emp})
				fields = append(fields, "returnDate")
			}
		}
		if t.EndedAt != nil {
			addEdit(t, emp, "driver", now, append(timeFields, fields...)...)
		} else {
			addEdit(t, emp, "driver", now, timeFields...)
		}
		wd.judge(t, now)
		markOrganized(t, now)
		reopenIfFlagged(t)
		if err := tx.PutTrip(t); err != nil {
			return err
		}
		wd.replaceTrip(*t)
		if err := wd.rejudgeEdited(tx, before, *t, now); err != nil {
			return err
		}
		out = wd.tripView(*t, now)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
