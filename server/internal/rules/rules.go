// Package rules computes every judgement code of api-contract.md §2 in one
// place. Trip save, admin PATCH and import all call Apply.
//
// Thresholds follow docs/archive/hackathon/planning/decided-rules.md (contract notes 2, 4, 5).
package rules

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

const (
	LevelOK       = "ok"
	LevelInfo     = "info"
	LevelCheck    = "check"
	LevelMismatch = "mismatch"

	// ContinuityToleranceKm: backward/order tolerance (1km is rounding noise).
	ContinuityToleranceKm = 1
	// GapMinKm: ODO_GAP is raised only when startOdo - prev.endOdo > 5km (17-final-scope.md §3.2).
	GapMinKm = 5
	// MaxAvgSpeedKmh: average speed above this is LONG_TRIP (decided-rules 2장).
	MaxAvgSpeedKmh = 110
	// MinSpeedCheckDuration: shorter trips skip the speed rule (a few-minute
	// demo trip would otherwise read as hundreds of km/h).
	MinSpeedCheckDuration = 30 * time.Minute
	// ShortTripMaxKm: a trip shorter than MinSpeedCheckDuration that still
	// covers more than this is LONG_TRIP (the speed rule skips it).
	ShortTripMaxKm = 300
	// PersonalLongTripKm: personal car single trip above this is LONG_TRIP.
	PersonalLongTripKm = 300
	// AIEditInfoMaxKm: AI value vs confirmed value differs by at most 2km → info.
	AIEditInfoMaxKm = 2
	// AIEditMismatchKm: AI value vs confirmed value differs this much → 자릿수 실수 의심.
	AIEditMismatchKm = 1000
	// ReturnGrace: reservation endAt + this without arrival is overdue / OPEN_TOO_LONG.
	ReturnGrace = 30 * time.Minute
	// DefaultReturnHour: planned return hour (18:00 KST) on ReturnDay when no active reservation exists.
	DefaultReturnHour = 18
	// ExifMismatch: a personal-car photo taken this far from the trip time is
	// from another day (decided-rules 3장).
	ExifMismatch = 24 * time.Hour
	// UsualWindow and UsualMinTrips define the baseline for USUAL_FAR (S1).
	UsualWindow   = 180 * 24 * time.Hour
	UsualMinTrips = 3
)

// Order is the table order of §2; checks are sorted mismatch first, then this.
var Order = []string{
	"ODO_REVERSED", "TIME_REVERSED", "DUPLICATE_PHOTO", "TIME_OVERLAP", "DUPLICATE_TRIP",
	"ODO_GAP", "ODO_BACKWARD", "ODO_ORDER", "AI_EDITED", "LOW_CONFIDENCE", "MANUAL_ODO",
	"START_PHOTO_MISSING", "LONG_TRIP", "ZERO_DISTANCE", "EXIF_MISMATCH", "EXIF_MISSING",
	"OPEN_TOO_LONG",
	// v2 (docs/plan/09-api.md §8.1)
	"CLOSE_FAILED", "CLOSED_BY_NEXT", "CLOSING_TRIP_CANCELLED", "CLOSED_BY_ADMIN", "END_DISPUTED",
	"ODO_MISSING", "ORGANIZE_OVERDUE",
	// personal-car route distance (POL-206, 09-api.md §16)
	"ROUTE_FAR",
	// usual distance comparison for same-destination corporate trips (S1)
	"USUAL_FAR",
}

// RouteFar (POL-206): the typed one-way distance differs from the one-way
// road distance by more than 20% of the road distance plus 2km.
func RouteFar(oneWayKm int, roadKm float64) bool {
	return math.Abs(float64(oneWayKm)-roadKm) > roadKm*0.2+2
}

// routeFar is ROUTE_FAR for a route-distance trip whose road distance is
// known (routeKm, one way). The message names the typed and the road
// distance in whole km (the road value rounded) and their difference.
func routeFar(t domain.Trip) (domain.TripCheck, bool) {
	if t.Route == nil || t.RouteKm == nil || *t.RouteKm <= 0 || !RouteFar(t.Route.OneWayKm, *t.RouteKm) {
		return domain.TripCheck{}, false
	}
	road := int(math.Round(*t.RouteKm))
	diff := t.Route.OneWayKm - road
	if diff < 0 {
		diff = -diff
	}
	return domain.TripCheck{Code: "ROUTE_FAR", Level: LevelCheck,
		Reason: fmt.Sprintf("넣은 편도 %skm가 도로 거리 %skm와 %skm 차이 납니다.", km(t.Route.OneWayKm), km(road), km(diff))}, true
}

var orderIndex = func() map[string]int {
	m := map[string]int{}
	for i, c := range Order {
		m[c] = i
	}
	return m
}()

// Input is everything a judgement needs. Others holds every other stored trip
// (any vehicle; the trip itself is skipped by id). Reservations are used only
// to name who had the car booked during an unrecorded gap.
// Cancelled trips in Others are ignored everywhere. Now drives
// OPEN_TOO_LONG (zero → time.Now()).
type Input struct {
	Trip         domain.Trip
	Others       []domain.Trip
	Reservations []domain.Reservation
	Settings     domain.AdminSettings
	Now          time.Time
}

// Apply fills the server-computed fields of t: distanceKm, userEdited,
// checks, level, organizeStatus and usualDistanceKm.
func Apply(t *domain.Trip, others []domain.Trip, reservations []domain.Reservation, s domain.AdminSettings, now time.Time) {
	t.DistanceKm = nil
	if t.IsRoute() {
		t.DistanceKm = t.RouteDistance() // POL-206: no odometer, the route distance
	} else if t.EndOdo != nil && t.StartOdo != nil {
		d := *t.EndOdo - *t.StartOdo
		if d < 0 {
			d = 0
		}
		t.DistanceKm = &d
	}
	t.UserEdited = edited(t.OdoAi.Start, t.StartOdo) || edited(t.OdoAi.End, t.EndOdo)
	t.Checks = Evaluate(Input{Trip: *t, Others: others, Reservations: reservations, Settings: s, Now: now})
	t.Level = LevelOf(t.Checks)
	t.OrganizeStatus = OrganizeStatus(*t)
	t.UsualDistanceKm = UsualDistance(*t, others)
	t.ReasonWord, t.ReasonMore = ReasonSummary(*t, others, now)
}

// NormDestination strips spaces and brackets and lowercases so "평택 사업장",
// "평택사업장" and "평택(사업장)" compare equal (S1).
func NormDestination(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsSpace(r) {
			return -1
		}
		switch r {
		case '(', ')', '[', ']', '{', '}', '（', '）', '【', '】':
			return -1
		}
		return unicode.ToLower(r)
	}, s)
}

