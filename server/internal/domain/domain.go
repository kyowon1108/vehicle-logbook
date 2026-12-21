// Package domain holds the entities of docs/archive/hackathon/planning/api-contract.md §1.
// JSON field names follow fixtures/*.json.
package domain

import (
	"strconv"
	"strings"
	"time"
)

// KST is the only zone the API speaks (contract §0).
var KST = time.FixedZone("KST", 9*3600)

// TimeLayout is the response format: seconds + "+09:00".
const TimeLayout = "2006-01-02T15:04:05-07:00"

// FormatTime renders t in KST with seconds.
func FormatTime(t time.Time) string { return t.In(KST).Format(TimeLayout) }

// ParseTime accepts RFC 3339 (with "Z" or any offset, with or without
// fractional seconds) and a few looser forms; the result is in KST.
func ParseTime(s string) (time.Time, bool) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, false
	}
	for _, l := range []string{time.RFC3339Nano, time.RFC3339, "2006-01-02T15:04Z07:00"} {
		if t, err := time.Parse(l, s); err == nil {
			return t.In(KST), true
		}
	}
	// No offset → KST wall clock.
	for _, l := range []string{"2006-01-02T15:04:05", "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02 15:04", "2006:01:02 15:04:05"} {
		if t, err := time.ParseInLocation(l, s, KST); err == nil {
			return t, true
		}
	}
	return time.Time{}, false
}

// NormTime re-formats a time string to KST; unparsable → nil.
func NormTime(p *string) *string {
	if p == nil {
		return nil
	}
	t, ok := ParseTime(*p)
	if !ok {
		return nil
	}
	s := FormatTime(t)
	return &s
}

// MustTime parses a stored time (always valid KST) or returns zero.
func MustTime(s string) time.Time {
	t, _ := ParseTime(s)
	return t
}

type Employee struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Department     string `json:"department"`
	DepartmentPath string `json:"departmentPath"`
}

// Project is ProjectOption; plan dates and complete come from ERP search.
type Project struct {
	Code     string `json:"code"`
	Name     string `json:"name"`
	PlanFrom string `json:"planFrom"`
	PlanTo   string `json:"planTo"`
	Complete bool   `json:"complete"`
}

type ExpenseCategory struct {
	Account     string   `json:"account"`
	SubAccounts []string `json:"subAccounts"`
}

type Vehicle struct {
	ID              string  `json:"id"`
	PlateNo         string  `json:"plateNo"`
	Model           string  `json:"model"`
	Kind            string  `json:"kind"`     // corporate | personal
	Category        string  `json:"category"` // 승용 | SUV | 승합 | 화물 | 경차
	Status          string  `json:"status"`   // available | in_use | maintenance
	OwnerEmployeeID *string `json:"ownerEmployeeId"`
	LastOdo         *int    `json:"lastOdo"`
	LastDestination *string `json:"lastDestination"`
	// UsualOrigin is the 출발지 the app fills when the driver leaves it
	// empty: the one this car's trips started from most, else the company's
	// (computed for responses, never stored).
	UsualOrigin *string `json:"usualOrigin,omitempty"`
	DeletedAt   *string `json:"deletedAt"`
	// From the ERP vehicle master (null for cars ERP does not know).
	Manufacturer string  `json:"manufacturer"`
	VehicleType  string  `json:"vehicleType"`
	ErpNo        *int    `json:"erpNo"`
	ErpStatus    *string `json:"erpStatus"`
	// Fleet info (fleet-rules.md §1). Dates are YYYY-MM-DD.
	RegisteredAt    *string `json:"registeredAt"`
	Ownership       string  `json:"ownership"` // owned | lease | rent
	InspectionDueAt *string `json:"inspectionDueAt"`
	InsuranceDueAt  *string `json:"insuranceDueAt"`
	HarshUse        *bool   `json:"harshUse"` // nil in storage = true (default)
	Turbo           bool    `json:"turbo"`
	// MaintenanceUntil is the planned last day (YYYY-MM-DD) of a car in
	// maintenance (status "maintenance"); nil = unknown or not in maintenance.
	MaintenanceUntil *string `json:"maintenanceUntil"`
	// OpenTrip is computed for responses (never stored): the car's running
	// trip, for the picker's dimmed row (SEL-02, V2-35).
	OpenTrip *OpenTrip `json:"openTrip"`
	// LegalAlert is computed for responses (never stored): overdue or imminent
	// statutory inspection / mandatory insurance status on corporate vehicles.
	LegalAlert *VehicleLegalAlert `json:"legalAlert,omitempty"`
}

