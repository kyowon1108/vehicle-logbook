// Package fleet computes maintenance alerts (docs/archive/hackathon/planning/fleet-rules.md
// §2–3; legal basis in docs/archive/hackathon/research/fleet-legal-basis.md).
//
// Inspection and insurance dates are 법정; consumable intervals are 권장
// (manufacturer manuals); warning thresholds are 자체 (our own choice).
package fleet

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

const (
	LevelInfo     = "info"
	LevelCheck    = "check"
	LevelMismatch = "mismatch"

	// Items of MaintenanceRecord.item.
	ItemEngineOil  = "엔진오일·필터"
	ItemTire       = "타이어 위치 교환"
	ItemBrakeFluid = "브레이크액"
	ItemCabin      = "실내 공조 필터"
	ItemAirCleaner = "에어클리너"
	ItemInspection = "정기검사"
	ItemInsurance  = "보험 갱신"
	ItemRepair     = "수리"
	ItemEtc        = "기타"

	InspectionOpenDays  = 90 // 검사 기간: 만료 전 90일부터 (시행규칙 제77조 ②)
	InspectionGraceDays = 31 // …만료 후 31일까지
	InspectionWarnDays  = 30 // 자체: D-30부터 노랑
	InsuranceInfoDays   = 75 // 자배법 제6조 ① 통지 시작
	InsuranceWarnDays   = 30
	SoonKm              = 1000 // 자체: 소모품 "곧 교환"
	SoonDays            = 30

	// Alert groups (S6): statutory inspection/insurance, consumables with a
	// service record, and consumables counted from registration / 0km.
	GroupLegal       = "legal"
	GroupConsumable  = "consumable"
	GroupUnknownBase = "unknown_base"
)

// Items lists the allowed record items.
var Items = []string{ItemEngineOil, ItemTire, ItemBrakeFluid, ItemCabin, ItemAirCleaner, ItemInspection, ItemInsurance, ItemRepair, ItemEtc}

func ValidItem(s string) bool {
	for _, it := range Items {
		if it == s {
			return true
		}
	}
	return false
}

type Alert struct {
	VehicleID     string  `json:"vehicleId"`
	PlateNo       string  `json:"plateNo"`
	Model         string  `json:"model"`
	Kind          string  `json:"kind"`  // inspection | insurance | consumable
	Group         string  `json:"group"` // legal | consumable | unknown_base
	Item          string  `json:"item"`
	Basis         string  `json:"basis"` // 법정 | 권장 | 자체
	DueAt         *string `json:"dueAt"`
	DueOdo        *int    `json:"dueOdo"`
	RemainingDays *int    `json:"remainingDays"`
	RemainingKm   *int    `json:"remainingKm"`
	Level         string  `json:"level"`
	Message       string  `json:"message"`
	FineEstimate  *int    `json:"fineEstimate"`
	NoRecord      bool    `json:"noRecord"`
	// DueDateEstimate (FR-174) is the day a km-based item is likely due at
	// the car's recent pace (YYYY-MM-DD, KST). Absent without enough recent
	// trips; never changes Level or the other fields.
	DueDateEstimate *string `json:"dueDateEstimate,omitempty"`
}

// BadgeCount counts menu-badge alerts (S6, A1): only overdue or imminent
// statutory alerts (group "legal" with level mismatch or check).
func BadgeCount(alerts []Alert) int {
	n := 0
	for _, a := range alerts {
		if a.Group == GroupLegal && (a.Level == LevelMismatch || a.Level == LevelCheck) {
			n++
		}
	}
	return n
}

// PaceDays is the window of the recent daily pace (FR-174).
const PaceDays = 90

// MinPaceTrips: fewer ended trips in the window give no estimate.
const MinPaceTrips = 3

// DailyKm is the car's recent pace: km driven by trips that ended in the
// last PaceDays days (end odometer − start odometer), divided by PaceDays.
// ok is false with fewer than MinPaceTrips such trips or no km at all.
func DailyKm(vehicleID string, trips []domain.Trip, now time.Time) (float64, bool) {
	from := now.Add(-PaceDays * 24 * time.Hour)
	n, km := 0, 0
	for _, t := range trips {
		if t.VehicleID != vehicleID || t.Cancelled() || t.EndedAt == nil || t.StartOdo == nil || t.EndOdo == nil || *t.EndOdo < *t.StartOdo {
			continue
		}
		at := domain.MustTime(*t.EndedAt)
		if !at.After(from) || at.After(now) {
			continue
		}
		n++
		km += *t.EndOdo - *t.StartOdo
	}
	if n < MinPaceTrips || km <= 0 {
		return 0, false
	}
	return float64(km) / PaceDays, true
}

