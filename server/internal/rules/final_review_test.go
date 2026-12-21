package rules

import (
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

func TestUsualMedianPastOnlyAndNegativeDistanceClamp(t *testing.T) {
	mk := func(id, start, end string, sOdo, eOdo int) domain.Trip {
		return domain.Trip{
			ID: id, VehicleID: "V01", Kind: "corporate", PlateNo: "12가3456",
			StartedAt: start, EndedAt: sp(end),
			StartOdo: ip(sOdo), EndOdo: ip(eOdo),
			Destination: "평택 사업장", Status: domain.TripCompleted,
		}
	}
	// Target trip on 2026-12-10 (130 km).
	target := mk("T10", "2026-12-10T09:00:00+09:00", "2026-12-10T11:00:00+09:00", 1000, 1130)
	// Only 2 past trips within 180 days, plus 2 future trips and 1 trip > 180 days old:
	// future and >180d trips must be excluded, leaving < 3 samples → UsualDistanceKm == 0 and no USUAL_FAR.
	others := []domain.Trip{
		mk("TP1", "2026-12-01T09:00:00+09:00", "2026-12-01T10:00:00+09:00", 100, 145),
		mk("TP2", "2026-12-05T09:00:00+09:00", "2026-12-05T10:00:00+09:00", 200, 246),
		mk("TF1", "2026-12-12T09:00:00+09:00", "2026-12-12T10:00:00+09:00", 300, 346), // future
		mk("TF2", "2026-12-15T09:00:00+09:00", "2026-12-15T10:00:00+09:00", 400, 446), // future
		mk("TOLD", "2026-05-01T09:00:00+09:00", "2026-05-01T10:00:00+09:00", 10, 56),  // > 180d older
	}
	if got := UsualDistance(target, others); got != nil {
		t.Fatalf("UsualDistance included future/expired samples: got %d, want nil", *got)
	}
	if m, _ := run(target, others...); m["USUAL_FAR"] != "" {
		t.Fatalf("USUAL_FAR fired using future samples: %v", m)
	}

	// Adding a 3rd past trip within 180 days establishes median = 46km and triggers USUAL_FAR.
	others = append(others, mk("TP3", "2026-12-08T09:00:00+09:00", "2026-12-08T10:00:00+09:00", 500, 546))
	if got := UsualDistance(target, others); got == nil || *got != 46 {
		t.Fatalf("UsualDistance with 3 past samples = %v, want 46", got)
	}
	if m, _ := run(target, others...); m["USUAL_FAR"] != LevelCheck {
		t.Fatalf("expected USUAL_FAR/check once 3 past samples exist, got %v", m)
	}

	// Reversed odometer clamps derived DistanceKm to 0 (never negative).
	rev := mk("TREV", "2026-12-10T09:00:00+09:00", "2026-12-10T10:00:00+09:00", 5000, 4950)
	Apply(&rev, nil, nil, domain.DefaultSettings, testNow)
	if rev.DistanceKm == nil || *rev.DistanceKm != 0 {
		t.Fatalf("reversed trip DistanceKm = %v, want 0", rev.DistanceKm)
	}
}

func TestUnifiedReturnScheduleHelper(t *testing.T) {
	rid := "R1"
	open := domain.Trip{
		ID: "T1", VehicleID: "V01", Kind: "corporate",
		StartedAt: "2026-12-19T09:00:00+09:00", ReturnDate: "2026-12-19",
		Status: domain.TripInUse, ReservationID: &rid,
	}
	activeRes := []domain.Reservation{{
		ID: "R1", VehicleID: "V01", StartAt: "2026-12-19T09:00:00+09:00",
		EndAt: "2026-12-19T14:00:00+09:00", Status: "in_use",
	}}
	at := func(h, m int) time.Time { return time.Date(2026, 12, 19, h, m, 0, 0, domain.KST) }

	if IsTripOverdue(open, activeRes, at(14, 29)) {
		t.Fatal("reservation trip must not be overdue at endAt + 29m")
	}
	sch, ok := CheckReturn(open, activeRes, at(14, 30))
	if !ok || !sch.Overdue || sch.LateMinutes != 30 || sch.Reservation == nil {
		t.Fatalf("at endAt + 30m: ok=%v sch=%+v", ok, sch)
	}

	// Admin-cancelled reservation is ignored and falls back to ReturnDay 18:00.
	cancelledRes := []domain.Reservation{{
		ID: "R1", VehicleID: "V01", StartAt: "2026-12-19T09:00:00+09:00",
		EndAt: "2026-12-19T14:00:00+09:00", Status: "cancelled_by_admin",
	}}
	if IsTripOverdue(open, cancelledRes, at(18, 0)) {
		t.Fatal("fallback without active reservation must not be overdue at 18:00")
	}
	if !IsTripOverdue(open, cancelledRes, at(18, 1)) {
		t.Fatal("fallback without active reservation must be overdue at 18:01")
	}
}