// VehicleLegalAlert summarizes the most urgent statutory inspection or
// mandatory insurance alert on a corporate vehicle.
type VehicleLegalAlert struct {
	Level   string `json:"level"`   // overdue | due
	Kind    string `json:"kind"`    // inspection | insurance
	Label   string `json:"label"`   // 정기검사 | 의무보험
	Date    string `json:"date"`    // YYYY-MM-DD
	Expired bool   `json:"expired"` // true when past due date
}

// OpenTrip describes a trip someone has not closed: a running one, or one
// that arrived without an end value (POL-211; Open false).
type OpenTrip struct {
	TripID           string `json:"tripId"`
	EmployeeID       string `json:"employeeId"`
	EmployeeName     string `json:"employeeName"`
	StartedAt        string `json:"startedAt"`
	StartOdo         *int   `json:"startOdo"`
	ReturnDate       string `json:"returnDate"`
	ReturnDatePassed bool   `json:"returnDatePassed"`
	Open             bool   `json:"open"`
}

// Harsh reports harshUse with its default (true).
func (v *Vehicle) Harsh() bool { return v.HarshUse == nil || *v.HarshUse }

// MaintenanceRecord is one service entry (fleet-rules.md §4).
type MaintenanceRecord struct {
	ID        string  `json:"id"`
	VehicleID string  `json:"vehicleId"`
	Date      string  `json:"date"` // YYYY-MM-DD
	Odo       *int    `json:"odo"`
	Item      string  `json:"item"`
	Cost      int     `json:"cost"`
	Vendor    string  `json:"vendor"`
	Memo      string  `json:"memo"`
	CreatedBy *string `json:"createdBy"`
	CreatedAt string  `json:"createdAt"`
	// NextDueAt (정기검사·보험 갱신 only) is the next expiry the record sets
	// (YYYY-MM-DD); saving it also moves the vehicle's inspectionDueAt /
	// insuranceDueAt. PrevDueAt keeps the vehicle's date before, so deleting
	// the record can put it back.
	NextDueAt *string `json:"nextDueAt,omitempty"`
	PrevDueAt *string `json:"prevDueAt,omitempty"`
}

// Selectable reports whether drivers may pick the car (ERP status "운행 중").
func (v *Vehicle) Selectable() bool { return v.ErpStatus == nil || *v.ErpStatus == "운행 중" }

type OdoAi struct {
	Value       *int   `json:"value"`
	Confidence  string `json:"confidence"`  // high | medium | low
	DisplayRead string `json:"displayRead"` // ODO | TRIP | RANGE | OTHER | NONE
	RawText     string `json:"rawText"`
	// Box is where the model saw the ODO digits: [x0, y0, x1, y1] as
	// fractions (0–1) of the photo's width/height as uploaded. nil = unknown.
	Box *[4]float64 `json:"box"`
}

type OdoAiPair struct {
	Start *OdoAi `json:"start"`
	End   *OdoAi `json:"end"`
}

type Fuel struct {
	// At is when the driver fuelled (RFC 3339, KST); nil = not given.
	At         *string  `json:"at"`
	Liters     *float64 `json:"liters"`
	Amount     *int     `json:"amount"`
	Card       string   `json:"card"` // corporate | personal
	ReceiptURL *string  `json:"receiptUrl"`
	// Photo uploaded with POST /api/photos (side=receipt); receiptUrl follows it.
	ReceiptPhotoID *string `json:"receiptPhotoId"`
	// First values the AI read from the receipt (before the driver's edits),
	// kept to measure accuracy like odoAi. null = not read.
	AiLiters *float64 `json:"aiLiters,omitempty"`
	AiAmount *int     `json:"aiAmount,omitempty"`
}

type TripCheck struct {
	Code   string `json:"code"`
	Level  string `json:"level"` // mismatch | check | info
	Reason string `json:"reason"`
}