// isSingleDayCorporateNoStops checks whether t qualifies as a completed,
// single-day, no-stop corporate trip with a positive odometer distance (S1).
func isSingleDayCorporateNoStops(t domain.Trip) (time.Time, int, bool) {
	if t.Cancelled() || t.Kind == "personal" || t.IsRoute() || t.EndedAt == nil || t.StartOdo == nil || t.EndOdo == nil {
		return time.Time{}, 0, false
	}
	dist := *t.EndOdo - *t.StartOdo
	if dist <= 0 || len(t.StopList()) > 0 {
		return time.Time{}, 0, false
	}
	start, ok1 := domain.ParseTime(t.StartedAt)
	end, ok2 := domain.ParseTime(*t.EndedAt)
	if !ok1 || !ok2 || !end.After(start) {
		return time.Time{}, 0, false
	}
	startDay := start.In(domain.KST).Format("2006-01-02")
	if end.In(domain.KST).Format("2006-01-02") != startDay {
		return time.Time{}, 0, false
	}
	if t.ReturnDate != "" && t.ReturnDate != startDay && end.Sub(start) <= time.Minute {
		return time.Time{}, 0, false
	}
	return start, dist, true
}

// UsualMinKm is the smallest usual distance USUAL_FAR judges.
const UsualMinKm = 20

func usualMedian(t domain.Trip, others []domain.Trip) (float64, bool) {
	dest := NormDestination(t.Destination)
	if dest == "" || t.Kind == "personal" || t.IsRoute() || len(t.StopList()) > 0 {
		return 0, false
	}
	tStart, ok := domain.ParseTime(t.StartedAt)
	if !ok {
		return 0, false
	}
	startDay := tStart.In(domain.KST).Format("2006-01-02")
	if t.EndedAt != nil {
		tEnd, okE := domain.ParseTime(*t.EndedAt)
		if !okE || tEnd.In(domain.KST).Format("2006-01-02") != startDay {
			return 0, false
		}
	} else if t.ReturnDate != "" && t.ReturnDate != startDay {
		return 0, false
	}
	var dists []int
	for _, o := range active(others, t.ID) {
		if NormDestination(o.Destination) != dest {
			continue
		}
		oStart, oDist, ok := isSingleDayCorporateNoStops(o)
		if !ok {
			continue
		}
		gap := tStart.Sub(oStart)
		if gap >= 0 && gap <= UsualWindow {
			dists = append(dists, oDist)
		}
	}
	if len(dists) < UsualMinTrips {
		return 0, false
	}
	sort.Ints(dists)
	n := len(dists)
	if n%2 == 1 {
		return float64(dists[n/2]), true
	}
	return float64(dists[n/2-1]+dists[n/2]) / 2.0, true
}

// UsualDistance returns the rounded median distance (km) of qualifying
// same-destination corporate trips within 180 days when at least three exist.
func UsualDistance(t domain.Trip, others []domain.Trip) *int {
	med, ok := usualMedian(t, others)
	if !ok {
		return nil
	}
	return domain.Ptr(int(math.Round(med)))
}

// usualFar flags a completed single-day no-stop corporate trip that is longer
// than the same-destination 180-day median by more than both 40% and 15km
// (S1). Shorter trips are not flagged, and neither are destinations whose
// median is under UsualMinKm: replaying the paper logbook showed those were
// noise (a city name such as the home town covers many short errands).
func usualFar(t domain.Trip, activeOthers []domain.Trip) (domain.TripCheck, bool) {
	_, dist, ok := isSingleDayCorporateNoStops(t)
	if !ok {
		return domain.TripCheck{}, false
	}
	med, ok := usualMedian(t, activeOthers)
	if !ok {
		return domain.TripCheck{}, false
	}
	diff := float64(dist) - med
	if med < UsualMinKm || !(diff*10 > med*4 && diff > 15) {
		return domain.TripCheck{}, false
	}
	usualKm := int(math.Round(med))
	return domain.TripCheck{
		Code:   "USUAL_FAR",
		Level:  LevelCheck,
		Reason: fmt.Sprintf("%s 운행은 보통 약 %skm인데 이번에는 %skm입니다.", strings.TrimSpace(t.Destination), km(usualKm), km(dist)),
	}, true
}

// readTimeCodes depend on the clock and are recomputed whenever a trip is read.
var readTimeCodes = map[string]bool{"OPEN_TOO_LONG": true, "ORGANIZE_OVERDUE": true}

// RefreshOpen recomputes the read-time checks on t (OPEN_TOO_LONG,
// ORGANIZE_OVERDUE; no cron) and re-derives level. Other stored checks are
// kept as they are.
func RefreshOpen(t *domain.Trip, others []domain.Trip, reservations []domain.Reservation, s domain.AdminSettings, now time.Time) {
	kept := make([]domain.TripCheck, 0, len(t.Checks)+1)
	for _, c := range t.Checks {
		if !readTimeCodes[c.Code] {
			kept = append(kept, c)
		}
	}
	act := active(others, t.ID)
	if c, ok := openTooLong(*t, act, reservations, now); ok {
		kept = append(kept, c)
	}
	if c, ok := organizeOverdue(*t, s.WithDefaults(), now); ok {
		kept = append(kept, c)
	}
	sortChecks(kept)
	t.Checks = kept
	t.Level = LevelOf(kept)
}

// ActiveReservationOf finds the non-cancelled reservation linked to t (either
// via t.ReservationID or via r.TripID == t.ID).
func ActiveReservationOf(t domain.Trip, res []domain.Reservation) *domain.Reservation {
	isLive := func(r domain.Reservation) bool {
		return r.Status != "cancelled" && r.Status != "cancelled_by_admin"
	}
	if t.ReservationID != nil && strings.TrimSpace(*t.ReservationID) != "" {
		want := strings.TrimSpace(*t.ReservationID)
		for i := range res {
			if res[i].ID == want && isLive(res[i]) {
				cp := res[i]
				return &cp
			}
		}
	}
	if t.ID != "" {
		for i := range res {
			if res[i].TripID != nil && *res[i].TripID == t.ID && isLive(res[i]) {
				cp := res[i]
				return &cp
			}
		}
	}
	return nil
}

// ReturnDay is the trip's planned return day (YYYY-MM-DD, FR-121): the
// stored one, or for older trips the linked active reservation's end day, or
// the start day.
func ReturnDay(t domain.Trip, res []domain.Reservation) string {
	if t.ReturnDate != "" {
		return t.ReturnDate
	}
	if rv := ActiveReservationOf(t, res); rv != nil {
		if e, ok := domain.ParseTime(rv.EndAt); ok {
			return e.In(domain.KST).Format("2006-01-02")
		}
	}
	if st, ok := domain.ParseTime(t.StartedAt); ok {
		return st.In(domain.KST).Format("2006-01-02")
	}
	return ""
}