// EstimateDueDates sets DueDateEstimate on the consumable alerts with km
// left: today + ceil(remaining km / daily km) days. Not when the item's
// own date limit (DueAt) comes first or on the same day: then the km
// estimate adds nothing. Other fields are left as Alerts made them.
func EstimateDueDates(alerts []Alert, dailyKm float64, now time.Time) {
	if dailyKm <= 0 {
		return
	}
	today := now.In(domain.KST)
	for i := range alerts {
		a := &alerts[i]
		if a.Kind != "consumable" || a.RemainingKm == nil || *a.RemainingKm <= 0 {
			continue
		}
		days := int(math.Ceil(float64(*a.RemainingKm) / dailyKm))
		d := today.AddDate(0, 0, days).Format("2006-01-02")
		if a.DueAt != nil && len(*a.DueAt) >= 10 && (*a.DueAt)[:10] <= d {
			continue
		}
		a.DueDateEstimate = &d
	}
}

const dateLayout = "2006-01-02"

func parseDate(s *string) (time.Time, bool) {
	if s == nil || *s == "" {
		return time.Time{}, false
	}
	if t, err := time.ParseInLocation(dateLayout, (*s)[:min(len(*s), 10)], domain.KST); err == nil {
		return t, true
	}
	return time.Time{}, false
}

func day(t time.Time) time.Time {
	t = t.In(domain.KST)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, domain.KST)
}

func daysBetween(from, to time.Time) int { return int(day(to).Sub(day(from)).Hours() / 24) }

func fmtDate(t time.Time) *string { s := t.Format(dateLayout); return &s }

func won(n int) string {
	s := fmt.Sprintf("%d", n)
	var b strings.Builder
	for i, r := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(r)
	}
	return b.String()
}

// FineEstimate: 검사 기간(만료+31일)이 끝난 뒤 30일 이내 4만원, 이후 3일마다
// 2만원 추가, 최대 60만원 (자동차관리법 제84조 ④, 시행령 별표2 지자체 안내).
// daysPastGrace ≤ 0 → 0.
func FineEstimate(daysPastGrace int) int {
	if daysPastGrace <= 0 {
		return 0
	}
	fine := 40000
	if daysPastGrace > 30 {
		fine += 20000 * ((daysPastGrace - 30 + 2) / 3)
	}
	return min(fine, 600000)
}

// isVan: 승합·화물 follow the 소형 승합·화물 cycle.
func isVan(v domain.Vehicle) bool {
	return v.Category == "승합" || v.Category == "화물" || v.VehicleType == "승합" || v.VehicleType == "화물"
}

// IsEV skips engine oil for electric cars (by model name; no fuel field yet).
func IsEV(model string) bool {
	m := strings.ToUpper(strings.ReplaceAll(model, " ", ""))
	for _, k := range []string{
		"아이오닉5", "아이오닉6", "아이오닉9", "IONIQ5", "IONIQ6", "IONIQ9",
		"EV3", "EV4", "EV5", "EV6", "EV9",
		"일렉트릭", "ELECTRIC", "GV60", "GV70전동화", "G80전동화",
		"니로EV", "레이EV", "코나EV", "포터EV", "포터2EV", "봉고EV", "봉고3EV", "볼트EV", "BOLTEV",
		"테슬라", "TESLA", "MODEL3", "MODELY", "MODELS", "MODELX", "모델3", "모델Y", "모델S", "모델X",
		"폴스타", "POLESTAR", "EQA", "EQB", "EQE", "EQS",
	} {
		if strings.Contains(m, k) {
			return true
		}
	}
	return false
}