type Trip struct {
	ID             string   `json:"id"`
	VehicleID      string   `json:"vehicleId"`
	Kind           string   `json:"kind"`
	PlateNo        string   `json:"plateNo"`
	Model          string   `json:"model"`
	EmployeeID     string   `json:"employeeId"`
	EmployeeName   string   `json:"employeeName"`
	Department     string   `json:"department"`
	ProjectCode    string   `json:"projectCode"`
	ProjectName    string   `json:"projectName"`
	Origin         string   `json:"origin"`
	Destination    string   `json:"destination"`
	OriginLat      *float64 `json:"originLat"`
	OriginLng      *float64 `json:"originLng"`
	DestinationLat *float64 `json:"destinationLat"`
	DestinationLng *float64 `json:"destinationLng"`
	// Road shortest distance origin→destination (geo package, filled after
	// save). null = not looked up / no coordinates.
	RouteKm           *float64 `json:"routeKm"`
	RouteMinutes      *int     `json:"routeMinutes"`
	RouteProvider     string   `json:"routeProvider"` // kakao | osrm | ""
	StartedAt         string   `json:"startedAt"`
	EndedAt           *string  `json:"endedAt"`
	StartPhotoURL     *string  `json:"startPhotoUrl"`
	EndPhotoURL       *string  `json:"endPhotoUrl"`
	StartPhotoHash    *string  `json:"startPhotoHash"`
	EndPhotoHash      *string  `json:"endPhotoHash"`
	StartPhotoTakenAt *string  `json:"startPhotoTakenAt"`
	EndPhotoTakenAt   *string  `json:"endPhotoTakenAt"`
	// StartOdo is nil when the trip started from a photo whose reading has
	// not finished or failed (DR-301); older documents always have a value.
	StartOdo              *int      `json:"startOdo"`
	EndOdo                *int      `json:"endOdo"`
	DistanceKm            *int      `json:"distanceKm"`
	OdoAi                 OdoAiPair `json:"odoAi"`
	UserEdited            bool      `json:"userEdited"`
	ManualReason          string    `json:"manualReason"`
	EndPhotoMissingReason string    `json:"endPhotoMissingReason"`
	Usage                 string    `json:"usage"`
	Fuel                  *Fuel     `json:"fuel"`
	Waypoint              string    `json:"waypoint"`
	DocNo                 string    `json:"docNo"`
	AccountTitle          string    `json:"accountTitle"`
	ExpenseAccount        string    `json:"expenseAccount"`
	Memo                  string    `json:"memo"`
	// Purpose is the visit purpose (방문 목적) entered at arrival or when
	// tidying a record. Older trips have none; screens fall back to Memo.
	Purpose        string      `json:"purpose"`
	TripType       string      `json:"tripType"`
	ClientName     string      `json:"clientName"`
	TollCost       int         `json:"tollCost"`
	ParkingCost    int         `json:"parkingCost"`
	DailyAllowance int         `json:"dailyAllowance"`
	HolidayPay     int         `json:"holidayPay"`
	EtcCost        int         `json:"etcCost"`
	Checks         []TripCheck `json:"checks"`
	Level          string      `json:"level"`
	ReviewStatus   string      `json:"reviewStatus"`
	ConfirmedBy    *string     `json:"confirmedBy"`
	ConfirmedAt    *string     `json:"confirmedAt"`
	ReservationID  *string     `json:"reservationId"`
	Status         string      `json:"status"` // in_use | completed | cancelled
	CancelReason   string      `json:"cancelReason"`

	// ---- v2 (docs/plan/09-api.md §2). Absent in older documents: read them
	// through the helper methods below, which derive the old meaning. ----

	// DR-301: carried | photo | manual | route. StartOdoCarried keeps the
	// first carried value once it was corrected (FR-105).
	StartOdoSource  string `json:"startOdoSource"`
	StartOdoCarried *int   `json:"startOdoCarried"`
	// DR-302: photo | manual | next_start | admin ("" before arrival).
	EndOdoSource string       `json:"endOdoSource"`
	ClosedBy     *TripClosure `json:"closedBy"`
	CloseBlock   *CloseBlock  `json:"closeBlock"`
	Objection    *Objection   `json:"objection"`
	// SupplementedAt: the previous user filled a trip closed by the next
	// start value (FR-112).
	SupplementedAt *string `json:"supplementedAt"`
	// NeedsSupplement is computed for responses (closed by next start, not
	// yet supplemented by its driver).
	NeedsSupplement bool `json:"needsSupplement"`
	// Reading state of each photo as applied to this trip: "" (no photo),
	// pending, done, failed (FR-109).
	StartReading string `json:"startReading"`
	EndReading   string `json:"endReading"`
	// DR-303: places visited in order (the final destination stays in
	// Destination), fuel entries in order, the planned return day.
	Stops             []string           `json:"stops"`
	Fuels             []Fuel             `json:"fuels"`
	ReturnDate        string             `json:"returnDate"`
	ReturnDateHistory []ReturnDateChange `json:"returnDateHistory"`
	// DR-307: in_use | pending | done ("" for a cancelled trip).
	OrganizeStatus string  `json:"organizeStatus"`
	OrganizedAt    *string `json:"organizedAt"`
	// DR-308: the start photo policy when the trip started.
	StartPhotoPolicy     string   `json:"startPhotoPolicy"`
	StartPhotoConditions []string `json:"startPhotoConditions"`
	ConditionalHours     int      `json:"conditionalHours"`
	// POL-209: who changed what after the start.
	Edits []TripEdit `json:"edits"`
	// Route is set on a personal-car trip entered as a route distance
	// (FR-132, POL-206): no odometer values, startOdoSource/endOdoSource
	// "route", distanceKm = oneWayKm × (2 when roundTrip). Absent otherwise.
	Route *TripRoute `json:"route,omitempty"`
	// SuggestedDestination is computed for responses when a trip started from a
	// reservation still has an empty destination (S7, never stored).
	SuggestedDestination string `json:"suggestedDestination,omitempty"`
	// UsualDistanceKm is the rounded median distance of recent same-destination
	// single-day corporate trips when at least three exist (S1, never stored).
	UsualDistanceKm *int `json:"usualDistanceKm,omitempty"`
	// Computed for responses (never stored).
	ReasonWord string `json:"reasonWord"`
	ReasonMore int    `json:"reasonMore"`
}

