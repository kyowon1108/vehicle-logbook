package api

import (
	"encoding/json"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// optInt distinguishes an omitted JSON field (Set=false) from an explicit
// null/empty string (Set=true, Val=nil) or integer value (Set=true, Val!=nil).
type optInt struct {
	Set bool
	Val *int
}

func (o *optInt) UnmarshalJSON(b []byte) error {
	o.Set = true
	s := strings.TrimSpace(string(b))
	if s == "null" || s == `""` {
		o.Val = nil
		return nil
	}
	var v int
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	o.Val = &v
	return nil
}

type tripStartInput struct {
	VehicleID     *string  `json:"vehicleId"`
	EmployeeID    *string  `json:"employeeId"`
	ReservationID *string  `json:"reservationId"`
	StartOdo      optInt   `json:"startOdo"`
	StartPhotoID  *string  `json:"startPhotoId"`
	ManualReason  string   `json:"manualReason"`
	Origin        string   `json:"origin"`
	OriginLat     *float64 `json:"originLat"`
	OriginLng     *float64 `json:"originLng"`
	ProjectCode   string   `json:"projectCode"`
	ProjectName   string   `json:"projectName"`
	Usage         string   `json:"usage"`
	// Optional (§8): default now; more than 10 min ahead → 400 TIME_IN_FUTURE.
	StartedAt *string `json:"startedAt"`
	// Optional (FR-121): YYYY-MM-DD; default the reservation's end day or
	// the start day.
	ReturnDate   *string `json:"returnDate"`
	StartEntryMs *int    `json:"startEntryMs"`
}

type tripEndInput struct {
	EndOdo     *int    `json:"endOdo"`
	EndPhotoID *string `json:"endPhotoId"`
	// Why there is no arrival photo (shown in the MANUAL_ODO reason).
	EndPhotoMissingReason string        `json:"endPhotoMissingReason"`
	Destination           string        `json:"destination"`
	DestinationLat        *float64      `json:"destinationLat"`
	DestinationLng        *float64      `json:"destinationLng"`
	Fuel                  *domain.Fuel  `json:"fuel"`
	Fuels                 []domain.Fuel `json:"fuels"`
	Waypoint              string        `json:"waypoint"`
	Stops                 []string      `json:"stops"`
	DocNo                 string        `json:"docNo"`
	AccountTitle          string        `json:"accountTitle"`
	TripType              string        `json:"tripType"`
	ClientName            string        `json:"clientName"`
	TollCost              int           `json:"tollCost"`
	ParkingCost           int           `json:"parkingCost"`
	DailyAllowance        int           `json:"dailyAllowance"`
	HolidayPay            int           `json:"holidayPay"`
	EtcCost               int           `json:"etcCost"`
	ExpenseAccount        string        `json:"expenseAccount"`
	Memo                  string        `json:"memo"`
	// Purpose (방문 목적): kept when empty so a later step can fill it.
	Purpose string `json:"purpose"`
	// Optional (§8): default now; must be after startedAt (400 TIME_REVERSED).
	EndedAt *string `json:"endedAt"`
}

// endOnlyInput adds what only POST /api/trips/{id}/end takes.
type endOnlyInput struct {
	tripEndInput
	// FR-105: a corrected start value.
	StartOdo optInt `json:"startOdo"`
	// When given, must be the trip's driver (403 NOT_OWNER).
	EmployeeID *string `json:"employeeId"`
	// The arrival "where" step (only the fields sent change). Not in
	// tripEndInput: tripFullInput embeds the start input with the same names.
	tripWhereInput
}

// tripWhereInput is what the arrival "where" step and the organize list may
// correct besides the destination and stops (only the fields sent change).
type tripWhereInput struct {
	Origin      *string `json:"origin"`
	Usage       *string `json:"usage"`
	ProjectCode *string `json:"projectCode"`
	ProjectName *string `json:"projectName"`
}

// applyWhere validates and applies w to t and returns the changed field
// names for the edit history.
func applyWhere(t *domain.Trip, w tripWhereInput) ([]string, error) {
	var fields []string
	if w.Usage != nil {
		u := strings.TrimSpace(*w.Usage)
		if u != "general" && u != "commute" {
			return nil, badField("usage", "usage는 general 또는 commute")
		}
		if u != t.Usage {
			t.Usage = u
			fields = append(fields, "usage")
		}
	}
	if w.Origin != nil {
		if o := strings.TrimSpace(*w.Origin); o != t.Origin {
			t.Origin = o
			fields = append(fields, "origin")
		}
	}
	if w.ProjectCode != nil {
		if c := strings.TrimSpace(*w.ProjectCode); c != t.ProjectCode {
			t.ProjectCode = c
			t.ProjectName = strings.TrimSpace(deref(w.ProjectName))
			fields = append(fields, "project")
		}
	}
	return fields, nil
}

// FutureSlack: an edited time may be at most this far ahead of now.
const FutureSlack = 10 * time.Minute

// editedTime parses an optional client time (default now) normalized to KST.
func editedTime(field string, p *string, now time.Time) (time.Time, error) {
	if !nonEmpty(p) {
		return now, nil
	}
	t, ok := domain.ParseTime(*p)
	if !ok {
		return time.Time{}, badField(field, "%s 형식 오류(ISO 8601)", field)
	}
	if t.After(now.Add(FutureSlack)) {
		return time.Time{}, &apiError{status: http.StatusBadRequest, Code: "TIME_IN_FUTURE", Field: field, Message: "현재 시각보다 10분 넘게 뒤인 시각은 입력할 수 없습니다"}
	}
	return t.In(domain.KST), nil
}

type tripFullInput struct {
	tripStartInput
	tripEndInput
	// Route makes a personal-car trip from a route distance (FR-132,
	// POL-206, 09-api.md §16) instead of odometer values.
	Route *routeTripInput `json:"route"`
}

// routeTripInput is the route of a route-distance trip. routeId is
// optional; from, to and oneWayKm are what the trip keeps.
type routeTripInput struct {
	RouteID   *string `json:"routeId"`
	From      string  `json:"from"`
	To        string  `json:"to"`
	OneWayKm  *int    `json:"oneWayKm"`
	RoundTrip bool    `json:"roundTrip"`
}

const msgRouteNoOdo = "구간 거리로 기록하는 운행에는 누적 주행거리, 계기판 사진, 사유를 넣지 않습니다."

// routeNoOdo refuses an odometer value on a route-distance trip (POL-206).
func routeNoOdo(field string) *apiError {
	return &apiError{status: http.StatusBadRequest, Code: "ROUTE_NO_ODO", Field: field, Message: msgRouteNoOdo}
}

// buildRouteTrip validates a route-distance trip (POST /api/trips with
// route) and returns it unsaved, with the saved route it names (whose
// lastUsedAt the caller updates; nil without routeId). Personal cars only;
// odometer values, photos and reasons are refused, not ignored. The trip
// takes the road distance of the person's saved route with the same from
// and to (the named one, else one found by name) for ROUTE_FAR.
func buildRouteTrip(tx *store.Tx, wd *world, in tripFullInput, now time.Time) (*domain.Trip, *domain.PersonalRoute, error) {
	for _, f := range []struct {
		name string
		set  bool
	}{
		{"startOdo", in.StartOdo.Set}, {"endOdo", in.EndOdo != nil},
		{"startPhotoId", nonEmpty(in.StartPhotoID)}, {"endPhotoId", nonEmpty(in.EndPhotoID)},
		{"manualReason", strings.TrimSpace(in.ManualReason) != ""},
		{"endPhotoMissingReason", strings.TrimSpace(in.EndPhotoMissingReason) != ""},
	} {
		if f.set {
			return nil, nil, routeNoOdo(f.name)
		}
	}
	if !nonEmpty(in.VehicleID) {
		return nil, nil, badField("vehicleId", "vehicleId 필요")
	}
	if !nonEmpty(in.EmployeeID) {
		return nil, nil, badField("employeeId", "employeeId 필요")
	}
	v, ok := wd.vehicles[*in.VehicleID]
	if !ok || v.DeletedAt != nil {
		return nil, nil, badField("vehicleId", "차량 %s 없음", *in.VehicleID)
	}
	emp, ok := wd.employees[*in.EmployeeID]
	if !ok {
		return nil, nil, badField("employeeId", "사원 %s 없음", *in.EmployeeID)
	}
	if v.Kind != "personal" {
		return nil, nil, &apiError{status: http.StatusBadRequest, Code: "ROUTE_PERSONAL_ONLY", Field: "vehicleId", Message: "구간 거리는 개인차량 기록에만 쓸 수 있습니다. 내 개인차량을 골라 주세요."}
	}
	if v.OwnerEmployeeID != nil && *v.OwnerEmployeeID != emp.ID {
		return nil, nil, &apiError{status: http.StatusForbidden, Code: "PERSONAL_NOT_OWNER", Field: "vehicleId", Message: "다른 사람의 개인차량입니다. 내 차를 골라 주세요."}
	}
	usage := in.Usage
	if usage == "" {
		usage = "general"
	}
	if usage != "general" && usage != "commute" {
		return nil, nil, badField("usage", "usage는 general 또는 commute")
	}
	from, to, oneWay, err := checkRouteFields("route.", in.Route.From, in.Route.To, in.Route.OneWayKm)
	if err != nil {
		return nil, nil, err
	}
	if !nonEmpty(in.StartedAt) {
		return nil, nil, badField("startedAt", "출발 일시가 필요합니다")
	}
	if !nonEmpty(in.EndedAt) {
		return nil, nil, badField("endedAt", "도착 일시가 필요합니다")
	}
	startedAt, err := editedTime("startedAt", in.StartedAt, now)
	if err != nil {
		return nil, nil, err
	}
	endedAt, err := editedTime("endedAt", in.EndedAt, now)
	if err != nil {
		return nil, nil, err
	}
	startedAt, endedAt = startedAt.Truncate(time.Second), endedAt.Truncate(time.Second)
	if !endedAt.After(startedAt) {
		return nil, nil, &apiError{status: http.StatusBadRequest, Code: "TIME_REVERSED", Field: "endedAt", Message: "도착 시각이 출발 시각보다 늦어야 합니다"}
	}

	saved, err := tx.Routes(emp.ID)
	if err != nil {
		return nil, nil, err
	}
	var named, road *domain.PersonalRoute
	var routeID *string
	if nonEmpty(in.Route.RouteID) {
		id := strings.TrimSpace(*in.Route.RouteID)
		for i := range saved {
			if saved[i].ID == id {
				named = &saved[i]
			}
		}
		if named == nil {
			return nil, nil, badField("route.routeId", "구간 %s 없음", id)
		}
		routeID = &id
		if sameRoute(*named, from, to) {
			road = named
		}
	} else {
		for i := range saved {
			if sameRoute(saved[i], from, to) {
				road = &saved[i]
			}
		}
	}

	ended := domain.FormatTime(endedAt)
	if err := checkCoordVal("originLat", in.OriginLat, 90); err != nil {
		return nil, nil, err
	}
	if err := checkCoordVal("originLng", in.OriginLng, 180); err != nil {
		return nil, nil, err
	}

	t := &domain.Trip{
		VehicleID: v.ID, Kind: v.Kind, PlateNo: v.PlateNo, Model: v.Model,
		EmployeeID: emp.ID, EmployeeName: emp.Name, Department: emp.Department,
		ProjectCode: strings.TrimSpace(in.ProjectCode), Origin: from, Destination: to,
		StartedAt: domain.FormatTime(startedAt), EndedAt: &ended, Usage: usage,
		StartOdoSource: domain.SourceRoute, EndOdoSource: domain.SourceRoute,
		Route:  &domain.TripRoute{RouteID: routeID, OneWayKm: oneWay, RoundTrip: in.Route.RoundTrip},
		Checks: []domain.TripCheck{}, ReviewStatus: "unconfirmed", Status: domain.TripCompleted,
		Stops: []string{}, Fuels: []domain.Fuel{}, StartPhotoConditions: []string{},
		ReturnDate: startedAt.In(domain.KST).Format("2006-01-02"), ReturnDateHistory: []domain.ReturnDateChange{}, Edits: []domain.TripEdit{},
	}
	if t.ProjectName, err = projectNameOf(tx, t.ProjectCode, in.ProjectName); err != nil {
		return nil, nil, err
	}
	if road != nil && road.RoadKm != nil && *road.RoadKm > 0 {
		t.RouteKm, t.RouteProvider = copyFloat(road.RoadKm), road.RoadProvider
		t.OriginLat, t.OriginLng = copyFloat(road.FromLat), copyFloat(road.FromLng)
		t.DestinationLat, t.DestinationLng = copyFloat(road.ToLat), copyFloat(road.ToLng)
	}
	fuels, err := endExtras(tx, t, in.tripEndInput)
	if err != nil {
		return nil, nil, err
	}
	setEndExtras(t, in.tripEndInput, fuels)
	return t, named, nil
}

// projectNameOf is the name sent, else the stored project's name.
func projectNameOf(tx *store.Tx, code, name string) (string, error) {
	name = strings.TrimSpace(name)
	if name != "" || code == "" {
		return name, nil
	}
	p, err := tx.Project(code)
	if err != nil || p == nil {
		return "", err
	}
	return p.Name, nil
}

func copyFloat(p *float64) *float64 {
	if p == nil {
		return nil
	}
	return domain.Ptr(*p)
}

func photoURL(id string) *string { u := "/api/photos/" + id; return &u }

func nonEmpty(p *string) bool { return p != nil && strings.TrimSpace(*p) != "" }

// parseDay reads a YYYY-MM-DD field.
func parseDay(field, s string) (time.Time, error) {
	d, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(s), domain.KST)
	if err != nil {
		return time.Time{}, badField(field, "%s는 YYYY-MM-DD 형식", field)
	}
	return d, nil
}