// InspectionDue computes the next 정기검사 expiry from registeredAt
// (시행규칙 제74조, 별표15의2): 비사업용 승용 — 2025-01-01 이후 신규등록은
// 최초 5년, 그 전 4년, 이후 2년; 승합·화물(소형) — 차령 4년 이하 2년, 초과 1년.
// The first expiry not earlier than today − grace is returned (past ones
// are assumed done when there is no record).
func InspectionDue(v domain.Vehicle, registered time.Time, today time.Time) time.Time {
	var due time.Time
	if isVan(v) {
		due = registered.AddDate(2, 0, 0)
	} else if !registered.Before(time.Date(2025, 1, 1, 0, 0, 0, 0, domain.KST)) {
		due = registered.AddDate(5, 0, 0)
	} else {
		due = registered.AddDate(4, 0, 0)
	}
	floor := day(today).AddDate(0, 0, -InspectionGraceDays)
	for due.Before(floor) {
		due = due.AddDate(nextInterval(v, registered, due), 0, 0)
	}
	return due
}

func nextInterval(v domain.Vehicle, registered, from time.Time) int {
	if isVan(v) {
		if from.Before(registered.AddDate(4, 0, 0)) || from.Equal(registered.AddDate(4, 0, 0)) {
			return 2
		}
		return 1
	}
	return 2
}

type consumable struct {
	item       string
	km, months int
}

func consumables(v domain.Vehicle) []consumable {
	oilKm, oilMonths := 15000, 12
	if v.Turbo {
		oilKm = 10000
	}
	if v.Harsh() {
		oilKm, oilMonths = oilKm/2, 6
	}
	out := []consumable{}
	if !IsEV(v.Model) {
		out = append(out, consumable{ItemEngineOil, oilKm, oilMonths})
	}
	return append(out,
		consumable{ItemTire, 10000, 12},
		consumable{ItemBrakeFluid, 50000, 0},
		consumable{ItemCabin, 15000, 12},
		consumable{ItemAirCleaner, 40000, 0},
	)
}

// latest returns the newest record of item (by date, then odo).
func latest(records []domain.MaintenanceRecord, item string) *domain.MaintenanceRecord {
	var best *domain.MaintenanceRecord
	for i := range records {
		r := &records[i]
		if r.Item != item {
			continue
		}
		if best == nil || r.Date > best.Date || (r.Date == best.Date && odoOf(r) > odoOf(best)) {
			best = r
		}
	}
	return best
}

func odoOf(r *domain.MaintenanceRecord) int {
	if r.Odo == nil {
		return 0
	}
	return *r.Odo
}

// NextDue is the next expiry after a 정기검사 or 보험 갱신 done on date
// (정기검사: 2년, 승합·화물 차령 4년 초과 1년; 보험: 1년). ok is false for
// other items.
func NextDue(v domain.Vehicle, item string, date time.Time) (time.Time, bool) {
	switch item {
	case ItemInspection:
		years := 2
		if registered, hasReg := parseDate(v.RegisteredAt); hasReg && isVan(v) && date.After(registered.AddDate(4, 0, 0)) {
			years = 1
		}
		return date.AddDate(years, 0, 0), true
	case ItemInsurance:
		return date.AddDate(1, 0, 0), true
	}
	return time.Time{}, false
}

// recordDue is the expiry the newest record of item sets: the next expiry
// saved with it (검사 기록 창의 "다음 만료일"), else NextDue of its date.
func recordDue(v domain.Vehicle, records []domain.MaintenanceRecord, item string) (time.Time, bool) {
	r := latest(records, item)
	if r == nil {
		return time.Time{}, false
	}
	if d, ok := parseDate(r.NextDueAt); ok {
		return d, true
	}
	d, ok := parseDate(&r.Date)
	if !ok {
		return time.Time{}, false
	}
	return NextDue(v, item, d)
}

// InspectionDueOf is the one 정기검사 expiry every screen uses (alerts,
// legalAlert, 새 예약의 "검사 만료"): the later of the vehicle's
// inspectionDueAt and what the newest 정기검사 record sets; with neither, the
// estimate from registeredAt (noRecord).
func InspectionDueOf(v domain.Vehicle, records []domain.MaintenanceRecord, today time.Time) (due time.Time, ok, noRecord bool) {
	due, ok = parseDate(v.InspectionDueAt)
	if next, has := recordDue(v, records, ItemInspection); has {
		if !ok || next.After(due) {
			due, ok = next, true
		}
		return due, ok, false
	}
	if !ok {
		if registered, hasReg := parseDate(v.RegisteredAt); hasReg {
			return InspectionDue(v, registered, day(today)), true, true
		}
	}
	return due, ok, false
}