// TripRoute is the route a route-distance trip was made from (POL-206).
// RouteID is the saved route the screen picked (nil when sent without one).
type TripRoute struct {
	RouteID   *string `json:"routeId"`
	OneWayKm  int     `json:"oneWayKm"`
	RoundTrip bool    `json:"roundTrip"`
}

// IsRoute reports a trip entered as a route distance (POL-206). It has no
// odometer values and takes no part in another trip's continuity checks.
func (t *Trip) IsRoute() bool { return t.Route != nil || t.StartOdoSource == SourceRoute }

// RouteDistance is the distance of a route-distance trip: one way, twice
// for a round trip. nil for other trips.
func (t *Trip) RouteDistance() *int {
	if t.Route == nil {
		return nil
	}
	d := t.Route.OneWayKm
	if t.Route.RoundTrip {
		d *= 2
	}
	return &d
}

// PersonalRoute is one saved route of a person (FR-131, DR-306). Stored per
// employee; a trip keeps its own copy of the distance (TripRoute), so
// changing or deleting the route leaves earlier trips as they are.
type PersonalRoute struct {
	ID         string `json:"id"`
	EmployeeID string `json:"employeeId"`
	From       string `json:"from"`
	To         string `json:"to"`
	OneWayKm   int    `json:"oneWayKm"`
	// Optional coordinates the screen sent; the road distance is looked up
	// only with all four (FR-134).
	FromLat *float64 `json:"fromLat"`
	FromLng *float64 `json:"fromLng"`
	ToLat   *float64 `json:"toLat"`
	ToLng   *float64 `json:"toLng"`
	// RoadKm is the one-way road distance looked up when the route was
	// saved; nil when there was nothing to look up with or the lookup failed.
	RoadKm       *float64 `json:"roadKm"`
	RoadProvider string   `json:"roadProvider"`
	LastUsedAt   *string  `json:"lastUsedAt"`
	CreatedAt    string   `json:"createdAt"`
	UpdatedAt    string   `json:"updatedAt"`
}

// TripClosure records who closed a trip that had no arrival (DR-302).
type TripClosure struct {
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	At           string `json:"at"`
	Reason       string `json:"reason"`
	TripID       string `json:"tripId"` // the next trip (next_start only)
}

// CloseBlock records a later trip that tried and failed to close this one
// (POL-202): start_smaller (V2-07) or start_not_later (V2-39).
type CloseBlock struct {
	TripID    string `json:"tripId"`
	Code      string `json:"code"`
	StartOdo  int    `json:"startOdo"`
	StartedAt string `json:"startedAt"`
}