func dayOf(t time.Time) time.Time {
	t = t.In(domain.KST)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, domain.KST)
}

// buildStart validates the start half and returns a new (unsaved) trip.
// oneShot: POST /api/trips (다녀온 기록) — no VEHICLE_IN_USE check, no
// automatic reservation, a carried start that the policy does not allow
// asks for the value (409 START_ODO_REQUIRED, POL-214).
func buildStart(tx *store.Tx, wd *world, in tripStartInput, now time.Time, oneShot bool) (*domain.Trip, *domain.Reservation, error) {
	if !nonEmpty(in.VehicleID) {
		return nil, nil, badField("vehicleId", "vehicleId 필요")
	}
	if !nonEmpty(in.EmployeeID) {
		return nil, nil, badField("employeeId", "employeeId 필요")
	}
	if in.StartOdo.Set && in.StartOdo.Val == nil {
		return nil, nil, badField("startOdo", "출발 누적 주행거리를 입력해 주세요")
	}
	if in.StartOdo.Val != nil && *in.StartOdo.Val < 0 {
		return nil, nil, badField("startOdo", "누적거리는 0 이상")
	}
	v, ok := wd.vehicles[*in.VehicleID]
	if !ok || v.DeletedAt != nil {
		return nil, nil, badField("vehicleId", "차량 %s 없음", *in.VehicleID)
	}
	emp, ok := wd.employees[*in.EmployeeID]
	if !ok {
		return nil, nil, badField("employeeId", "사원 %s 없음", *in.EmployeeID)
	}
	if v.Kind == "personal" && v.OwnerEmployeeID != nil && *v.OwnerEmployeeID != emp.ID {
		return nil, nil, &apiError{status: http.StatusForbidden, Code: "PERSONAL_NOT_OWNER", Field: "vehicleId", Message: "다른 사람의 개인차량입니다. 내 차를 골라 주세요."}
	}
	usage := in.Usage
	if usage == "" {
		usage = "general"
	}
	if usage != "general" && usage != "commute" {
		return nil, nil, badField("usage", "usage는 general 또는 commute")
	}
	startedAt, err := editedTime("startedAt", in.StartedAt, now)
	if err != nil {
		return nil, nil, err
	}
	if !oneShot {
		// Contract note 7: only the SAME person already driving is blocked.
		for _, t := range wd.trips {
			if t.EmployeeID == emp.ID && t.Open() {
				car := strings.TrimSpace(t.Model)
				if car == "" {
					car = t.PlateNo
				}
				return nil, nil, errf(http.StatusConflict, "VEHICLE_IN_USE", "이미 운행 중인 차량(%s)이 있습니다. 도착을 기록하거나 취소해 주세요.", car)
			}
		}
	}

	if err := checkCoordVal("originLat", in.OriginLat, 90); err != nil {
		return nil, nil, err
	}
	if err := checkCoordVal("originLng", in.OriginLng, 180); err != nil {
		return nil, nil, err
	}

	t := &domain.Trip{
		VehicleID: v.ID, Kind: v.Kind, PlateNo: v.PlateNo, Model: v.Model,
		EmployeeID: emp.ID, EmployeeName: emp.Name, Department: emp.Department,
		ProjectCode: strings.TrimSpace(in.ProjectCode), Origin: strings.TrimSpace(in.Origin),
		OriginLat: in.OriginLat, OriginLng: in.OriginLng,
		StartedAt:    domain.FormatTime(startedAt),
		ManualReason: strings.TrimSpace(in.ManualReason), Usage: usage,
		Checks: []domain.TripCheck{}, ReviewStatus: "unconfirmed", Status: domain.TripInUse,
		Stops: []string{}, Fuels: []domain.Fuel{}, StartPhotoConditions: []string{},
		ReturnDateHistory: []domain.ReturnDateChange{}, Edits: []domain.TripEdit{},
	}
	t.ProjectName = strings.TrimSpace(in.ProjectName)
	if t.ProjectName == "" && t.ProjectCode != "" {
		p, err := tx.Project(t.ProjectCode)
		if err != nil {
			return nil, nil, err
		}
		if p != nil {
			t.ProjectName = p.Name
		}
	}

	// POL-201 again, inside the save (POL-212). The policy and the
	// conditions are stored with the trip (DR-308, POL-208).
	check := wd.startCheck(v, emp.ID, startedAt)
	conds := check.codes()
	if v.Kind == "corporate" {
		t.StartPhotoPolicy, t.ConditionalHours = check.Policy, check.ConditionalHours
	}
	switch {
	case nonEmpty(in.StartPhotoID):
		ph, err := tx.Photo(*in.StartPhotoID)
		if err != nil {
			return nil, nil, err
		}
		if ph == nil {
			return nil, nil, badField("startPhotoId", "사진 %s 없음", *in.StartPhotoID)
		}
		t.StartPhotoURL, t.StartPhotoHash, t.StartPhotoTakenAt = photoURL(ph.ID), &ph.Hash, ph.TakenAt
		t.OdoAi.Start = ph.OdoAi
		val, reading := ph.OdoValue()
		if in.StartOdo.Val == nil && in.StartEntryMs != nil && reading != domain.ReadingPending {
			return nil, nil, badField("startOdo", "출발 누적 주행거리를 입력해 주세요")
		}
		t.StartReading = reading
		t.StartOdoSource = domain.SourcePhoto
		t.StartOdo = val // FR-106: the photo alone is enough
		if in.StartOdo.Val != nil {
			t.StartOdo = domain.Ptr(*in.StartOdo.Val)
		}
		if len(conds) == 0 && v.Kind == "corporate" {
			conds = []string{domain.ConditionUserOpened}
		}
	case in.StartOdo.Val != nil:
		if t.ManualReason == "" && !oneShot {
			return nil, nil, badField("manualReason", "출발 사진이 없으면 사유가 필요합니다")
		}
		t.StartOdo = domain.Ptr(*in.StartOdo.Val)
		t.StartOdoSource = domain.SourceManual
		if oneShot && t.ManualReason == "" && check.CarriedOdo != nil && check.PrevTrip == nil {
			// 다녀온 기록: the carried value, corrected (FR-105) or not.
			if *check.CarriedOdo == *in.StartOdo.Val && !check.PhotoRequired {
				t.StartOdoSource = domain.SourceCarried
			} else if *check.CarriedOdo != *in.StartOdo.Val {
				t.StartOdoCarried = domain.Ptr(*check.CarriedOdo)
			}
		}
	default:
		if t.ManualReason != "" || v.Kind != "corporate" {
			return nil, nil, badField("startOdo", "출발 누적 주행거리를 입력해 주세요")
		}
		open := check.PrevTrip != nil && check.PrevTrip.Open
		if oneShot && (open || check.PhotoRequired) {
			msg := msgQuickNeedsStart
			if open {
				msg = quickPrevOpenMessage(check.PrevTrip)
			}
			return nil, nil, &apiError{status: http.StatusConflict, Code: "START_ODO_REQUIRED", Field: "startOdo", Message: msg,
				PrevTrip: check.PrevTrip, Conditions: check.Conditions}
		}
		if open {
			return nil, nil, &apiError{status: http.StatusConflict, Code: "PREV_TRIP_OPEN", Message: prevOpenMessage(check.PrevTrip), PrevTrip: check.PrevTrip}
		}
		if check.PhotoRequired || check.CarriedOdo == nil {
			msg := msgNoHistory
			if len(check.Conditions) > 0 {
				msg = check.Conditions[0].Message
			}
			return nil, nil, &apiError{status: http.StatusConflict, Code: "START_PHOTO_REQUIRED", Message: msg, Conditions: check.Conditions}
		}
		t.StartOdo = domain.Ptr(*check.CarriedOdo)
		t.StartOdoSource = domain.SourceCarried
	}
	if v.Kind == "corporate" {
		t.StartPhotoConditions = conds
	}

	// Reservation: explicit id, or the driver's own active booking of this car
	// that covers now (from 1h before start until its end).
	var res *domain.Reservation
	if nonEmpty(in.ReservationID) {
		wantID := strings.TrimSpace(*in.ReservationID)
		for i := range wd.reservations {
			if wd.reservations[i].ID == wantID {
				r := wd.reservations[i]
				res = &r
				break
			}
		}
		if res == nil {
			return nil, nil, badField("reservationId", "선택한 예약을 찾을 수 없습니다")
		}
		if res.VehicleID != v.ID {
			return nil, nil, badField("reservationId", "다른 차량의 예약입니다")
		}
		if res.EmployeeID != emp.ID {
			return nil, nil, errf(http.StatusForbidden, "NOT_OWNER", "본인 예약만 사용할 수 있습니다")
		}
		if res.Status != "active" || res.TripID != nil {
			return nil, nil, badField("reservationId", "사용할 수 없는 예약 상태입니다")
		}
	} else if !oneShot {
		res = wd.ownReservation(v.ID, emp.ID, startedAt)
	}
	if res != nil {
		t.ReservationID = &res.ID
	}
	if t.Origin == "" {
		// The app sends "" when it had nothing to put in: the 출발지 this
		// car (else the company) starts from most (reservations carry none).
		t.Origin = wd.usualOrigin(v.ID)
	}

	// FR-121: the return day.
	t.ReturnDate = startedAt.Format("2006-01-02")
	if res != nil && !oneShot {
		if e, ok := domain.ParseTime(res.EndAt); ok && !dayOf(e).Before(dayOf(startedAt)) {
			t.ReturnDate = e.Format("2006-01-02")
		}
	}
	if nonEmpty(in.ReturnDate) {
		d, err := parseDay("returnDate", *in.ReturnDate)
		if err != nil {
			return nil, nil, err
		}
		if d.Before(dayOf(startedAt)) {
			return nil, nil, badField("returnDate", "돌아오는 날은 출발한 날보다 앞일 수 없습니다")
		}
		t.ReturnDate = d.Format("2006-01-02")
	}
	return t, res, nil
}