// ReturnDayPassed reports whether the planned return deadline on day (18:00 KST)
// has passed at now.
func ReturnDayPassed(day string, now time.Time) bool {
	d, err := time.ParseInLocation("2006-01-02", day, domain.KST)
	if err != nil {
		return false
	}
	due := time.Date(d.Year(), d.Month(), d.Day(), DefaultReturnHour, 0, 0, 0, domain.KST)
	return nowOr(now).After(due)
}

// ReturnSchedule holds the unified planned return time and overdue judgement
// shared by OPEN_TOO_LONG, dispatch "late", overview, and record-requests:
//   - active reservation present → overdue from reservation endAt + 30min
//   - no active reservation      → overdue after 18:00 KST on ReturnDay
type ReturnSchedule struct {
	PlannedEnd  time.Time
	Deadline    time.Time
	Reservation *domain.Reservation
	ReturnDay   string
	Overdue     bool
	LateMinutes int
}

// CheckReturn computes the unified return schedule and overdue status for t at now.
func CheckReturn(t domain.Trip, res []domain.Reservation, now time.Time) (ReturnSchedule, bool) {
	now = nowOr(now)
	if rv := ActiveReservationOf(t, res); rv != nil {
		if end, ok := domain.ParseTime(rv.EndAt); ok {
			planned := end.In(domain.KST)
			deadline := planned.Add(ReturnGrace)
			overdue := t.Open() && !now.Before(deadline)
			mins := 0
			if overdue {
				mins = int(now.Sub(planned) / time.Minute)
				if mins < 1 {
					mins = 1
				}
			}
			return ReturnSchedule{
				PlannedEnd:  planned,
				Deadline:    deadline,
				Reservation: rv,
				ReturnDay:   planned.Format("2006-01-02"),
				Overdue:     overdue,
				LateMinutes: mins,
			}, true
		}
	}
	day := ReturnDay(t, res)
	d, err := time.ParseInLocation("2006-01-02", day, domain.KST)
	if err != nil {
		return ReturnSchedule{}, false
	}
	planned := time.Date(d.Year(), d.Month(), d.Day(), DefaultReturnHour, 0, 0, 0, domain.KST)
	overdue := t.Open() && now.After(planned)
	mins := 0
	if overdue {
		mins = int(now.Sub(planned) / time.Minute)
		if mins < 1 {
			mins = 1
		}
	}
	return ReturnSchedule{
		PlannedEnd:  planned,
		Deadline:    planned,
		ReturnDay:   day,
		Overdue:     overdue,
		LateMinutes: mins,
	}, true
}

// IsTripOverdue reports whether open trip t is overdue at now under the unified rule.
func IsTripOverdue(t domain.Trip, res []domain.Reservation, now time.Time) bool {
	sch, ok := CheckReturn(t, res, now)
	return ok && sch.Overdue
}

// IsReservationOverdue reports whether an in-use reservation ending at endAt
// is overdue at now (past endAt + ReturnGrace) and returns minutes past endAt.
func IsReservationOverdue(endAt time.Time, now time.Time) (bool, int) {
	now = nowOr(now)
	planned := endAt.In(domain.KST)
	if now.Before(planned.Add(ReturnGrace)) {
		return false, 0
	}
	mins := int(now.Sub(planned) / time.Minute)
	if mins < 1 {
		mins = 1
	}
	return true, mins
}

func nowOr(now time.Time) time.Time {
	if now.IsZero() {
		now = time.Now()
	}
	return now.In(domain.KST)
}

func formatElapsedKo(mins int) string {
	if mins < 1 {
		mins = 1
	}
	if mins < 60 {
		return fmt.Sprintf("%d분", mins)
	}
	if mins < 24*60 {
		h, m := mins/60, mins%60
		if m == 0 {
			return fmt.Sprintf("%d시간", h)
		}
		return fmt.Sprintf("%d시간 %d분", h, m)
	}
	d, h := mins/(24*60), (mins%(24*60))/60
	if h == 0 {
		return fmt.Sprintf("%d일", d)
	}
	return fmt.Sprintf("%d일 %d시간", d, h)
}

// openTooLong (POL-205): no arrival and past the unified return deadline
// (reservation endAt + 30min when an active reservation exists, else 18:00 on
// ReturnDay), or a later trip on the same vehicle started without closing this
// one. Only the first cause is named.
func openTooLong(t domain.Trip, others []domain.Trip, res []domain.Reservation, now time.Time) (domain.TripCheck, bool) {
	if !t.Open() || t.IsRoute() {
		return domain.TripCheck{}, false
	}
	start, ok := domain.ParseTime(t.StartedAt)
	if !ok {
		return domain.TripCheck{}, false
	}
	now = nowOr(now)
	if b, _ := closeBlocker(t, others); b != nil {
		return domain.TripCheck{}, false // CLOSE_FAILED names it
	}
	check := func(reason string) (domain.TripCheck, bool) {
		return domain.TripCheck{Code: "OPEN_TOO_LONG", Level: LevelCheck, Reason: reason}, true
	}
	if sch, ok := CheckReturn(t, res, now); ok && sch.Overdue {
		elapsed := formatElapsedKo(sch.LateMinutes)
		if sch.Reservation != nil {
			return check(fmt.Sprintf("예약 끝(%s)에서 %s이 지났는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요.", sch.PlannedEnd.Format("1/2 15:04"), elapsed))
		}
		return check(fmt.Sprintf("돌아오는 날(%s 18:00)에서 %s이 지났는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요.", sch.PlannedEnd.Format("1/2"), elapsed))
	}
	var next *domain.Trip
	for i := range others {
		o := &others[i]
		if o.VehicleID != t.VehicleID || o.ID == t.ID || o.IsRoute() {
			continue
		}
		if at, ok := domain.ParseTime(o.StartedAt); ok && at.After(start) {
			if next == nil || at.Before(domain.MustTime(next.StartedAt)) {
				next = o
			}
		}
	}
	if next != nil && next.StartReading != domain.ReadingPending {
		return check(fmt.Sprintf("다음 운행(%s 출발)이 시작됐는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요.", domain.MustTime(next.StartedAt).Format("1/2 15:04")))
	}
	return domain.TripCheck{}, false
}

