// Package excel fills the company's own Excel templates (embedded copies of
// data/provided/forms/2. and 4.) with trip data. Only cell values are written;
// styles, merged cells, formulas and dropdowns (data validations) of the
// templates are kept. The third file, 검토용 목록 (WriteReview), is not a
// company form and is built from scratch (review.go). Preview* describe a
// file before it is written, from the same rows (preview.go).
package excel

import (
	"io"
	"time"
)

// LogbookTrip is one corporate-vehicle trip for 법인차량 운행기록부.
// Field names follow Trip in docs/archive/hackathon/planning/api-contract.md §1.
type LogbookTrip struct {
	VehicleID string // groups rows into one sheet per vehicle
	PlateNo   string // sheet title "(차량번호 / 차종)"
	Model     string
	// SheetOnly gives the vehicle its sheet without a row: the car was
	// driven in the period but none of its trips goes on the form yet
	// (running, or values missing). Only the three fields above are used.
	SheetOnly bool

	Department   string // E 부서
	EmployeeName string // F 성명

	StartedAt time.Time  // A 날짜 "1/14", B 시간 "08:30"
	EndedAt   *time.Time // C, D. nil = 운행 중 (blank)

	StartOdo   int  // G 주행 전
	EndOdo     *int // H 주행 후 (nil = blank)
	DistanceKm *int // I 주행거리; nil → EndOdo-StartOdo when EndOdo set

	Origin      string // not printed (template has no column); kept for callers
	Destination string // J 목적지; several places one per line (FR-124)

	FuelLiters *float64 // K "ℓ / 금액" — fuel == null → both nil
	FuelAmount *int
	FuelCard   string // L: "corporate" → "법인", "personal" → "개인", "" → blank
	// Fuels, when set, replaces the three fields above: one line per entry
	// in K and L (a trip of several days, FR-123).
	Fuels []LogbookFuel
}

// LogbookFuel is one fuel entry of a trip.
type LogbookFuel struct {
	Liters *float64
	Amount *int
	Card   string
}

// WriteLogbook writes 법인차량 운행기록부 (.xlsx) to w: one sheet per vehicle
// (sheet name = plate number), trips sorted by StartedAt, data from row 5.
// from/to are informational (not printed; the template has no period cell).
// Empty trips → one sheet "운행기록부" with headers only and the sample
// vehicle removed from the A1 title. Rows past the template's 27 (row 31)
// are added with row 31's styles.
func WriteLogbook(w io.Writer, trips []LogbookTrip, from, to time.Time) error {
	return writeLogbook(w, trips, from, to)
}

// PersonalTrip is one personal-vehicle trip for 개인차량 경비 정산서.
// Field names follow Trip in docs/archive/hackathon/planning/api-contract.md §1.
type PersonalTrip struct {
	EmployeeID   string // one sheet per employee when trips have several
	EmployeeName string // header 작성자
	Department   string // header 사용부서

	StartedAt time.Time // A 날짜 (B 요일 is the template formula)

	AccountTitle string // C 계정과목 (dropdown value, e.g. "여비교통비")
	TripType     string // D 외근/출장 (dropdown: 외근, 국내출장, 해외출장, 본사)
	ClientName   string // E 업체명

	Origin      string // F 출발지
	Waypoint    string // G 경유지
	Destination string // H 도착지

	DistanceKm *int // I 소요거리; nil → blank. J 유류환산 = $R$6*I (template formula)

	TollCost       int // K 통행요금
	ParkingCost    int // L 주차요금
	DailyAllowance int // M 일비
	HolidayPay     int // N 휴일 근무
	EtcCost        int // O 기타 (P 합계 is the template formula)

	ProjectName string // Q 프로젝트명 (resolve projectCode → name before calling)
	Memo        string // R 적요 (e.g. docNo or purpose); optional
}

// WritePersonal writes 개인차량 경비 정산서 (.xlsx) to w. ratePerKm
// (settings.fuelRatePerKm) goes only into R6; column J's template formula
// computes 유류비 = distanceKm × ratePerKm. Trips sorted by StartedAt from
// row 10. One employee → the template sheet "개인경비 청구 내역서"; several →
// one copy of that sheet per employee, named after the employee. Empty
// trips → header-only file (R6 still set). The hidden 목록 sheet (dropdown
// sources) is kept; C/D/E values are matched to its items ignoring spaces.
func WritePersonal(w io.Writer, trips []PersonalTrip, ratePerKm int, from, to time.Time) error {
	return writePersonal(w, trips, ratePerKm, from, to)
}