// correctStart sets a new start value (FR-105): a carried value keeps the
// first one and becomes "manual"; a photo value stays "photo" (AI_EDITED
// shows the difference). Reports whether the value changed.
func correctStart(t *domain.Trip, v int) bool {
	if t.StartOdo != nil && *t.StartOdo == v {
		return false
	}
	switch t.StartSource() {
	case domain.SourceCarried:
		if t.StartOdoCarried == nil && t.StartOdo != nil {
			t.StartOdoCarried = domain.Ptr(*t.StartOdo)
		}
		t.StartOdoSource = domain.SourceManual
	default:
		t.StartOdoSource = t.StartSource()
	}
	t.StartOdo = domain.Ptr(v)
	return true
}

// addEdit records who changed which fields after the start (POL-209).
func addEdit(t *domain.Trip, by, role string, now time.Time, fields ...string) {
	if len(fields) == 0 {
		return
	}
	t.Edits = append(t.Edits, domain.TripEdit{At: domain.FormatTime(now), EmployeeID: by, Role: role, Fields: fields})
}

// endBelowStartBlocked: a typed arrival below a start that was read or
// typed is refused (VAL-01); below a carried start it is saved and judged
// ODO_REVERSED (FR-105).
func endBelowStartBlocked(t *domain.Trip, end int) error {
	if t.StartOdo == nil || end >= *t.StartOdo || t.StartSource() == domain.SourceCarried {
		return nil
	}
	return &apiError{status: http.StatusBadRequest, Code: "ODO_NOT_INCREASING", Field: "endOdo",
		Message: "도착 " + itoa(end) + "km가 출발 " + itoa(*t.StartOdo) + "km보다 작습니다"}
}