// closeBlocker is the live later trip that failed to close t (POL-202)
// and the reason it still cannot, from both trips' current values in the
// order closePrevious uses: its start value below t's (start_smaller), else
// its start at or before t's (start_not_later). The closeBlock stored then
// only names the trip: once a correction removes the reason nothing blocks
// any more (OPEN_TOO_LONG names the later trip instead), and a reason that
// holds is told with today's values.
func closeBlocker(t domain.Trip, active []domain.Trip) (*domain.Trip, string) {
	if t.CloseBlock == nil || t.EndOdo != nil {
		return nil, ""
	}
	for i := range active {
		b := &active[i]
		if b.ID != t.CloseBlock.TripID {
			continue
		}
		if b.StartOdo != nil && t.StartOdo != nil && *b.StartOdo < *t.StartOdo {
			return b, domain.CloseStartSmaller
		}
		bs, ok1 := domain.ParseTime(b.StartedAt)
		ts, ok2 := domain.ParseTime(t.StartedAt)
		if ok1 && ok2 && !bs.After(ts) {
			return b, domain.CloseStartNotLater
		}
		return nil, ""
	}
	return nil, ""
}

// organizeOverdue (POL-210): arrived s.OrganizeDays ago or more and the
// destination is still empty.
func organizeOverdue(t domain.Trip, s domain.AdminSettings, now time.Time) (domain.TripCheck, bool) {
	if t.Cancelled() || t.EndedAt == nil || t.IsRoute() || strings.TrimSpace(t.Destination) != "" {
		return domain.TripCheck{}, false
	}
	end, ok := domain.ParseTime(*t.EndedAt)
	if !ok {
		return domain.TripCheck{}, false
	}
	days := int(nowOr(now).Sub(end) / (24 * time.Hour))
	if days < s.OrganizeDays {
		return domain.TripCheck{}, false
	}
	return domain.TripCheck{Code: "ORGANIZE_OVERDUE", Level: LevelInfo,
		Reason: fmt.Sprintf("도착 후 %d일이 지났는데 도착지가 비어 있습니다. 사용자에게 정리를 요청해 주세요.", days)}, true
}

// RecordFilled (DR-307): start, end and destination are filled. A
// route-distance trip has no odometer values and needs only the
// destination (POL-206).
func RecordFilled(t domain.Trip) bool {
	if strings.TrimSpace(t.Destination) == "" {
		return false
	}
	return t.IsRoute() || (t.StartOdo != nil && t.EndOdo != nil)
}

// OrganizeStatus (DR-307): in_use while running; done once start, end and
// destination are filled, except that an ODO_REVERSED nobody has looked at
// since (a late reading) keeps it pending; "" for a cancelled trip.
func OrganizeStatus(t domain.Trip) string {
	switch {
	case t.Cancelled():
		return ""
	case t.Open():
		return domain.OrganizeInUse
	case !RecordFilled(t):
		return domain.OrganizePending
	case t.OrganizedAt == nil && hasCode(t.Checks, "ODO_REVERSED"):
		return domain.OrganizePending
	}
	return domain.OrganizeDone
}

// NeedsSupplement: closed by the next start value and its driver has not
// filled it yet (FR-112).
func NeedsSupplement(t domain.Trip) bool {
	return !t.Cancelled() && t.EndSource() == domain.SourceNextStart && t.SupplementedAt == nil
}

func hasCode(cs []domain.TripCheck, code string) bool {
	for _, c := range cs {
		if c.Code == code {
			return true
		}
	}
	return false
}

// PreviousTrip is the same-vehicle trip that arrived latest at or before
// t's start (NFR-404); nil when there is none. Its endOdo may be nil.
// Route-distance trips have no odometer values and are skipped (POL-206).
func PreviousTrip(t domain.Trip, others []domain.Trip) *domain.Trip {
	return previousTrip(t, others, false)
}

// PreviousWithValue is PreviousTrip among the trips that arrived with a
// value: the latest known arrival before t's start. When the previous trip
// has no arrival value the km driven since are unknown, but a start below
// this one is still backward (the odometer only goes up).
func PreviousWithValue(t domain.Trip, others []domain.Trip) *domain.Trip {
	return previousTrip(t, others, true)
}

func previousTrip(t domain.Trip, others []domain.Trip, withValue bool) *domain.Trip {
	start, ok := domain.ParseTime(t.StartedAt)
	if !ok {
		return nil
	}
	var best *domain.Trip
	var bestEnd, bestStart time.Time
	for i := range others {
		o := &others[i]
		if o.ID == t.ID || o.VehicleID != t.VehicleID || o.Cancelled() || o.EndedAt == nil || o.IsRoute() || (withValue && o.EndOdo == nil) {
			continue
		}
		e, ok := domain.ParseTime(*o.EndedAt)
		if !ok || e.After(start) {
			continue
		}
		os := domain.MustTime(o.StartedAt)
		if best == nil || e.After(bestEnd) || (e.Equal(bestEnd) && os.After(bestStart)) {
			best, bestEnd, bestStart = o, e, os
		}
	}
	return best
}

// TripDays is the number of days a trip counts for (POL-204): the time from
// start to arrival rounded up to whole 24-hour days, at least 1.
func TripDays(t domain.Trip) int {
	start, ok1 := domain.ParseTime(t.StartedAt)
	if t.EndedAt == nil || !ok1 {
		return 1
	}
	end, ok2 := domain.ParseTime(*t.EndedAt)
	if !ok2 || !end.After(start) {
		return 1
	}
	d := end.Sub(start)
	n := int(d / (24 * time.Hour))
	if d%(24*time.Hour) != 0 {
		n++
	}
	if n < 1 {
		n = 1
	}
	return n
}

// active drops cancelled trips and the trip itself.
func active(others []domain.Trip, selfID string) []domain.Trip {
	out := make([]domain.Trip, 0, len(others))
	for _, o := range others {
		if o.ID != selfID && !o.Cancelled() {
			out = append(out, o)
		}
	}
	return out
}

func levelRank(lv string) int {
	switch lv {
	case LevelMismatch:
		return 0
	case LevelCheck:
		return 1
	default:
		return 2
	}
}

func sortChecks(out []domain.TripCheck) {
	sort.SliceStable(out, func(i, j int) bool {
		ri, rj := levelRank(out[i].Level), levelRank(out[j].Level)
		if ri != rj {
			return ri < rj
		}
		return orderIndex[out[i].Code] < orderIndex[out[j].Code]
	})
}

func eqInt(a, b *int) bool { return (a == nil && b == nil) || (a != nil && b != nil && *a == *b) }

func edited(ai *domain.OdoAi, confirmed *int) bool {
	if ai == nil || ai.Value == nil || confirmed == nil {
		return false
	}
	return *ai.Value != *confirmed
}

