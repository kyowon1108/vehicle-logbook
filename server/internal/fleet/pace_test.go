package fleet

import (
	"reflect"
	"testing"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

func paceTrip(vehicle string, endedDaysAgo, km int, status string) domain.Trip {
	end := domain.FormatTime(today.AddDate(0, 0, -endedDaysAgo))
	return domain.Trip{VehicleID: vehicle, Status: status, EndedAt: &end, StartOdo: i(10000), EndOdo: i(10000 + km)}
}

// FR-174: daily km over the last 90 days, only with 3 trips or more.
func TestDailyKm(t *testing.T) {
	trips := []domain.Trip{
		paceTrip("V01", 10, 300, "completed"),
		paceTrip("V01", 40, 600, "completed"),
		paceTrip("V01", 91, 5000, "completed"),  // outside the window
		paceTrip("V01", 5, 9000, "cancelled"),   // cancelled
		paceTrip("V02", 3, 900, "completed"),    // another car
		{VehicleID: "V01", Status: "in_use"},    // not ended
		{VehicleID: "V01", Status: "completed"}, // no end
	}
	if _, ok := DailyKm("V01", trips, today); ok {
		t.Fatal("2 trips in the window gave a pace")
	}
	trips = append(trips, paceTrip("V01", 89, 900, "completed"))
	got, ok := DailyKm("V01", trips, today)
	if !ok || got != 20 { // (300+600+900)/90
		t.Fatalf("pace %v %v", got, ok)
	}
	zero := []domain.Trip{paceTrip("V03", 1, 0, "completed"), paceTrip("V03", 2, 0, "completed"), paceTrip("V03", 3, 0, "completed")}
	if _, ok := DailyKm("V03", zero, today); ok {
		t.Fatal("no km gave a pace")
	}
}

func TestEstimateDueDates(t *testing.T) {
	alerts := []Alert{
		{Kind: "consumable", Item: ItemEngineOil, RemainingKm: i(410), DueAt: s("2027-01-10"), Level: LevelCheck},
		{Kind: "consumable", Item: ItemTire, RemainingKm: i(-50), Level: LevelCheck},  // already over
		{Kind: "consumable", Item: ItemCabin, RemainingDays: i(10), Level: LevelInfo}, // by date only
		{Kind: "inspection", Item: ItemInspection, RemainingKm: i(100), Level: LevelInfo},
		{Kind: "consumable", Item: ItemBrakeFluid, RemainingKm: i(410), DueAt: s("2027-01-09"), Level: LevelInfo}, // date limit first
		{Kind: "consumable", Item: ItemAirCleaner, RemainingKm: i(410), DueAt: s("2026-12-31"), Level: LevelInfo},
	}
	before := make([]Alert, len(alerts))
	copy(before, alerts)
	EstimateDueDates(alerts, 20, today)
	if a := alerts[0].DueDateEstimate; a == nil || *a != "2027-01-09" { // ceil(410/20) = 21 days
		t.Fatalf("engine oil %v", a)
	}
	for k := 1; k < len(alerts); k++ {
		if alerts[k].DueDateEstimate != nil {
			t.Fatalf("%s got an estimate", alerts[k].Item)
		}
	}
	alerts[0].DueDateEstimate = nil
	if !reflect.DeepEqual(alerts, before) {
		t.Fatal("other fields changed")
	}
	EstimateDueDates(alerts, 0, today)
	if alerts[0].DueDateEstimate != nil {
		t.Fatal("zero pace gave a date")
	}
}