const (
	CloseStartSmaller   = "start_smaller"
	CloseStartNotLater  = "start_not_later"
	SourceCarried       = "carried"
	SourcePhoto         = "photo"
	SourceManual        = "manual"
	SourceRoute         = "route"
	SourceNextStart     = "next_start"
	SourceAdmin         = "admin"
	ReadingPending      = "pending"
	ReadingDone         = "done"
	ReadingFailed       = "failed"
	OrganizeInUse       = "in_use"
	OrganizePending     = "pending"
	OrganizeDone        = "done"
	PolicyAlways        = "always"
	PolicyConditional   = "conditional"
	PolicyMinimal       = "minimal"
	ConditionUserOpened = "user_opened"
	// MaxStops: places a trip can list (FR-122).
	MaxStops = 10
)

// Objection is the previous user's note that the closing value is wrong.
type Objection struct {
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	Reason       string `json:"reason"`
	At           string `json:"at"`
}

type ReturnDateChange struct {
	From       string `json:"from"`
	To         string `json:"to"`
	At         string `json:"at"`
	EmployeeID string `json:"employeeId"`
}

type TripEdit struct {
	At         string   `json:"at"`
	EmployeeID string   `json:"employeeId"`
	Role       string   `json:"role"` // driver | admin
	Fields     []string `json:"fields"`
}

// StartSource is StartOdoSource, or for older documents "photo" when there
// is a start photo and "manual" otherwise (NFR-402).
func (t *Trip) StartSource() string {
	if t.StartOdoSource != "" {
		return t.StartOdoSource
	}
	if t.StartPhotoHash != nil && *t.StartPhotoHash != "" {
		return SourcePhoto
	}
	return SourceManual
}

// EndSource is EndOdoSource, or for older documents derived from the photo.
func (t *Trip) EndSource() string {
	if t.EndOdoSource != "" || t.EndOdo == nil {
		return t.EndOdoSource
	}
	if t.EndPhotoHash != nil && *t.EndPhotoHash != "" {
		return SourcePhoto
	}
	return SourceManual
}

// Policy is the stored start photo policy; older documents read "always".
func (t *Trip) Policy() string {
	if t.StartPhotoPolicy == "" {
		return PolicyAlways
	}
	return t.StartPhotoPolicy
}

// PhotoWasRequired reports whether the start policy asked for a photo
// (POL-208): "always", or any condition other than the user's own choice.
func (t *Trip) PhotoWasRequired() bool {
	if t.Policy() == PolicyAlways {
		return true
	}
	for _, c := range t.StartPhotoConditions {
		if c != ConditionUserOpened {
			return true
		}
	}
	return false
}

// StopList is Stops, or for older documents the waypoint split on "," and
// "→" (NFR-402).
func (t *Trip) StopList() []string {
	if t.Stops != nil {
		return t.Stops
	}
	return SplitStops(t.Waypoint)
}

