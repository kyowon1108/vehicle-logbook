package fleet

import (
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

var today = time.Date(2026, 12, 19, 11, 0, 0, 0, domain.KST)

func s(v string) *string { return &v }
func i(v int) *int       { return &v }

func find(as []Alert, item string) *Alert {
	for k := range as {
		if as[k].Item == item {
			return &as[k]
		}
	}
	return nil
}

func TestFineEstimate(t *testing.T) {
	cases := map[int]int{0: 0, -3: 0, 1: 40000, 30: 40000, 31: 60000, 33: 60000, 34: 80000, 114: 600000, 400: 600000}
	for days, want := range cases {
		if got := FineEstimate(days); got != want {
			t.Errorf("FineEstimate(%d) = %d, want %d", days, got, want)
		}
	}
}

func TestInspectionDue(t *testing.T) {
	d := func(y, m, dd int) time.Time { return time.Date(y, time.Month(m), dd, 0, 0, 0, 0, domain.KST) }
	sedan := domain.Vehicle{Category: "승용"}
	van := domain.Vehicle{Category: "승합"}
	cases := []struct {
		name string
		v    domain.Vehicle
		reg  time.Time
		want time.Time
	}{
		{"승용 2025 이후 등록: 최초 5년", sedan, d(2025, 6, 10), d(2030, 6, 10)},
		{"승용 2025 이전 등록: 최초 4년", sedan, d(2023, 2, 1), d(2027, 2, 1)},
		{"승용 4년 지난 뒤 2년마다", sedan, d(2020, 3, 1), d(2028, 3, 1)},  // 2024 → 2026-03 → 2028-03
		{"승합 차령 4년 이하 2년마다", van, d(2024, 1, 10), d(2028, 1, 10)}, // 2026-01-10 passed (> 31 days)
		{"승합 차령 4년 초과 매년", van, d(2018, 5, 1), d(2027, 5, 1)},
	}
	for _, c := range cases {
		if got := InspectionDue(c.v, c.reg, today); !got.Equal(c.want) {
			t.Errorf("%s: got %s want %s", c.name, got.Format(dateLayout), c.want.Format(dateLayout))
		}
	}
}

func TestInspectionLevels(t *testing.T) {
	cases := []struct {
		due   string
		level string
		fine  *int
	}{
		{"2027-06-01", "", nil},                 // D-164: not shown
		{"2027-03-01", LevelInfo, nil},          // D-72
		{"2027-01-10", LevelCheck, nil},         // D-22
		{"2026-12-01", LevelCheck, nil},         // expired, still inside +31
		{"2026-10-20", LevelMismatch, i(40000)}, // window ended 11-20, 29 days late
		{"2026-07-01", LevelMismatch, nil},      // window ended 08-01, 140 days late (cap)
	}
	cases[5].fine = i(FineEstimate(140))
	for _, c := range cases {
		v := domain.Vehicle{ID: "V1", Kind: "corporate", Category: "승용", InspectionDueAt: s(c.due)}
		a := find(Alerts(v, nil, today), ItemInspection)
		if c.level == "" {
			if a != nil {
				t.Errorf("due %s: want no alert, got %s", c.due, a.Level)
			}
			continue
		}
		if a == nil || a.Level != c.level {
			t.Fatalf("due %s: want %s, got %+v", c.due, c.level, a)
		}
		if a.Basis != "법정" || a.Kind != "inspection" {
			t.Errorf("due %s: basis/kind %s/%s", c.due, a.Basis, a.Kind)
		}
		if (c.fine == nil) != (a.FineEstimate == nil) || (c.fine != nil && *c.fine != *a.FineEstimate) {
			t.Errorf("due %s: fine %v want %v", c.due, a.FineEstimate, c.fine)
		}
	}
}

func TestInsuranceLevels(t *testing.T) {
	cases := map[string]string{"2027-04-01": "", "2027-02-20": LevelInfo, "2027-01-08": LevelCheck, "2026-12-19": LevelMismatch, "2026-12-01": LevelMismatch}
	for due, want := range cases {
		v := domain.Vehicle{ID: "V1", Kind: "corporate", InsuranceDueAt: s(due)}
		a := find(Alerts(v, nil, today), "의무보험")
		got := ""
		if a != nil {
			got = a.Level
		}
		if got != want {
			t.Errorf("insurance %s: got %q want %q", due, got, want)
		}
	}
	// A renewal record moves the due date a year on.
	v := domain.Vehicle{ID: "V1", Kind: "corporate", InsuranceDueAt: s("2026-12-01")}
	recs := []domain.MaintenanceRecord{{VehicleID: "V1", Date: "2026-11-30", Item: ItemInsurance}}
	if a := find(Alerts(v, recs, today), "의무보험"); a != nil {
		t.Errorf("renewed insurance still alerts: %+v", a)
	}
}

func TestConsumables(t *testing.T) {
	base := domain.Vehicle{ID: "V1", Kind: "corporate", Model: "쏘나타", RegisteredAt: s("2023-01-01"), LastOdo: i(40108)}

	// Harsh use (default): oil every 7,500km → due 40,500, 392km left → check.
	recs := []domain.MaintenanceRecord{{VehicleID: "V1", Date: "2026-09-01", Odo: i(33000), Item: ItemEngineOil}}
	a := find(Alerts(base, recs, today), ItemEngineOil)
	if a == nil || a.Level != LevelCheck || *a.DueOdo != 40500 || *a.RemainingKm != 392 || a.NoRecord {
		t.Fatalf("oil soon: %+v", a)
	}
	if a.Basis != "권장" || a.Kind != "consumable" {
		t.Errorf("oil basis/kind: %+v", a)
	}

	// Normal use: 15,000km / 12 months → not due.
	normal := base
	normal.HarshUse = domain.Ptr(false)
	if a := find(Alerts(normal, recs, today), ItemEngineOil); a != nil {
		t.Errorf("normal use oil should not alert: %+v", a)
	}

	// Turbo + harsh: 5,000km → 38,000 passed → mismatch.
	turbo := base
	turbo.Turbo = true
	if a := find(Alerts(turbo, recs, today), ItemEngineOil); a == nil || a.Level != LevelMismatch || *a.RemainingKm != -2108 {
		t.Errorf("turbo oil overdue: %+v", a)
	}

	// Months run out first: 6 months since 2026-06-01 → 2026-12-01 passed.
	old := []domain.MaintenanceRecord{{VehicleID: "V1", Date: "2026-06-01", Odo: i(39000), Item: ItemEngineOil}}
	if a := find(Alerts(base, old, today), ItemEngineOil); a == nil || a.Level != LevelMismatch || *a.RemainingDays != -18 {
		t.Errorf("oil by months: %+v", a)
	}

	// No record: counted from registeredAt / 0km and flagged noRecord.
	if a := find(Alerts(base, nil, today), ItemBrakeFluid); a != nil {
		t.Errorf("brake fluid 50,000km not due at 40,108: %+v", a)
	}
	if a := find(Alerts(base, nil, today), ItemAirCleaner); a == nil || a.Level != LevelMismatch || !a.NoRecord || *a.DueOdo != 40000 {
		t.Errorf("air cleaner no record: %+v", a)
	}

	// Electric cars have no engine oil.
	ev := base
	ev.Model = "아이오닉 5"
	if a := find(Alerts(ev, nil, today), ItemEngineOil); a != nil {
		t.Errorf("EV oil: %+v", a)
	}
}

// A record saved today without an odometer is judged by time only (not
// "20,000km 지남" counted from 0km).
func TestConsumableWithoutOdo(t *testing.T) {
	v := domain.Vehicle{ID: "V1", Kind: "corporate", Model: "쏘나타", RegisteredAt: s("2023-01-01"), LastOdo: i(20143)}
	recs := []domain.MaintenanceRecord{{VehicleID: "V1", Date: "2026-12-19", Item: ItemEngineOil}}
	if a := find(Alerts(v, recs, today), ItemEngineOil); a != nil {
		t.Fatalf("oil changed today without odo should not alert: %+v", a)
	}
	// Time still counts: 7 months ago without odo → overdue by months.
	old := []domain.MaintenanceRecord{{VehicleID: "V1", Date: "2026-05-01", Item: ItemEngineOil}}
	a := find(Alerts(v, old, today), ItemEngineOil)
	if a == nil || a.Level != LevelMismatch || a.RemainingKm != nil || a.RemainingDays == nil {
		t.Fatalf("oil by months only: %+v", a)
	}
}

func TestVanCategoryTruck(t *testing.T) {
	if !isVan(domain.Vehicle{Category: "화물"}) || isVan(domain.Vehicle{Category: "SUV"}) {
		t.Fatal("isVan: 화물 is a van/truck, SUV is not")
	}
}

func TestPersonalAndSort(t *testing.T) {
	p := domain.Vehicle{ID: "V9", Kind: "personal", InspectionDueAt: s("2026-01-01"), LastOdo: i(99999)}
	if as := Alerts(p, nil, today); len(as) != 0 {
		t.Errorf("personal car alerts: %+v", as)
	}
	as := []Alert{{Level: LevelInfo, RemainingDays: i(60)}, {Level: LevelMismatch, RemainingDays: i(-5)}, {Level: LevelCheck, RemainingDays: i(20)}, {Level: LevelCheck, RemainingDays: i(3)}}
	Sort(as)
	got := []string{as[0].Level, as[1].Level, as[2].Level, as[3].Level}
	if got[0] != LevelMismatch || got[1] != LevelCheck || *as[1].RemainingDays != 3 || got[3] != LevelInfo {
		t.Errorf("sort: %v", got)
	}
}

func TestAlertGroupsAndBadgeCount(t *testing.T) {
	v := domain.Vehicle{
		ID: "V1", Kind: "corporate", Category: "승용", Model: "쏘나타",
		RegisteredAt: s("2023-01-01"), LastOdo: i(40108),
		InspectionDueAt: s("2027-01-10"), // D-22 → legal check
		InsuranceDueAt:  s("2027-02-20"), // D-63 → legal info (not counted in badge)
	}
	recs := []domain.MaintenanceRecord{
		{VehicleID: "V1", Date: "2026-09-01", Odo: i(33000), Item: ItemEngineOil}, // consumable check
	}
	alerts := Alerts(v, recs, today)
	byItem := map[string]Alert{}
	for _, a := range alerts {
		byItem[a.Item] = a
	}
	if byItem[ItemInspection].Group != GroupLegal {
		t.Errorf("inspection group = %q, want legal", byItem[ItemInspection].Group)
	}
	if byItem["의무보험"].Group != GroupLegal || byItem["의무보험"].Level != LevelInfo {
		t.Errorf("insurance = %+v", byItem["의무보험"])
	}
	if byItem[ItemEngineOil].Group != GroupConsumable {
		t.Errorf("oil with record group = %q, want consumable", byItem[ItemEngineOil].Group)
	}
	// Air cleaner has no record and is overdue at 40,108 km from 0km → unknown_base.
	if byItem[ItemAirCleaner].Group != GroupUnknownBase || !byItem[ItemAirCleaner].NoRecord {
		t.Errorf("air cleaner without record = %+v, want unknown_base", byItem[ItemAirCleaner])
	}
	// Badge counts only legal check/mismatch (inspection D-22 = 1; insurance info & consumables excluded).
	if got := BadgeCount(alerts); got != 1 {
		t.Errorf("BadgeCount = %d, want 1 (alerts: %+v)", got, alerts)
	}
	v.InsuranceDueAt = s("2026-12-01") // expired → legal mismatch
	if got := BadgeCount(Alerts(v, recs, today)); got != 2 {
		t.Errorf("BadgeCount with expired insurance = %d, want 2", got)
	}
}

func TestIsEVExpandedModels(t *testing.T) {
	for _, ev := range []string{"아이오닉 5", "EV6", "테슬라 모델 3", "Tesla Model Y", "포터EV", "봉고EV", "코나EV", "폴스타 2", "EQA 250"} {
		if !IsEV(ev) {
			t.Errorf("IsEV(%q) = false, want true", ev)
		}
	}
	for _, ice := range []string{"쏘나타", "카니발", "포터2", "봉고3", "그랜저"} {
		if IsEV(ice) {
			t.Errorf("IsEV(%q) = true, want false", ice)
		}
	}
}