// LevelOf returns the worst non-info level of checks (ok when empty or info-only).
func LevelOf(checks []domain.TripCheck) string {
	lv := LevelOK
	for _, c := range checks {
		switch c.Level {
		case LevelMismatch:
			return LevelMismatch
		case LevelCheck:
			lv = LevelCheck
		}
	}
	return lv
}

func km(n int) string {
	neg := n < 0
	if neg {
		n = -n
	}
	s := fmt.Sprintf("%d", n)
	var b strings.Builder
	for i, r := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(r)
	}
	if neg {
		return "-" + b.String()
	}
	return b.String()
}

func sideName(side string) string {
	if side == "end" {
		return "도착"
	}
	return "출발"
}

// Evaluate returns the checks for in.Trip, sorted per contract.
func Evaluate(in Input) []domain.TripCheck {
	t := in.Trip
	t.NormPhotos()
	all := in.Others
	in.Others = active(in.Others, t.ID)
	s := in.Settings.WithDefaults()
	var out []domain.TripCheck
	add := func(code, level, reason string) {
		out = append(out, domain.TripCheck{Code: code, Level: level, Reason: reason})
	}

	start, startOK := domain.ParseTime(t.StartedAt)
	var end time.Time
	endOK := false
	if t.EndedAt != nil {
		end, endOK = domain.ParseTime(*t.EndedAt)
	}
	src := t.StartSource()
	endSrc := t.EndSource()
	// POL-206: a route-distance trip has no odometer, photos or arrival
	// value; only the time checks and ROUTE_FAR apply to it.
	isRoute := t.IsRoute()

	// --- 한 운행 안의 모순 ---
	if t.EndOdo != nil && t.StartOdo != nil && *t.EndOdo < *t.StartOdo {
		add("ODO_REVERSED", LevelMismatch, fmt.Sprintf("도착 %skm가 출발 %skm보다 작습니다. 숫자를 다시 확인해 주세요.", km(*t.EndOdo), km(*t.StartOdo)))
	}
	if startOK && endOK && !end.After(start) {
		add("TIME_REVERSED", LevelMismatch, "도착 일시가 출발 일시와 같거나 빠릅니다. 일시를 확인해 주세요.")
	}

	// --- 사진 중복 ---
	dup := false
	if t.StartPhotoHash != nil && t.EndPhotoHash != nil && *t.StartPhotoHash != "" && *t.StartPhotoHash == *t.EndPhotoHash {
		add("DUPLICATE_PHOTO", LevelMismatch, "출발과 같은 사진입니다. 도착 계기판을 새로 찍어 주세요.")
		dup = true
	}
	if !dup {
		for _, side := range []struct {
			name string
			hash *string
		}{{"start", t.StartPhotoHash}, {"end", t.EndPhotoHash}} {
			if side.hash == nil || *side.hash == "" {
				continue
			}
			if other := findHash(in.Others, t.ID, *side.hash); other != nil {
				add("DUPLICATE_PHOTO", LevelCheck, fmt.Sprintf("%s 사진이 %s 운행의 사진과 같습니다.", sideName(side.name), tripRef(t, *other)))
				break
			}
		}
	}

	// --- 같은 차량 다른 운행 ---
	// Both arrived is enough for TIME_OVERLAP (an arrival whose value is
	// still empty was still in use until then); DUPLICATE_TRIP compares the
	// arrival values too.
	same := sameVehicle(in.Others, t)
	if startOK && endOK {
		for _, o := range same {
			if o.EndedAt == nil {
				continue
			}
			os, _ := domain.ParseTime(o.StartedAt)
			oe, _ := domain.ParseTime(*o.EndedAt)
			if t.EndOdo != nil && o.EndOdo != nil && os.Equal(start) && oe.Equal(end) && eqInt(o.StartOdo, t.StartOdo) && *o.EndOdo == *t.EndOdo {
				add("DUPLICATE_TRIP", LevelCheck, fmt.Sprintf("%s 운행과 차량, 시간, 운행 정보가 같습니다.", tripRef(t, o)))
				continue
			}
			if start.Before(oe) && end.After(os) {
				add("TIME_OVERLAP", LevelMismatch, fmt.Sprintf("%s 운행과 시간이 겹칩니다. 일시를 확인해 주세요.", tripRef(t, o)))
			}
		}
	}

	// --- 구간 거리 운행: 같은 사람의 다른 운행과 시간 겹침 (POL-206) ---
	// Compared with the person's arrived odometer trips on any car. Two route
	// trips are not compared: the same day twice is allowed and the screen
	// warns before saving (FR-132, V2-13).
	if isRoute && startOK && endOK {
		for _, o := range in.Others {
			if o.EmployeeID != t.EmployeeID || o.IsRoute() || o.EndedAt == nil {
				continue
			}
			os, ok1 := domain.ParseTime(o.StartedAt)
			oe, ok2 := domain.ParseTime(*o.EndedAt)
			if ok1 && ok2 && start.Before(oe) && end.After(os) {
				add("TIME_OVERLAP", LevelMismatch, fmt.Sprintf("%s 운행과 시간이 겹칩니다. 일시를 확인해 주세요.", tripRef(t, o)))
			}
		}
	}

	// --- 누적거리 연속성 (직전 운행 = 도착 시각이 가장 늦은 끝난 운행, NFR-404) ---
	// A carried start equals the previous arrival by construction (POL-203).
	if startOK && continuityApplies(t) {
		if prev := PreviousTrip(t, same); prev != nil && prev.EndOdo != nil {
			d := *t.StartOdo - *prev.EndOdo
			switch {
			case d > GapMinKm:
				reason := fmt.Sprintf("직전 도착 %skm와 출발 %skm 사이 %skm의 기록이 없습니다.", km(*prev.EndOdo), km(*t.StartOdo), km(d))
				if prev.EndedAt != nil {
					reason += " " + gapHolders(in.Reservations, t, *prev, same, domain.MustTime(*prev.EndedAt), start)
				}
				add("ODO_GAP", LevelCheck, reason)
			case -d > ContinuityToleranceKm:
				add("ODO_BACKWARD", LevelMismatch, fmt.Sprintf("출발 누적 주행거리 %skm가 직전 도착 %skm보다 작습니다.", km(*t.StartOdo), km(*prev.EndOdo)))
			}
		} else if prev != nil {
			// The previous trip has no arrival value: no ODO_GAP (what it
			// drove is unknown), but a start more than 1km below an earlier
			// known arrival is still backward.
			if back := PreviousWithValue(t, same); back != nil && *back.EndOdo-*t.StartOdo > ContinuityToleranceKm {
				add("ODO_BACKWARD", LevelMismatch, fmt.Sprintf("출발 누적 주행거리 %skm가 앞 운행(%s 도착) %skm보다 작습니다.",
					km(*t.StartOdo), domain.MustTime(*back.EndedAt).Format("1/2 15:04"), km(*back.EndOdo)))
			}
		}
	}

	// --- 다음 운행과의 순서 (출발 시각 기준) ---
	// A trip entered with an earlier time must not read more than the trip
	// that started after it. One mismatch is shown on the later trip only:
	// skipped when the next trip's own continuity check already reports it
	// (its previous trip is this one) or when the two overlap in time
	// (TIME_OVERLAP says it).
	if startOK && t.StartOdo != nil {
		if next := nextTrip(same, start); next != nil {
			mine, side := *t.StartOdo, "출발"
			if t.EndOdo != nil && *t.EndOdo > mine {
				mine, side = *t.EndOdo, "도착"
			}
			if mine-*next.StartOdo > ContinuityToleranceKm && !orderShownOnNext(t, *next, same) {
				at := domain.MustTime(next.StartedAt)
				add("ODO_ORDER", LevelMismatch, fmt.Sprintf("이 운행의 %s %skm가 다음 운행(%s 출발) 출발 %skm보다 큽니다. 일시와 누적거리를 확인해 주세요.",
					side, km(mine), at.Format("1/2 15:04"), km(*next.StartOdo)))
			}
		}
	}

	// --- AI 인식 ---
	sides := []struct {
		name      string
		ai        *domain.OdoAi
		confirmed *int
		hasPhoto  bool
		takenAt   *string
		at        time.Time
		atOK      bool
	}{
		{"start", t.OdoAi.Start, t.StartOdo, t.StartPhotoHash != nil, t.StartPhotoTakenAt, start, startOK},
		{"end", t.OdoAi.End, t.EndOdo, t.EndPhotoHash != nil, t.EndPhotoTakenAt, end, endOK},
	}
	if isRoute {
		sides = nil // no photo and no odometer: AI_EDITED, LOW_CONFIDENCE, MANUAL_ODO, EXIF_* do not apply
	}
	for _, sd := range sides {
		if sd.ai != nil && sd.ai.Value != nil && sd.confirmed != nil && *sd.ai.Value != *sd.confirmed {
			diff := *sd.ai.Value - *sd.confirmed
			if diff < 0 {
				diff = -diff
			}
			lv := LevelCheck
			if diff <= AIEditInfoMaxKm {
				lv = LevelInfo
			} else if diff >= AIEditMismatchKm {
				lv = LevelMismatch
			}
			add("AI_EDITED", lv, fmt.Sprintf("%s 사진에서 읽은 값 %skm와 입력값 %skm가 다릅니다.", sideName(sd.name), km(*sd.ai.Value), km(*sd.confirmed)))
		}
	}
	for _, sd := range sides {
		if sd.ai == nil || sd.ai.Value == nil || sd.confirmed == nil {
			continue
		}
		// A trip meter or range value can be read with high confidence.
		if what := otherDisplay(sd.ai.DisplayRead); what != "" {
			add("LOW_CONFIDENCE", LevelCheck, fmt.Sprintf("%s 사진에서 누적 주행거리가 아닌 %s 읽었을 수 있습니다. 사진과 비교해 주세요.", sideName(sd.name), what))
		} else if sd.ai.Confidence == "low" {
			add("LOW_CONFIDENCE", LevelCheck, fmt.Sprintf("%s 인식이 불확실한 값입니다. 사진과 비교해 주세요.", sideName(sd.name)))
		}
	}
	for _, sd := range sides {
		if sd.confirmed == nil {
			continue
		}
		// An arrival value from the next start or a person in charge was not
		// typed by the driver: CLOSED_BY_NEXT / CLOSED_BY_ADMIN tell it.
		if sd.name == "end" && (endSrc == domain.SourceNextStart || endSrc == domain.SourceAdmin) {
			continue
		}
		if sd.hasPhoto && (sd.ai == nil || sd.ai.Value == nil) {
			add("MANUAL_ODO", LevelCheck, fmt.Sprintf("%s 사진에서 누적거리를 읽지 못해(%s) 직접 입력한 값입니다.", sideName(sd.name), readLabel(sd.ai)))
		} else if sd.name == "end" && !sd.hasPhoto {
			reason := "도착 사진 없이 직접 입력한 값입니다."
			if r := strings.TrimSpace(t.EndPhotoMissingReason); r != "" {
				reason += " 사유: " + r
			}
			add("MANUAL_ODO", LevelCheck, reason)
		}
	}
	// POL-208: only when the policy at start asked for a photo; a carried
	// start value needs none. Older trips read policy "always".
	if t.StartPhotoHash == nil && !isRoute && src != domain.SourceCarried && t.PhotoWasRequired() {
		reason := "사진 없이 직접 입력한 값입니다."
		if strings.TrimSpace(t.ManualReason) != "" {
			reason += " 사유: " + strings.TrimSpace(t.ManualReason)
		}
		add("START_PHOTO_MISSING", LevelCheck, reason)
	}

	// --- 거리 상식 범위 (POL-204; a route-distance trip uses POL-206 instead) ---
	if !isRoute && t.EndOdo != nil && t.StartOdo != nil {
		dist := *t.EndOdo - *t.StartOdo
		limit, reason := PersonalLongTripKm, fmt.Sprintf("한 번 운행으로 %skm는 깁니다. 숫자를 확인해 주세요.", km(dist))
		if t.Kind != "personal" {
			days := TripDays(t)
			limit = s.LongTripDailyKm * days
			reason = fmt.Sprintf("%d일 동안 %skm는 기준 %skm보다 깁니다. 출발·도착 누적 주행거리를 확인해 주세요.", days, km(dist), km(limit))
		}
		switch {
		case dist > limit:
			add("LONG_TRIP", LevelCheck, reason)
		case dist > 0 && startOK && endOK && !end.Before(start) && end.Sub(start) < time.Minute:
			// 0분 운행에 거리가 있다: 도착이나 출발 일시를 늦게 적었다
			add("LONG_TRIP", LevelCheck, fmt.Sprintf("0분 동안 %skm를 운행한 기록입니다. 출발·도착 일시를 확인해 주세요.", km(dist)))
		case dist > ShortTripMaxKm && startOK && endOK && end.After(start) && end.Sub(start) < MinSpeedCheckDuration: // reversed times: TIME_REVERSED says it
			add("LONG_TRIP", LevelCheck, fmt.Sprintf("%s 동안 %skm를 운행한 기록입니다. 일시와 누적거리를 확인해 주세요.", duration(end.Sub(start)), km(dist)))
		case dist > 0 && startOK && endOK && end.Sub(start) >= MinSpeedCheckDuration:
			hours := end.Sub(start).Hours()
			if speed := float64(dist) / hours; speed > MaxAvgSpeedKmh {
				add("LONG_TRIP", LevelCheck, fmt.Sprintf("%s 동안 %skm(평균 시속 %.0fkm)는 빠릅니다. 숫자를 확인해 주세요.", duration(end.Sub(start)), km(dist), speed))
			}
		}
		if dist == 0 {
			add("ZERO_DISTANCE", LevelCheck, "출발과 도착 값이 같아 주행거리가 0km입니다. 운행하지 않았다면 운행을 취소해 주세요.")
		}
	}

	// --- 개인차량 촬영 시각 ---
	if t.Kind == "personal" {
		for _, sd := range sides {
			if sd.hasPhoto && sd.takenAt == nil {
				add("EXIF_MISSING", LevelCheck, fmt.Sprintf("%s 사진의 촬영 시각 정보가 없습니다. 운행 일시를 확인해 주세요.", sideName(sd.name)))
			}
			if !sd.hasPhoto || sd.takenAt == nil || !sd.atOK {
				continue
			}
			if taken, ok := domain.ParseTime(*sd.takenAt); ok && taken.Sub(sd.at).Abs() >= ExifMismatch {
				add("EXIF_MISMATCH", LevelCheck, fmt.Sprintf("%s 사진의 촬영 시각 %s과 운행 일시 %s이 하루 이상 다릅니다. 사진을 확인해 주세요.",
					sideName(sd.name), taken.Format("1/2 15:04"), sd.at.Format("1/2 15:04")))
			}
		}
	}

	if c, ok := routeFar(t); ok && isRoute {
		out = append(out, c)
	}
	if c, ok := usualFar(t, in.Others); ok {
		out = append(out, c)
	}

	// --- 빈 구간 메우기 (POL-202, FR-112, FR-113) ---
	if b, code := closeBlocker(t, in.Others); b != nil {
		if code == domain.CloseStartSmaller {
			add("CLOSE_FAILED", LevelCheck, fmt.Sprintf("다음 운행(%s 출발)의 출발 %skm가 이 운행 출발 %skm보다 작아 닫지 못했습니다. 두 운행의 누적 주행거리를 확인해 주세요.",
				domain.MustTime(b.StartedAt).Format("1/2 15:04"), kmPtr(b.StartOdo), kmPtr(t.StartOdo)))
		} else {
			add("CLOSE_FAILED", LevelCheck, fmt.Sprintf("다음 운행의 출발 %s이 이 운행 출발 %s과 같거나 빨라 닫지 못했습니다. 두 운행의 일시를 확인해 주세요.",
				domain.MustTime(b.StartedAt).Format("1/2 15:04"), domain.MustTime(t.StartedAt).Format("1/2 15:04")))
		}
	}
	if t.EndOdo != nil && endSrc == domain.SourceNextStart {
		add("CLOSED_BY_NEXT", LevelCheck, fmt.Sprintf("도착 기록이 없어 다음 운행 출발 %skm로 마무리했습니다.", km(*t.EndOdo)))
		if t.ClosedBy != nil && t.ClosedBy.TripID != "" {
			for _, o := range all {
				if o.ID == t.ClosedBy.TripID && o.Cancelled() {
					add("CLOSING_TRIP_CANCELLED", LevelCheck, fmt.Sprintf("이 운행을 마무리한 %s 출발 운행이 취소되었습니다. 도착 %skm가 맞는지 확인해 주세요.",
						domain.MustTime(o.StartedAt).Format("1/2 15:04"), km(*t.EndOdo)))
				}
			}
		}
	}
	if t.EndOdo != nil && endSrc == domain.SourceAdmin {
		reason := fmt.Sprintf("담당자가 도착 %skm로 마무리했습니다.", km(*t.EndOdo))
		if t.ClosedBy != nil && strings.TrimSpace(t.ClosedBy.Reason) != "" {
			reason += " 사유: " + strings.TrimSpace(t.ClosedBy.Reason)
		}
		add("CLOSED_BY_ADMIN", LevelCheck, reason)
	}
	if o := t.Objection; o != nil && strings.TrimSpace(o.Reason) != "" {
		add("END_DISPUTED", LevelCheck, fmt.Sprintf("%s님이 도착 %skm가 실제와 다르다고 남겼습니다. 사유: %s", o.EmployeeName, kmPtr(t.EndOdo), strings.TrimSpace(o.Reason)))
	}

	// --- 값이 없는 출발·도착 (POL-211) ---
	if !t.Cancelled() && !isRoute {
		startMissing := t.StartOdo == nil && t.StartReading != domain.ReadingPending
		endMissing := t.EndedAt != nil && t.EndOdo == nil && t.EndReading != domain.ReadingPending
		switch {
		case startMissing && endMissing:
			add("ODO_MISSING", LevelCheck, "출발·도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요.")
		case startMissing:
			add("ODO_MISSING", LevelCheck, "출발 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요.")
		case endMissing:
			add("ODO_MISSING", LevelCheck, "도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요.")
		}
	}

	if c, ok := openTooLong(t, in.Others, in.Reservations, in.Now); ok {
		out = append(out, c)
	}
	if c, ok := organizeOverdue(t, s, in.Now); ok {
		out = append(out, c)
	}
	sortChecks(out)
	if out == nil {
		out = []domain.TripCheck{}
	}
	return out
}