// InsuranceDueOf is the one 의무보험 expiry: the later of insuranceDueAt and
// what the newest 보험 갱신 record sets.
func InsuranceDueOf(v domain.Vehicle, records []domain.MaintenanceRecord) (time.Time, bool) {
	due, ok := parseDate(v.InsuranceDueAt)
	if next, has := recordDue(v, records, ItemInsurance); has && (!ok || next.After(due)) {
		due, ok = next, true
	}
	return due, ok
}

// InspectionExpired reports whether the 정기검사 window (expiry + 31 days)
// has ended before the day of at.
func InspectionExpired(v domain.Vehicle, records []domain.MaintenanceRecord, at time.Time) bool {
	if v.Kind != "corporate" || v.DeletedAt != nil {
		return false
	}
	due, ok, _ := InspectionDueOf(v, records, at)
	if !ok {
		return false
	}
	return day(at).After(due.AddDate(0, 0, InspectionGraceDays))
}

// Alerts returns the due items of one corporate vehicle (personal cars: none).
// Items that are not due yet are left out.
func Alerts(v domain.Vehicle, records []domain.MaintenanceRecord, today time.Time) []Alert {
	if v.Kind == "personal" || v.DeletedAt != nil {
		return nil
	}
	today = day(today)
	var out []Alert
	base := func(kind, group, item, basis string) Alert {
		return Alert{VehicleID: v.ID, PlateNo: v.PlateNo, Model: v.Model, Kind: kind, Group: group, Item: item, Basis: basis}
	}
	registered, hasReg := parseDate(v.RegisteredAt)

	// --- 정기검사 [법정] ---
	{
		due, ok, noRecord := InspectionDueOf(v, records, today)
		if ok {
			rem := daysBetween(today, due)
			a := base("inspection", GroupLegal, ItemInspection, "법정")
			a.DueAt, a.RemainingDays, a.NoRecord = fmtDate(due), &rem, noRecord
			lastDay := due.AddDate(0, 0, InspectionGraceDays)
			switch {
			case rem < -InspectionGraceDays:
				fine := FineEstimate(daysBetween(lastDay, today))
				a.Level, a.FineEstimate = LevelMismatch, &fine
				a.Message = fmt.Sprintf("정기검사 기간이 끝났습니다(만료 %s, 마지막 날 %s). 예상 과태료 %s원. 바로 검사를 받아 주세요.",
					due.Format(dateLayout), lastDay.Format(dateLayout), won(fine))
			case rem < 0:
				a.Level = LevelCheck
				a.Message = fmt.Sprintf("정기검사 만료일(%s)이 지났습니다. %s까지 받으면 과태료가 없습니다.", due.Format(dateLayout), lastDay.Format(dateLayout))
			case rem <= InspectionWarnDays:
				a.Level = LevelCheck
				a.Message = fmt.Sprintf("정기검사 만료 D-%d(%s). 검사를 예약해 주세요.", rem, due.Format(dateLayout))
			case rem <= InspectionOpenDays:
				a.Level = LevelInfo
				a.Message = fmt.Sprintf("정기검사를 받을 수 있는 기간입니다(만료 %s, D-%d). 법인 차는 정부 검사 알림(국민비서) 대상이 아닙니다.", due.Format(dateLayout), rem)
			}
			if a.Level != "" {
				if v.Ownership == "rent" {
					a.Message += " 장기렌트 차는 사업용 검사 주기일 수 있어 렌트사에 확인해 주세요."
				}
				if noRecord {
					a.Message += " 검사 기록이 없어 등록일 기준으로 계산했습니다."
				}
				out = append(out, a)
			}
		}
	}

	// --- 의무보험 [법정] ---
	{
		due, ok := InsuranceDueOf(v, records)
		if ok {
			rem := daysBetween(today, due)
			a := base("insurance", GroupLegal, "의무보험", "법정")
			a.DueAt, a.RemainingDays = fmtDate(due), &rem
			switch {
			case rem < 0:
				a.Level = LevelMismatch
				a.Message = fmt.Sprintf("의무보험이 만료되었습니다(%s). 미가입 운행은 과태료 대상입니다. 갱신 후 기록해 주세요.", due.Format(dateLayout))
			case rem == 0:
				a.Level = LevelMismatch
				a.Message = fmt.Sprintf("의무보험이 오늘(%s) 만료됩니다. 바로 갱신해 주세요.", due.Format(dateLayout))
			case rem <= InsuranceWarnDays:
				a.Level = LevelCheck
				a.Message = fmt.Sprintf("의무보험 만료 D-%d(%s). 갱신해 주세요.", rem, due.Format(dateLayout))
			case rem <= InsuranceInfoDays:
				a.Level = LevelInfo
				a.Message = fmt.Sprintf("의무보험 만료 D-%d(%s).", rem, due.Format(dateLayout))
			}
			if a.Level != "" {
				out = append(out, a)
			}
		}
	}

	// --- 소모품 [권장] ---
	for _, c := range consumables(v) {
		r := latest(records, c.item)
		noRecord := r == nil
		var baseDate time.Time
		hasDate := false
		baseOdo := 0
		// A record saved without an odometer (the field is optional) has no
		// km base: judge it by time only instead of counting from 0km.
		kmKnown := true
		if r != nil {
			baseDate, hasDate = parseDate(&r.Date)
			baseOdo = odoOf(r)
			kmKnown = r.Odo != nil
		} else if hasReg {
			baseDate, hasDate = registered, true
		}
		grp := GroupConsumable
		if noRecord {
			grp = GroupUnknownBase
		}
		a := base("consumable", grp, c.item, "권장")
		a.NoRecord = noRecord
		var remKm, remDays *int
		if v.LastOdo != nil && kmKnown {
			due := baseOdo + c.km
			rk := due - *v.LastOdo
			a.DueOdo, remKm = &due, &rk
		}
		if c.months > 0 && hasDate {
			due := baseDate.AddDate(0, c.months, 0)
			rd := daysBetween(today, due)
			a.DueAt, remDays = fmtDate(due), &rd
		}
		if remKm == nil && remDays == nil {
			continue
		}
		a.RemainingKm, a.RemainingDays = remKm, remDays
		over := (remKm != nil && *remKm <= 0) || (remDays != nil && *remDays <= 0)
		soon := (remKm != nil && *remKm <= SoonKm) || (remDays != nil && *remDays <= SoonDays)
		switch {
		case over:
			a.Level = LevelMismatch
			a.Message = fmt.Sprintf("%s 교환 시기가 지났습니다(%s).", c.item, dueText(a))
		case soon:
			a.Level = LevelCheck
			a.Message = fmt.Sprintf("%s 교환이 곧 필요합니다(%s).", c.item, remainingText(a))
		default:
			continue
		}
		if noRecord {
			a.Message += " 교환 기록이 없어 등록일·0km 기준으로 계산했습니다."
		}
		out = append(out, a)
	}
	return out
}