// checkFuels validates fuel entries (receipt photo, card, liters → amount
// and card) and fills receiptUrl. field is the JSON path prefix.
func checkFuels(tx *store.Tx, fs []domain.Fuel, field func(i int) string) ([]domain.Fuel, error) {
	out := []domain.Fuel{}
	for i, f := range fs {
		if f.Liters == nil && f.Amount == nil && f.ReceiptURL == nil && !nonEmpty(f.ReceiptPhotoID) {
			continue
		}
		pre := field(i)
		if f.Liters != nil {
			if math.IsNaN(*f.Liters) || math.IsInf(*f.Liters, 0) || *f.Liters <= 0 || *f.Liters > 2000 {
				return nil, badField(pre+"liters", "주유량은 0보다 커야 합니다")
			}
		}
		if f.Amount != nil && *f.Amount < 0 {
			return nil, badField(pre+"amount", "주유 금액은 0 이상이어야 합니다")
		}
		if nonEmpty(f.ReceiptPhotoID) {
			ph, err := tx.Photo(*f.ReceiptPhotoID)
			if err != nil {
				return nil, err
			}
			if ph == nil {
				return nil, badField(pre+"receiptPhotoId", "사진 %s 없음", *f.ReceiptPhotoID)
			}
			f.ReceiptURL = photoURL(ph.ID)
			if f.AiLiters == nil && ph.ReceiptAiLiters != nil {
				f.AiLiters = domain.Ptr(*ph.ReceiptAiLiters)
			}
			if f.AiAmount == nil && ph.ReceiptAiAmount != nil {
				f.AiAmount = domain.Ptr(*ph.ReceiptAiAmount)
			}
		}
		if f.Card != "" && f.Card != "corporate" && f.Card != "personal" {
			return nil, badField(pre+"card", "card는 corporate 또는 personal")
		}
		if f.Liters != nil {
			if f.Amount == nil {
				return nil, badField(pre+"amount", "주유량이 있으면 금액이 필요합니다")
			}
			if f.Card == "" {
				return nil, badField(pre+"card", "주유량이 있으면 카드 구분이 필요합니다")
			}
		}
		if f.At != nil {
			at := strings.TrimSpace(*f.At)
			if at == "" {
				f.At = nil
			} else if t, ok := domain.ParseTime(at); ok {
				f.At = domain.Ptr(domain.FormatTime(t.In(domain.KST)))
			} else {
				return nil, badField(pre+"at", "주유 시각 형식이 맞지 않습니다")
			}
		}
		out = append(out, f)
	}
	return out, nil
}