// continuityApplies: the start value is known and was read or typed (a
// carried value or a route trip has nothing to compare).
func continuityApplies(t domain.Trip) bool {
	return t.StartOdo != nil && t.StartSource() != domain.SourceCarried && !t.IsRoute()
}

// orderShownOnNext reports whether the ODO_ORDER mismatch between t and the
// next trip is already flagged on the next trip: its continuity check runs
// against t and finds it going backward, or the two overlap in time.
func orderShownOnNext(t, next domain.Trip, same []domain.Trip) bool {
	if overlapsCompleted(t, next) {
		return true
	}
	if !continuityApplies(next) || t.EndOdo == nil || *next.StartOdo >= *t.EndOdo {
		return false
	}
	rest := make([]domain.Trip, 0, len(same)+1)
	for _, o := range same {
		if o.ID != next.ID {
			rest = append(rest, o)
		}
	}
	rest = append(rest, t)
	p := PreviousTrip(next, rest)
	if p == nil {
		return false
	}
	if p.ID == t.ID {
		return true
	}
	// next's previous trip has no arrival value: next compares with the
	// latest known arrival instead, and finds it going backward if it is t.
	if p.EndOdo == nil {
		b := PreviousWithValue(next, rest)
		return b != nil && b.ID == t.ID
	}
	return false
}