func dueText(a Alert) string {
	var parts []string
	if a.DueOdo != nil {
		parts = append(parts, fmt.Sprintf("기준 %skm", won(*a.DueOdo)))
	}
	if a.DueAt != nil {
		parts = append(parts, "기준일 "+*a.DueAt)
	}
	return strings.Join(parts, " 또는 ")
}

func remainingText(a Alert) string {
	var parts []string
	if a.RemainingKm != nil {
		parts = append(parts, fmt.Sprintf("남은 거리 %skm", won(max(*a.RemainingKm, 0))))
	}
	if a.RemainingDays != nil {
		parts = append(parts, fmt.Sprintf("남은 기간 %d일", max(*a.RemainingDays, 0)))
	}
	return strings.Join(parts, " · ")
}

var levelRank = map[string]int{LevelMismatch: 0, LevelCheck: 1, LevelInfo: 2}

// Sort orders alerts mismatch → check → info, then by remaining days.
func Sort(as []Alert) {
	sort.SliceStable(as, func(i, j int) bool {
		if levelRank[as[i].Level] != levelRank[as[j].Level] {
			return levelRank[as[i].Level] < levelRank[as[j].Level]
		}
		return remain(as[i]) < remain(as[j])
	})
}

func remain(a Alert) int {
	if a.RemainingDays != nil {
		return *a.RemainingDays
	}
	if a.RemainingKm != nil {
		return *a.RemainingKm / 50 // rough km→days for ordering only
	}
	return 1 << 30
}