func checkStops(stops []string) error {
	n := 0
	for _, s := range stops {
		if strings.TrimSpace(s) != "" {
			n++
		}
	}
	if n > domain.MaxStops {
		return &apiError{status: http.StatusBadRequest, Code: "STOPS_LIMIT", Field: "stops", Message: "들른 곳은 10곳까지 넣을 수 있습니다."}
	}
	return nil
}

// applyEnd validates the end half onto t (status becomes completed). The
// arrival value may be left out when a photo is given (FR-106): it comes
// from the reading, now or when it finishes (FR-109).
func applyEnd(tx *store.Tx, t *domain.Trip, in tripEndInput, endedAt time.Time) error {
	hasPhoto := nonEmpty(in.EndPhotoID)
	if in.EndOdo == nil && !hasPhoto {
		return badField("endOdo", "endOdo 필요")
	}
	if in.EndOdo != nil && *in.EndOdo < 0 {
		return badField("endOdo", "누적거리는 0 이상")
	}
	if err := checkCoordVal("destinationLat", in.DestinationLat, 90); err != nil {
		return err
	}
	if err := checkCoordVal("destinationLng", in.DestinationLng, 180); err != nil {
		return err
	}
	if in.EndOdo != nil {
		if err := endBelowStartBlocked(t, *in.EndOdo); err != nil {
			return err
		}
	}
	fuels, err := endExtras(tx, t, in)
	if err != nil {
		return err
	}
	endOdo := in.EndOdo
	if hasPhoto {
		ph, err := tx.Photo(*in.EndPhotoID)
		if err != nil {
			return err
		}
		if ph == nil {
			return badField("endPhotoId", "사진 %s 없음", *in.EndPhotoID)
		}
		if t.StartPhotoHash != nil && *t.StartPhotoHash == ph.Hash {
			return errf(http.StatusBadRequest, "SAME_PHOTO", "출발과 같은 사진입니다")
		}
		t.EndPhotoURL, t.EndPhotoHash, t.EndPhotoTakenAt = photoURL(ph.ID), &ph.Hash, ph.TakenAt
		t.OdoAi.End = ph.OdoAi
		val, reading := ph.OdoValue()
		t.EndReading = reading
		if endOdo == nil {
			endOdo = val
		} else {
			endOdo = domain.Ptr(*endOdo)
		}
	}
	endedAt = endedAt.Truncate(time.Second) // stored with second precision
	if !endedAt.After(domain.MustTime(t.StartedAt)) {
		return &apiError{status: http.StatusBadRequest, Code: "TIME_REVERSED", Field: "endedAt", Message: "도착 시각이 출발 시각보다 늦어야 합니다"}
	}
	ended := domain.FormatTime(endedAt)
	t.EndedAt = &ended
	t.EndOdo = endOdo
	t.EndOdoSource = domain.SourceManual
	if hasPhoto {
		t.EndOdoSource = domain.SourcePhoto
	}
	t.Destination = strings.TrimSpace(in.Destination)
	t.DestinationLat, t.DestinationLng = in.DestinationLat, in.DestinationLng
	t.EndPhotoMissingReason = ""
	if t.EndPhotoHash == nil {
		t.EndPhotoMissingReason = strings.TrimSpace(in.EndPhotoMissingReason)
	}
	setEndExtras(t, in, fuels)
	t.Status = domain.TripCompleted
	return nil
}

// endExtras checks what an arrival and a route-distance trip both take:
// the costs, the fuel entries and the stops. It returns the fuel list to
// store (the entries added while driving when none are sent, FR-123).
func endExtras(tx *store.Tx, t *domain.Trip, in tripEndInput) ([]domain.Fuel, error) {
	for f, n := range map[string]int{"tollCost": in.TollCost, "parkingCost": in.ParkingCost, "dailyAllowance": in.DailyAllowance, "holidayPay": in.HolidayPay, "etcCost": in.EtcCost} {
		if n < 0 {
			return nil, badField(f, "%s는 0 이상", f)
		}
	}
	var fuels []domain.Fuel
	switch {
	case in.Fuels != nil:
		fs, err := checkFuels(tx, in.Fuels, func(i int) string { return "fuels[" + itoa(i) + "]." })
		if err != nil {
			return nil, err
		}
		fuels = fs
	case in.Fuel != nil:
		fs, err := checkFuels(tx, []domain.Fuel{*in.Fuel}, func(int) string { return "fuel." })
		if err != nil {
			return nil, err
		}
		fuels = fs
	default:
		fuels = t.FuelList()
	}
	if in.Stops != nil {
		if err := checkStops(in.Stops); err != nil {
			return nil, err
		}
	}
	return fuels, nil
}