// SplitStops cuts a free-text waypoint into places.
func SplitStops(s string) []string {
	out := []string{}
	for _, p := range strings.FieldsFunc(s, func(r rune) bool { return r == ',' || r == '→' }) {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// FuelList is Fuels, or the single legacy fuel entry.
func (t *Trip) FuelList() []Fuel {
	if t.Fuels != nil {
		return t.Fuels
	}
	if t.Fuel != nil {
		return []Fuel{*t.Fuel}
	}
	return []Fuel{}
}

// SetStops stores the list and the legacy waypoint text (DR-303).
func (t *Trip) SetStops(stops []string) {
	clean := []string{}
	for _, s := range stops {
		if s = strings.TrimSpace(s); s != "" {
			clean = append(clean, s)
		}
	}
	t.Stops = clean
	t.Waypoint = strings.Join(clean, ", ")
}

// SetFuels stores the list and the legacy single entry: liters and amounts
// summed, card and receipt of the first entry (DR-303).
func (t *Trip) SetFuels(fs []Fuel) {
	if fs == nil {
		fs = []Fuel{}
	}
	t.Fuels = fs
	t.Fuel = SumFuel(fs)
}

// SumFuel is the legacy one-entry view of a fuel list (nil when empty).
func SumFuel(fs []Fuel) *Fuel {
	if len(fs) == 0 {
		return nil
	}
	sum := fs[0]
	if len(fs) == 1 {
		return &sum
	}
	var liters float64
	var amount int
	hasL, hasA := false, false
	for _, f := range fs {
		if f.Liters != nil {
			liters += *f.Liters
			hasL = true
		}
		if f.Amount != nil {
			amount += *f.Amount
			hasA = true
		}
	}
	sum.Liters, sum.Amount = nil, nil
	if hasL {
		sum.Liters = Ptr(float64(int(liters*100+0.5)) / 100)
	}
	if hasA {
		sum.Amount = Ptr(amount)
	}
	sum.AiLiters, sum.AiAmount = nil, nil
	return &sum
}

const (
	TripInUse     = "in_use"
	TripCompleted = "completed"
	TripCancelled = "cancelled"
)

// Open reports whether the trip is still running (no arrival, not cancelled).
func (t *Trip) Open() bool { return t.EndedAt == nil && t.Status != TripCancelled }

// NormPhotos turns empty photo url/hash strings into nil ("" = no photo).
func (t *Trip) NormPhotos() {
	for _, p := range []**string{&t.StartPhotoURL, &t.StartPhotoHash, &t.EndPhotoURL, &t.EndPhotoHash} {
		if *p != nil && **p == "" {
			*p = nil
		}
	}
}

// Cancelled reports whether the trip was cancelled after start.
func (t *Trip) Cancelled() bool { return t.Status == TripCancelled }

type Reservation struct {
	ID           string `json:"id"`
	VehicleID    string `json:"vehicleId"`
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	PlateNo      string `json:"plateNo"`
	Model        string `json:"model"`
	Department   string `json:"department"`
	StartAt      string `json:"startAt"`
	EndAt        string `json:"endAt"`
	Destination  string `json:"destination"`
	Usage        string `json:"usage"`
	ProjectCode  string `json:"projectCode"`
	ProjectName  string `json:"projectName"`
	// Purpose is the visit purpose (방문 목적) typed when booking; the driver's
	// arrival step uses it as the default.
	Purpose      string  `json:"purpose"`
	Status       string  `json:"status"`
	TripID       *string `json:"tripId"`
	CancelReason *string `json:"cancelReason"`
	UpdatedAt    string  `json:"updatedAt"`
	// BlockedBy is computed for responses (never stored): populated on active
	// reservations when the vehicle is still held by a prior driver's unreturned
	// open trip past its planned return time.
	BlockedBy *ReservationBlocker `json:"blockedBy,omitempty"`
}

// ReservationBlocker describes a prior driver's unreturned open trip currently
// tying up a reserved vehicle.
type ReservationBlocker struct {
	TripID       string `json:"tripId"`
	EmployeeID   string `json:"employeeId"`
	EmployeeName string `json:"employeeName"`
	Department   string `json:"department"`
	StartedAt    string `json:"startedAt"`
	PlannedEndAt string `json:"plannedEndAt"`
	Overdue      bool   `json:"overdue"`
	LateMinutes  int    `json:"lateMinutes"`
}

// Blocking reports whether the reservation takes part in overlap checks.
func (r *Reservation) Blocking() bool { return r.Status == "active" || r.Status == "in_use" }

type ReservationConflict struct {
	Reservation      Reservation `json:"reservation"`
	SuggestedStartAt *string     `json:"suggestedStartAt"`
	SuggestedEndAt   *string     `json:"suggestedEndAt"`
}

type AdminSettings struct {
	FuelRatePerKm int `json:"fuelRatePerKm"`
	// LongTripKm mirrors LongTripDailyKm (kept for the hackathon screen).
	LongTripKm int `json:"longTripKm"`
	// DR-309 (FR-114, POL-204, POL-210).
	StartPhotoPolicy string `json:"startPhotoPolicy"` // always | conditional | minimal
	ConditionalHours int    `json:"conditionalHours"`
	LongTripDailyKm  int    `json:"longTripDailyKm"`
	OrganizeDays     int    `json:"organizeDays"`
}

// DefaultSettings: 190원/km (과제 안내), 하루 장거리 700km, 출발 사진 항상,
// 조건부 12시간, 정리 기한 3일.
var DefaultSettings = AdminSettings{FuelRatePerKm: 190, LongTripKm: 700,
	StartPhotoPolicy: PolicyAlways, ConditionalHours: 12, LongTripDailyKm: 700, OrganizeDays: 3}

// WithDefaults fills fields missing from settings stored before v2.
func (s AdminSettings) WithDefaults() AdminSettings {
	d := DefaultSettings
	if s.FuelRatePerKm <= 0 {
		s.FuelRatePerKm = d.FuelRatePerKm
	}
	if s.LongTripDailyKm <= 0 {
		s.LongTripDailyKm = s.LongTripKm
	}
	if s.LongTripDailyKm <= 0 {
		s.LongTripDailyKm = d.LongTripDailyKm
	}
	s.LongTripKm = s.LongTripDailyKm
	switch s.StartPhotoPolicy {
	case PolicyAlways, PolicyConditional, PolicyMinimal:
	default:
		s.StartPhotoPolicy = d.StartPhotoPolicy
	}
	if s.ConditionalHours <= 0 {
		s.ConditionalHours = d.ConditionalHours
	}
	if s.OrganizeDays <= 0 {
		s.OrganizeDays = d.OrganizeDays
	}
	return s
}

// Photo is a stored original upload plus its extraction result.
type Photo struct {
	ID           string  `json:"id"`
	Hash         string  `json:"hash"`
	Path         string  `json:"path"` // relative to UPLOAD_DIR
	ContentType  string  `json:"contentType"`
	TakenAt      *string `json:"takenAt"`
	VehicleID    string  `json:"vehicleId"`
	Side         string  `json:"side"`
	OdoAi        *OdoAi  `json:"odoAi"`
	RetakeReason string  `json:"retakeReason"`
	CreatedAt    string  `json:"createdAt"`
	// ReadStatus: pending | done | failed | cancelled | skipped (NFR-407).
	// Older photos have none: done when OdoAi is set, failed otherwise.
	ReadStatus      string        `json:"readStatus,omitempty"`
	ReadError       *ExtractError `json:"readError,omitempty"`
	ReceiptAiLiters *float64      `json:"receiptAiLiters,omitempty"`
	ReceiptAiAmount *int          `json:"receiptAiAmount,omitempty"`
}

const (
	PhotoPending   = "pending"
	PhotoDone      = "done"
	PhotoFailed    = "failed"
	PhotoCancelled = "cancelled"
	PhotoSkipped   = "skipped"
)

// Status is ReadStatus with the older-photo default.
func (p *Photo) Status() string {
	if p.ReadStatus != "" {
		return p.ReadStatus
	}
	if p.OdoAi != nil {
		return PhotoDone
	}
	return PhotoFailed
}

// OdoValue is what a finished reading gives a trip: the cumulative odometer,
// or nil with "failed" when the photo showed something else (TRIP, RANGE,
// NONE), had no number, or the reading failed. A reading still running
// gives nil with "pending".
func (p *Photo) OdoValue() (*int, string) {
	switch p.Status() {
	case PhotoPending:
		return nil, ReadingPending
	case PhotoDone:
		if p.OdoAi != nil && p.OdoAi.Value != nil && *p.OdoAi.Value > 0 && OdoDisplayGivesValue(p.OdoAi.DisplayRead) {
			return Ptr(*p.OdoAi.Value), ReadingDone
		}
	}
	return nil, ReadingFailed
}

// OdoDisplayGivesValue: an odometer reading of this display gives the trip
// its value. The trip meter (TRIP), the range (RANGE) and no display (NONE)
// give none, even with a number.
func OdoDisplayGivesValue(display string) bool {
	switch display {
	case "TRIP", "RANGE", "NONE":
		return false
	}
	return true
}

type OdoExtract struct {
	PhotoID         string  `json:"photoId"`
	PhotoHash       string  `json:"photoHash"`
	DuplicateTripID *string `json:"duplicateTripId"`
	TakenAt         *string `json:"takenAt"`
	OdoAi           OdoAi   `json:"odoAi"`
	RetakeReason    string  `json:"retakeReason"`
	// Set when the model call failed (AI_FAILED / AI_TIMEOUT). The photo is
	// still stored under PhotoID; the value is typed by hand.
	ExtractError *ExtractError `json:"extractError,omitempty"`
}

type ExtractError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func Ptr[T any](v T) *T { return &v }

// IDLess orders ids made by store.NextID (a prefix and a number, T01…T99,
// T100) by their number, so T99 comes before T100; ids of any other shape,
// or with different prefixes, compare as text.
func IDLess(a, b string) bool {
	pa, na, oka := splitID(a)
	pb, nb, okb := splitID(b)
	if oka && okb && pa == pb && na != nb {
		return na < nb
	}
	return a < b
}

func splitID(id string) (prefix string, n int, ok bool) {
	i := len(id)
	for i > 0 && id[i-1] >= '0' && id[i-1] <= '9' {
		i--
	}
	if i == len(id) {
		return id, 0, false
	}
	n, err := strconv.Atoi(id[i:])
	if err != nil {
		return id, 0, false
	}
	return id[:i], n, true
}

// RecordRequest asks a driver to fill or verify one or more trips (S3).
// One request groups the chosen trips of a single employee and closes
// automatically once every item's condition is resolved.
const (
	RequestArrivalMissing   = "arrival_missing"
	RequestDestinationEmpty = "destination_empty"
	RequestSupplement       = "supplement"
	RequestOrganizeOverdue  = "organize_overdue"
	RequestMismatch         = "mismatch"
	// RequestReservationCheck asks the booker of a reservation that has not
	// started to confirm it (start the trip or cancel). Item has ReservationID
	// and no TripID.
	RequestReservationCheck = "reservation_check"
	// RequestGapFill asks someone to record the trip that drove an
	// unrecorded odometer gap between two trips of one car. Item has no
	// TripID; VehicleID, AfterTripID and BeforeTripID name the gap.
	RequestGapFill = "gap_fill"
)

// Request item states (computed for responses): the person in charge asked,
// the driver answered in words only, or the driver changed the record.
const (
	RequestStateRequested = "requested"
	RequestStateReplied   = "replied"
	RequestStateFixed     = "fixed"
)

type RecordRequestItem struct {
	TripID        string `json:"tripId"`
	ReservationID string `json:"reservationId,omitempty"`
	Kind          string `json:"kind"` // arrival_missing | destination_empty | supplement | organize_overdue | mismatch | reservation_check
	Label         string `json:"label"`
	Resolved      bool   `json:"resolved"`
	// WasCheck and EditCount track resolution of a check-level trip requested
	// from detail view even when tests keep a fixed clock.
	WasCheck  bool `json:"wasCheck,omitempty"`
	EditCount int  `json:"editCount,omitempty"`
	// Gap (Kind gap_fill): the car, the trips around the gap, its time span
	// (from = the earlier trip's arrival, to = the later trip's start) and
	// the odometer values at both ends.
	VehicleID    string `json:"vehicleId,omitempty"`
	AfterTripID  string `json:"afterTripId,omitempty"`
	BeforeTripID string `json:"beforeTripId,omitempty"`
	From         string `json:"from,omitempty"`
	To           string `json:"to,omitempty"`
	FromOdo      *int   `json:"fromOdo,omitempty"`
	ToOdo        *int   `json:"toOdo,omitempty"`
	// The driver's answer: a one-line reply and the record fields changed
	// while answering (POST /api/trips/organize with reply).
	Reply     string   `json:"reply,omitempty"`
	RepliedAt *string  `json:"repliedAt,omitempty"`
	Fixed     []string `json:"fixed,omitempty"`
	// State is requested | replied | fixed (computed for responses).
	State string `json:"state,omitempty"`
}

type RecordRequest struct {
	ID           string              `json:"id"`
	EmployeeID   string              `json:"employeeId"`
	EmployeeName string              `json:"employeeName"`
	Department   string              `json:"department"`
	TripIDs      []string            `json:"tripIds"`
	Items        []RecordRequestItem `json:"items"`
	Note         string              `json:"note,omitempty"`
	CreatedAt    string              `json:"createdAt"`
	ResolvedAt   *string             `json:"resolvedAt"`
}

// GapAck stores an admin's acknowledgement of an unrecorded odometer gap
// between two trips on one corporate vehicle.
// ID is "{vehicleId}:{afterTripId}:{beforeTripId}".
type GapAck struct {
	ID           string `json:"id"`
	VehicleID    string `json:"vehicleId"`
	Month        string `json:"month"` // YYYY-MM of beforeTrip
	AfterTripID  string `json:"afterTripId"`
	BeforeTripID string `json:"beforeTripId"`
	Reason       string `json:"reason"`
	EmployeeID   string `json:"employeeId"`
	ByName       string `json:"byName"`
	At           string `json:"at"`
}