// overlapsCompleted: both trips arrived and their times overlap (the
// TIME_OVERLAP condition).
func overlapsCompleted(a, b domain.Trip) bool {
	if a.EndedAt == nil || b.EndedAt == nil {
		return false
	}
	as, ok1 := domain.ParseTime(a.StartedAt)
	ae, ok2 := domain.ParseTime(*a.EndedAt)
	bs, ok3 := domain.ParseTime(b.StartedAt)
	be, ok4 := domain.ParseTime(*b.EndedAt)
	return ok1 && ok2 && ok3 && ok4 && as.Before(be) && ae.After(bs)
}

func kmPtr(p *int) string {
	if p == nil {
		return "?"
	}
	return km(*p)
}

func readLabel(ai *domain.OdoAi) string {
	if ai == nil {
		return "인식 결과 없음"
	}
	switch ai.DisplayRead {
	case "RANGE":
		return "주행 가능 거리만 보임"
	case "TRIP":
		return "구간 거리만 보임"
	case "OTHER":
		return "다른 숫자만 보임"
	default:
		return "누적거리 안 보임"
	}
}

// otherDisplay names the non-odometer number the AI said it read ("" for ODO).
func otherDisplay(read string) string {
	switch read {
	case "TRIP":
		return "구간 거리를"
	case "RANGE":
		return "주행 가능 거리를"
	case "OTHER":
		return "다른 숫자를"
	}
	return ""
}