// setEndExtras stores the fuel entries, the stops (DR-303) and the
// document, expense and cost fields.
func setEndExtras(t *domain.Trip, in tripEndInput, fuels []domain.Fuel) {
	t.SetFuels(fuels)
	switch {
	case in.Stops != nil:
		t.SetStops(in.Stops)
	case strings.TrimSpace(in.Waypoint) != "":
		t.SetStops(domain.SplitStops(in.Waypoint))
		t.Waypoint = strings.TrimSpace(in.Waypoint) // keep the text as typed
	default:
		t.SetStops(t.StopList())
	}
	t.DocNo, t.AccountTitle = strings.TrimSpace(in.DocNo), strings.TrimSpace(in.AccountTitle)
	t.TripType, t.ClientName = strings.TrimSpace(in.TripType), strings.TrimSpace(in.ClientName)
	t.ExpenseAccount, t.Memo = strings.TrimSpace(in.ExpenseAccount), strings.TrimSpace(in.Memo)
	if p := strings.TrimSpace(in.Purpose); p != "" {
		t.Purpose = p
	}
	if t.AccountTitle == "" {
		t.AccountTitle = t.ExpenseAccount
	}
	t.TollCost, t.ParkingCost, t.DailyAllowance, t.HolidayPay, t.EtcCost = in.TollCost, in.ParkingCost, in.DailyAllowance, in.HolidayPay, in.EtcCost
}

// negativeOdo is the 400 for an odometer value below 0, on the field that
// has it (the start first); nil when both are fine or absent.
func negativeOdo(start, end *int) error {
	if start != nil && *start < 0 {
		return badField("startOdo", "누적거리는 0 이상")
	}
	if end != nil && *end < 0 {
		return badField("endOdo", "누적거리는 0 이상")
	}
	return nil
}

// markOrganized stamps the time a person finished a trip's record (DR-307).
func markOrganized(t *domain.Trip, now time.Time) {
	if t.Open() || t.Cancelled() || !rules.RecordFilled(*t) {
		t.OrganizeStatus = rules.OrganizeStatus(*t)
		return
	}
	if t.OrganizedAt == nil {
		t.OrganizedAt = domain.Ptr(domain.FormatTime(now))
	}
	t.OrganizeStatus = rules.OrganizeStatus(*t)
}

func setReservation(tx *store.Tx, wd *world, id *string, status string, tripID *string, now time.Time) error {
	if id == nil {
		return nil
	}
	for i := range wd.reservations {
		r := &wd.reservations[i]
		if r.ID != *id {
			continue
		}
		if r.Status == "cancelled" || r.Status == "cancelled_by_admin" {
			return nil
		}
		r.Status = status
		r.TripID = tripID
		r.UpdatedAt = domain.FormatTime(now)
		return tx.PutReservation(r)
	}
	return nil
}

// saveNew assigns an id, closes the previous trip when the start photo
// gives a value (POL-202, not for 다녀온 기록), judges, stores, and
// re-judges the neighbours.
func saveNew(tx *store.Tx, wd *world, t *domain.Trip, now time.Time, closePrev bool) error {
	id, err := tx.NextID("trips", "T")
	if err != nil {
		return err
	}
	t.ID = id
	wd.replaceTrip(*t)
	if closePrev {
		if err := wd.closePrevious(tx, t, now); err != nil {
			return err
		}
	}
	wd.judge(t, now)
	markOrganized(t, now)
	if err := tx.PutTrip(t); err != nil {
		return err
	}
	wd.replaceTrip(*t)
	return wd.rejudgeNext(tx, *t, now)
}

// closePrevious (POL-202, POL-211): a start photo value closes the car's
// running trip, or a trip that arrived without a value, when the value is
// not smaller and the start is later; otherwise the reason is kept on that
// trip (closeBlock). Nothing happens until the start value is known.
func (w *world) closePrevious(tx *store.Tx, t *domain.Trip, now time.Time) error {
	if t.StartPhotoHash == nil || t.StartOdo == nil || t.Cancelled() {
		return nil
	}
	tStart := domain.MustTime(t.StartedAt)
	hadPrevOpen := false
	for _, c := range t.StartPhotoConditions {
		if c == condPrevOpen {
			hadPrevOpen = true
			break
		}
	}
	var p *domain.Trip
	for i := range w.trips {
		o := &w.trips[i]
		if o.ID == t.ID || o.VehicleID != t.VehicleID || !o.Open() {
			continue
		}
		oStart := domain.MustTime(o.StartedAt)
		if !oStart.Before(tStart) && !(hadPrevOpen && domain.IDLess(o.ID, t.ID)) {
			continue
		}
		if p == nil || oStart.After(domain.MustTime(p.StartedAt)) {
			p = o
		}
	}
	if p == nil {
		if last := rules.PreviousTrip(*t, w.trips); last != nil && last.EndOdo == nil && last.EndReading != domain.ReadingPending {
			p = last
		}
	}
	if p == nil {
		return nil
	}
	pc := *p
	start := domain.MustTime(t.StartedAt)
	block := func(code string) {
		pc.CloseBlock = &domain.CloseBlock{TripID: t.ID, Code: code, StartOdo: *t.StartOdo, StartedAt: t.StartedAt}
	}
	switch {
	case pc.StartOdo != nil && *t.StartOdo < *pc.StartOdo:
		block(domain.CloseStartSmaller)
	case !start.After(domain.MustTime(pc.StartedAt)):
		block(domain.CloseStartNotLater)
	default:
		pc.EndOdo = domain.Ptr(*t.StartOdo)
		if pc.EndedAt == nil {
			pc.EndedAt = domain.Ptr(t.StartedAt)
		}
		pc.Status = domain.TripCompleted
		pc.EndOdoSource = domain.SourceNextStart
		pc.ClosedBy = &domain.TripClosure{EmployeeID: t.EmployeeID, EmployeeName: t.EmployeeName, At: domain.FormatTime(now), TripID: t.ID}
		pc.CloseBlock = nil
		if err := setReservation(tx, w, pc.ReservationID, "returned", &pc.ID, now); err != nil {
			return err
		}
	}
	w.judge(&pc, now)
	markOrganized(&pc, now) // closed with its destination already there: done (DR-307)
	reopenIfFlagged(&pc)
	if err := tx.PutTrip(&pc); err != nil {
		return err
	}
	w.replaceTrip(pc)
	return nil
}

func (s *Server) startTrip(w http.ResponseWriter, r *http.Request) error {
	var in tripStartInput
	if err := decode(r, &in); err != nil {
		return err
	}
	if in.EmployeeID != nil {
		s.ensureEmployee(r.Context(), *in.EmployeeID)
	}
	now := s.now()
	var out domain.Trip
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		t, res, err := buildStart(tx, wd, in, now, false)
		if err != nil {
			return err
		}
		if err := saveNew(tx, wd, t, now, true); err != nil {
			return err
		}
		if res != nil {
			if err := setReservation(tx, wd, &res.ID, "in_use", &t.ID, now); err != nil {
				return err
			}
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

func (s *Server) endTrip(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in endOnlyInput
	if err := decode(r, &in); err != nil {
		return err
	}
	if in.StartOdo.Set && in.StartOdo.Val == nil {
		return badField("startOdo", "출발 누적 주행거리를 입력해 주세요")
	}
	if in.StartOdo.Val != nil && *in.StartOdo.Val < 0 {
		return badField("startOdo", "누적거리는 0 이상")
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
		emp := deref(in.EmployeeID)
		if emp == "" {
			return badField("employeeId", "employeeId 필요")
		}
		if emp != t.EmployeeID {
			return errf(http.StatusForbidden, "NOT_OWNER", "본인 운행만 도착을 기록할 수 있습니다")
		}
		if t.Cancelled() {
			return badField("status", "취소된 운행입니다")
		}
		if t.EndedAt != nil {
			return badField("status", "이미 도착을 기록한 운행입니다")
		}
		endedAt, err := editedTime("endedAt", in.EndedAt, now)
		if err != nil {
			return err
		}
		if in.StartOdo.Val != nil && correctStart(t, *in.StartOdo.Val) {
			addEdit(t, t.EmployeeID, "driver", now, "startOdo")
		}
		if err := applyEnd(tx, t, in.tripEndInput, endedAt); err != nil {
			return err
		}
		if _, err := applyWhere(t, in.tripWhereInput); err != nil {
			return err
		}
		wd.judge(t, now)
		markOrganized(t, now)
		// A trip confirmed while still in use must be reviewed again if its
		// arrival raised anything.
		reopenIfFlagged(t)
		if err := tx.PutTrip(t); err != nil {
			return err
		}
		wd.replaceTrip(*t)
		if err := wd.rejudgeNext(tx, *t, now); err != nil {
			return err
		}
		if err := setReservation(tx, wd, t.ReservationID, "returned", &t.ID, now); err != nil {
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

// createTrip: POST /api/trips — 다녀온 기록 (FR-141, POL-214) and the
// older one-shot record. The previous trip is never closed.
func (s *Server) createTrip(w http.ResponseWriter, r *http.Request) error {
	var in tripFullInput
	if err := decode(r, &in); err != nil {
		return err
	}
	if in.EmployeeID != nil {
		s.ensureEmployee(r.Context(), *in.EmployeeID)
	}
	now := s.now()
	var out domain.Trip
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		if in.Route != nil {
			// 개인차량 구간 거리 (FR-132, POL-206): one trip per request.
			t, named, err := buildRouteTrip(tx, wd, in, now)
			if err != nil {
				return err
			}
			if err := saveNew(tx, wd, t, now, false); err != nil {
				return err
			}
			if named != nil {
				named.LastUsedAt = domain.Ptr(domain.FormatTime(now))
				if err := tx.PutRoute(named); err != nil {
					return err
				}
			}
			out = wd.tripView(*t, now)
			return nil
		}
		t, res, err := buildStart(tx, wd, in.tripStartInput, now, true)
		if err != nil {
			return err
		}
		endedAt, err := editedTime("endedAt", in.EndedAt, now)
		if err != nil {
			return err
		}
		if err := applyEnd(tx, t, in.tripEndInput, endedAt); err != nil {
			return err
		}
		if err := saveNew(tx, wd, t, now, false); err != nil {
			return err
		}
		if res != nil {
			if err := setReservation(tx, wd, &res.ID, "returned", &t.ID, now); err != nil {
				return err
			}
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

// cancelTrip: POST /api/trips/{id}/cancel {employeeId, reason} — not in the
// endpoint table; added for contract note 8 (취소 = status cancelled). A
// trip that closed an earlier one leaves it closed with
// CLOSING_TRIP_CANCELLED (POL-202).
func (s *Server) cancelTrip(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in struct {
		EmployeeID *string `json:"employeeId"`
		Reason     *string `json:"reason"`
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
		emp := deref(in.EmployeeID)
		if emp == "" {
			return badField("employeeId", "employeeId 필요")
		}
		if emp != t.EmployeeID {
			return errf(http.StatusForbidden, "NOT_OWNER", "본인 운행만 취소할 수 있습니다")
		}
		if t.Cancelled() {
			out = wd.tripView(*t, now)
			return nil
		}
		if t.EndedAt != nil {
			return badField("status", "도착을 기록한 운행은 취소할 수 없습니다")
		}
		t.Status = domain.TripCancelled
		t.CancelReason = deref(in.Reason)
		t.OrganizeStatus = ""
		if err := tx.PutTrip(t); err != nil {
			return err
		}
		wd.replaceTrip(*t)
		// The booking can be used again.
		if t.ReservationID != nil {
			if err := setReservation(tx, wd, t.ReservationID, "active", nil, now); err != nil {
				return err
			}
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

func (s *Server) listTrips(w http.ResponseWriter, r *http.Request) error {
	return s.queryTrips(w, r, "")
}

// GET /api/admin/trips — defaults kind to "corporate" (§3.1).
func (s *Server) listAdminTrips(w http.ResponseWriter, r *http.Request) error {
	return s.queryTrips(w, r, "corporate")
}

func (s *Server) queryTrips(w http.ResponseWriter, r *http.Request, defaultKind string) error {
	q := r.URL.Query()
	now := s.now()
	kind := strings.TrimSpace(q.Get("kind"))
	if kind == "" {
		kind = defaultKind
	}
	if kind != "" && kind != "corporate" && kind != "personal" {
		return badField("kind", "kind는 corporate 또는 personal")
	}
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
	if statuses["open"] {
		statuses[domain.TripInUse] = true
	}
	levels := splitList(q.Get("level"))
	reviews := splitList(q.Get("reviewStatus"))
	organize := splitList(q.Get("organizeStatus"))
	out := []domain.Trip{}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		for _, t := range wd.trips {
			tk := t.Kind
			if tk == "" {
				if veh, ok := wd.vehicles[t.VehicleID]; ok {
					tk = veh.Kind
				}
			}
			if kind != "" && tk != kind {
				continue
			}
			if v := q.Get("vehicleId"); v != "" && t.VehicleID != v {
				continue
			}
			if e := q.Get("employeeId"); e != "" && t.EmployeeID != e {
				continue
			}
			at := domain.MustTime(t.StartedAt)
			if (hasFrom && at.Before(from)) || (hasTo && at.After(to)) {
				continue
			}
			view := wd.tripView(t, now)
			if statuses != nil && !statuses[view.Status] {
				continue
			}
			if levels != nil && !levels[view.Level] {
				continue
			}
			if reviews != nil && !reviews[view.ReviewStatus] {
				continue
			}
			if organize != nil && !organize[view.OrganizeStatus] {
				continue
			}
			out = append(out, view)
		}
		return nil
	})
	if err != nil {
		return err
	}
	sortTripsDesc(out)
	writeJSON(w, http.StatusOK, out)
	return nil
}

type tripDetail struct {
	domain.Trip
	PrevEnd *prevEndView `json:"prevEnd"`
}

func (s *Server) getTrip(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	now := s.now()
	var out tripDetail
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
		out.Trip = wd.tripView(*t, now)
		out.PrevEnd = wd.prevEndOf(out.Trip)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// ---------- admin ----------

func (s *Server) patchTrip(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in struct {
		StartOdo   optInt  `json:"startOdo"`
		EndOdo     *int    `json:"endOdo"`
		StartedAt  *string `json:"startedAt"`
		EndedAt    *string `json:"endedAt"`
		EmployeeID string  `json:"employeeId"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	if in.StartOdo.Set && in.StartOdo.Val == nil {
		return badField("startOdo", "출발 누적 주행거리를 입력해 주세요")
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
		if t.Cancelled() {
			return badField("status", "취소된 운행입니다")
		}
		before := *t
		hasOdoInput := in.StartOdo.Val != nil || in.EndOdo != nil
		hasTimeInput := in.StartedAt != nil || in.EndedAt != nil
		if !hasOdoInput && !hasTimeInput {
			if t.IsRoute() {
				return routeNoOdo("startOdo")
			}
			return badField("startOdo", "startOdo 필요")
		}
		var fields []string
		if hasOdoInput {
			if in.StartOdo.Val == nil {
				return badField("startOdo", "startOdo 필요")
			}
			if err := negativeOdo(in.StartOdo.Val, in.EndOdo); err != nil {
				return err
			}
			if t.IsRoute() {
				return routeNoOdo("startOdo")
			}
			if t.EndedAt != nil && in.EndOdo == nil {
				return badField("endOdo", "도착한 운행은 endOdo가 필요합니다")
			}
			if t.EndedAt == nil && in.EndOdo != nil {
				return badField("endOdo", "운행 중인 운행은 endOdo를 정할 수 없습니다")
			}
			if correctStart(t, *in.StartOdo.Val) {
				fields = append(fields, "startOdo")
			}
			if !eqIntPtr(t.EndOdo, in.EndOdo) {
				fields = append(fields, "endOdo")
				if t.EndOdo == nil {
					t.EndOdoSource = domain.SourceAdmin
				}
			}
			if in.EndOdo != nil {
				t.EndOdo = domain.Ptr(*in.EndOdo)
			}
		}
		if hasTimeInput {
			timeFields, err := applyTripTimes(wd, t, in.StartedAt, in.EndedAt, now, false, false)
			if err != nil {
				return err
			}
			fields = append(fields, timeFields...)
		}
		addEdit(t, strings.TrimSpace(in.EmployeeID), "admin", now, fields...)
		// Re-judge everything; an admin edit needs a fresh review.
		wd.judge(t, now)
		t.ReviewStatus, t.ConfirmedBy, t.ConfirmedAt = "unconfirmed", nil, nil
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

func itoa(n int) string { return strconv.Itoa(n) }

func eqIntPtr(a, b *int) bool { return (a == nil && b == nil) || (a != nil && b != nil && *a == *b) }

// reopenIfFlagged clears a confirmation when the trip's checks now hold a
// check or mismatch (re-judged after the admin confirmed it).
func reopenIfFlagged(t *domain.Trip) {
	if t.ReviewStatus != "confirmed" {
		return
	}
	for _, c := range t.Checks {
		if c.Level == rules.LevelCheck || c.Level == rules.LevelMismatch {
			t.ReviewStatus, t.ConfirmedBy, t.ConfirmedAt = "unconfirmed", nil, nil
			return
		}
	}
}

// confirmable: only arrived (completed) trips can be confirmed; an in-use or
// cancelled trip has nothing final to review yet.
func confirmable(t *domain.Trip) bool {
	return t.Status == domain.TripCompleted && t.EndedAt != nil
}

func confirm(t *domain.Trip, by string, now time.Time) {
	t.ReviewStatus = "confirmed"
	t.ConfirmedBy = nil
	if by != "" {
		t.ConfirmedBy = &by
	}
	at := domain.FormatTime(now)
	t.ConfirmedAt = &at
}

func (s *Server) confirmTrip(w http.ResponseWriter, r *http.Request) error {
	return s.setReview(w, r, true)
}

func (s *Server) unconfirmTrip(w http.ResponseWriter, r *http.Request) error {
	return s.setReview(w, r, false)
}

func (s *Server) setReview(w http.ResponseWriter, r *http.Request, ok bool) error {
	id := r.PathValue("id")
	var in struct {
		EmployeeID string `json:"employeeId"`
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
		if t.Cancelled() {
			return badField("status", "취소된 운행입니다")
		}
		if ok {
			if !confirmable(t) {
				return errf(http.StatusConflict, "TRIP_NOT_COMPLETED", "도착을 기록한 운행만 확인 처리할 수 있습니다.")
			}
			confirm(t, strings.TrimSpace(in.EmployeeID), now)
		} else {
			t.ReviewStatus, t.ConfirmedBy, t.ConfirmedAt = "unconfirmed", nil, nil
		}
		if err := tx.PutTrip(t); err != nil {
			return err
		}
		wd.replaceTrip(*t)
		out = wd.tripView(*t, now)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) confirmBulk(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		IDs        []string `json:"ids"`
		EmployeeID string   `json:"employeeId"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	if len(in.IDs) == 0 {
		return badField("ids", "ids가 비어 있습니다")
	}
	now := s.now()
	out := []domain.Trip{}
	var skipped []string
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		var trips []*domain.Trip
		var missing []string
		for _, id := range in.IDs {
			t, err := tx.Trip(id)
			if err != nil {
				return err
			}
			if t == nil {
				missing = append(missing, id)
				continue
			}
			trips = append(trips, t)
		}
		if len(missing) > 0 {
			return badField("ids", "운행 없음: %s", strings.Join(missing, ", "))
		}
		for _, t := range trips {
			// In-use or cancelled trips are left as they are (listed in
			// X-Skipped-Ids); the rest are confirmed.
			if !confirmable(t) {
				skipped = append(skipped, t.ID)
				continue
			}
			confirm(t, strings.TrimSpace(in.EmployeeID), now)
			if err := tx.PutTrip(t); err != nil {
				return err
			}
			wd.replaceTrip(*t)
		}
		for _, t := range trips {
			out = append(out, wd.tripView(*t, now))
		}
		return nil
	})
	if err != nil {
		return err
	}
	// Body stays Trip[] (every requested trip, skipped ones unchanged);
	// skipped ids ride in a header so existing clients keep working.
	w.Header().Set("Access-Control-Expose-Headers", "X-Skipped-Ids")
	w.Header().Set("X-Skipped-Ids", strings.Join(skipped, ","))
	writeJSON(w, http.StatusOK, out)
	return nil
}