func duration(d time.Duration) string {
	m := int(d.Minutes())
	if m < 1 {
		return "1분 미만"
	}
	if m < 60 {
		return fmt.Sprintf("%d분", m)
	}
	if m%60 == 0 {
		return fmt.Sprintf("%d시간", m/60)
	}
	return fmt.Sprintf("%d시간 %d분", m/60, m%60)
}

// carLabel names other's vehicle by model or plate without exposing internal IDs (S8).
func carLabel(other, base domain.Trip) string {
	if m := strings.TrimSpace(other.Model); m != "" {
		return m
	}
	if p := strings.TrimSpace(other.PlateNo); p != "" {
		return p
	}
	if other.VehicleID != "" && other.VehicleID == base.VehicleID {
		if m := strings.TrimSpace(base.Model); m != "" {
			return m
		}
		if p := strings.TrimSpace(base.PlateNo); p != "" {
			return p
		}
	}
	return ""
}

// tripRef describes another trip by time and car without internal trip/vehicle IDs (S8),
// e.g. "같은 날 09:00 K5" or "12/18 09:00 K5".
func tripRef(base, other domain.Trip) string {
	when := "이전"
	if os, okO := domain.ParseTime(other.StartedAt); okO {
		os = os.In(domain.KST)
		if bs, okB := domain.ParseTime(base.StartedAt); okB && bs.In(domain.KST).Format("2006-01-02") == os.Format("2006-01-02") {
			when = "같은 날 " + os.Format("15:04")
		} else {
			when = os.Format("1/2 15:04")
		}
	}
	if car := carLabel(other, base); car != "" {
		return when + " " + car
	}
	return when
}

func findHash(others []domain.Trip, selfID, hash string) *domain.Trip {
	if hash == "" {
		return nil
	}
	for i := range others {
		o := &others[i]
		if o.ID == selfID {
			continue
		}
		if (o.StartPhotoHash != nil && *o.StartPhotoHash == hash) || (o.EndPhotoHash != nil && *o.EndPhotoHash == hash) {
			return o
		}
	}
	return nil
}

// sameVehicle is the other trips on t's vehicle that carry odometer
// values: route-distance trips are left out of every same-vehicle check
// (continuity, order, overlap, duplicate; POL-206).
func sameVehicle(others []domain.Trip, t domain.Trip) []domain.Trip {
	var out []domain.Trip
	for _, o := range others {
		if o.ID != t.ID && o.VehicleID == t.VehicleID && !o.IsRoute() {
			out = append(out, o)
		}
	}
	return out
}

// nextTrip is the same-vehicle trip with a start value that started
// earliest after start. Trips with no start value (reading failed, nothing
// typed) are passed over: the next known start still has to be at least
// this trip's values.
func nextTrip(same []domain.Trip, start time.Time) *domain.Trip {
	var best *domain.Trip
	var bestAt time.Time
	for i := range same {
		if same[i].StartOdo == nil {
			continue
		}
		at, ok := domain.ParseTime(same[i].StartedAt)
		if !ok || !at.After(start) {
			continue
		}
		if best == nil || at.Before(bestAt) {
			best, bestAt = &same[i], at
		}
	}
	return best
}

// gapHolders names who had the vehicle booked between from and to, leaving
// out bookings that already have a recorded trip: the previous and this
// trip's own reservations, reservations linked to a trip, and holders whose
// completed trip on this vehicle overlaps their reservation.
func gapHolders(res []domain.Reservation, t, prev domain.Trip, same []domain.Trip, from, to time.Time) string {
	var names []string
	seen := map[string]bool{}
	isRes := func(p *string, id string) bool { return p != nil && *p == id }
	for _, r := range res {
		if r.VehicleID != t.VehicleID || r.Status == "cancelled" || r.Status == "cancelled_by_admin" {
			continue
		}
		if r.TripID != nil || isRes(t.ReservationID, r.ID) || isRes(prev.ReservationID, r.ID) {
			continue
		}
		rs, ok1 := domain.ParseTime(r.StartAt)
		re, ok2 := domain.ParseTime(r.EndAt)
		if !ok1 || !ok2 || !(rs.Before(to) && re.After(from)) {
			continue
		}
		// This driver's booking that runs into this trip's start is this trip.
		if r.EmployeeID == t.EmployeeID && re.After(to) {
			continue
		}
		if hadTrip(same, r.EmployeeID, rs, re) {
			continue
		}
		label := fmt.Sprintf("%s(%s~%s)", r.EmployeeName, rs.Format("15:04"), re.Format("15:04"))
		if !seen[label] {
			seen[label] = true
			names = append(names, label)
		}
	}
	if len(names) == 0 {
		return "그 시간 예약 없음."
	}
	return "그 시간 예약자: " + strings.Join(names, ", ") + "."
}

// hadTrip reports whether emp has a completed trip in same overlapping [rs, re).
func hadTrip(same []domain.Trip, emp string, rs, re time.Time) bool {
	for _, o := range same {
		if o.EmployeeID != emp || o.EndedAt == nil {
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
