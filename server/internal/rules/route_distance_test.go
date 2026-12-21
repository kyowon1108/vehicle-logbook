package rules

import (
	"strings"
	"testing"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

// routeTrip is a personal-car trip entered as a route distance (POL-206):
// no odometer values, no photos, 93km one way, 10:30–12:00 on the V05
// owner's car.
func routeTrip(oneWay int, roundTrip bool) domain.Trip {
	return domain.Trip{
		ID: "TR1", VehicleID: "V05", Kind: "personal", EmployeeID: "E01",
		StartedAt: "2026-12-19T10:30:00+09:00", EndedAt: sp("2026-12-19T12:00:00+09:00"),
		StartOdoSource: domain.SourceRoute, EndOdoSource: domain.SourceRoute,
		Origin: "가상 본사", Destination: "가상 사업장", Status: domain.TripCompleted,
		Route: &domain.TripRoute{OneWayKm: oneWay, RoundTrip: roundTrip},
	}
}

// odoTrip is an odometer trip of E01 on V05.
func odoTrip(id, start, end string, startOdo, endOdo int) domain.Trip {
	return domain.Trip{
		ID: id, VehicleID: "V05", Kind: "personal", EmployeeID: "E01",
		StartedAt: start, EndedAt: sp(end), StartOdo: ip(startOdo), EndOdo: ip(endOdo),
		StartOdoSource: domain.SourcePhoto, EndOdoSource: domain.SourcePhoto,
		StartPhotoHash: sp("s-" + id), EndPhotoHash: sp("e-" + id),
		StartPhotoTakenAt: sp(start), EndPhotoTakenAt: sp(end),
		OdoAi:       domain.OdoAiPair{Start: ai(ip(startOdo), "high", "ODO"), End: ai(ip(endOdo), "high", "ODO")},
		Destination: "가상 장소", Status: domain.TripCompleted,
	}
}

// None of the odometer, photo, distance-range or organize codes go on a
// route-distance trip, even with every condition for them present: a
// policy that asked for a photo, a long fast distance, a far earlier
// arrival on the same car, an old end with no organize time.
func TestRouteTripSkipsOdometerCodes(t *testing.T) {
	tr := routeTrip(700, true) // 1,400km in 1.5h
	tr.StartPhotoPolicy = domain.PolicyAlways
	tr.ManualReason = ""
	earlier := odoTrip("T01", "2026-12-18T09:00:00+09:00", "2026-12-18T10:00:00+09:00", 1000, 1050)
	later := odoTrip("T02", "2026-12-19T15:00:00+09:00", "2026-12-19T16:00:00+09:00", 100, 120)
	s := domain.DefaultSettings
	now := testNow.AddDate(0, 0, 10) // organize days long gone
	got := eval(tr, s, now, earlier, later)
	for _, c := range []string{"ODO_GAP", "ODO_BACKWARD", "ODO_ORDER", "ODO_MISSING", "MANUAL_ODO",
		"START_PHOTO_MISSING", "LONG_TRIP", "ZERO_DISTANCE", "ORGANIZE_OVERDUE", "OPEN_TOO_LONG",
		"AI_EDITED", "LOW_CONFIDENCE", "EXIF_MISSING", "EXIF_MISMATCH", "ROUTE_SHORT", "ROUTE_LONG", "ROUTE_FAR"} {
		if _, ok := got[c]; ok {
			t.Errorf("route trip got %s: %v", c, got[c])
		}
	}
	if len(got) != 0 {
		t.Fatalf("route trip without road distance or overlap should have no checks: %v", got)
	}
}

// Apply sets the distance from the route (one way, twice for a round trip)
// and a route-distance trip with a destination is organized.
func TestApplyRouteDistance(t *testing.T) {
	for _, c := range []struct {
		round bool
		want  int
	}{{false, 93}, {true, 186}} {
		tr := routeTrip(93, c.round)
		Apply(&tr, nil, nil, domain.DefaultSettings, testNow)
		if tr.DistanceKm == nil || *tr.DistanceKm != c.want {
			t.Fatalf("roundTrip=%v: distance %v, want %d", c.round, tr.DistanceKm, c.want)
		}
		if OrganizeStatus(tr) != domain.OrganizeDone {
			t.Fatalf("route trip organize status %q", OrganizeStatus(tr))
		}
	}
	tr := routeTrip(93, false)
	tr.Destination = " "
	if RecordFilled(tr) {
		t.Fatal("route trip without destination is not filled")
	}
}

// ROUTE_FAR (POL-206): |oneWay − road| > road×0.2 + 2, checked only when
// the road distance is known. Road 50km → limit 12km: 62 and 38 pass, 63
// and 37 do not.
func TestRouteFarBoundary(t *testing.T) {
	for _, c := range []struct {
		oneWay int
		far    bool
	}{{62, false}, {63, true}, {38, false}, {37, true}, {50, false}} {
		tr := routeTrip(c.oneWay, false)
		tr.RouteKm = fp(50)
		got := eval(tr, domain.DefaultSettings, testNow)
		_, far := got["ROUTE_FAR"]
		if far != c.far || RouteFar(c.oneWay, 50) != c.far {
			t.Fatalf("oneWay %d road 50: ROUTE_FAR %v (RouteFar %v), want %v", c.oneWay, far, RouteFar(c.oneWay, 50), c.far)
		}
		if far && got["ROUTE_FAR"].Level != LevelCheck {
			t.Fatalf("ROUTE_FAR level %q", got["ROUTE_FAR"].Level)
		}
	}
	// The message names the typed and the road distance (rounded) and the
	// difference; the round trip does not double anything in it.
	tr := routeTrip(93, true)
	tr.RouteKm = fp(71.6)
	c := eval(tr, domain.DefaultSettings, testNow)["ROUTE_FAR"]
	if c.Reason != "넣은 편도 93km가 도로 거리 72km와 21km 차이 납니다." {
		t.Fatalf("ROUTE_FAR reason %q", c.Reason)
	}
	// Unknown road distance: nothing.
	tr.RouteKm = nil
	if _, ok := eval(tr, domain.DefaultSettings, testNow)["ROUTE_FAR"]; ok {
		t.Fatal("ROUTE_FAR without road distance")
	}
	// An odometer trip never gets ROUTE_FAR.
	o := odoTrip("T03", "2026-12-19T09:00:00+09:00", "2026-12-19T10:00:00+09:00", 100, 300)
	o.RouteKm = fp(50)
	if _, ok := eval(o, domain.DefaultSettings, testNow)["ROUTE_FAR"]; ok {
		t.Fatal("ROUTE_FAR on an odometer trip")
	}
}

// The next odometer trip on the same car compares with the odometer trip
// before the route trip, as if the route trip were not there: no ODO_GAP
// although the route trip "drove" 186km in between, and the route trip is
// never the previous trip.
func TestRouteTripOutOfContinuity(t *testing.T) {
	before := odoTrip("T01", "2026-12-19T08:00:00+09:00", "2026-12-19T09:00:00+09:00", 1000, 1050)
	rt := routeTrip(93, true)
	Apply(&rt, nil, nil, domain.DefaultSettings, testNow)
	next := odoTrip("T02", "2026-12-19T13:00:00+09:00", "2026-12-19T14:00:00+09:00", 1050, 1080)
	got := eval(next, domain.DefaultSettings, testNow, before, rt)
	if len(got) != 0 {
		t.Fatalf("next trip after a route trip: %v", got)
	}
	if p := PreviousTrip(next, []domain.Trip{before, rt}); p == nil || p.ID != "T01" {
		t.Fatalf("previous trip %v, want T01", p)
	}
	// A real gap is still found across the route trip.
	next.StartOdo = ip(1300)
	next.OdoAi.Start = ai(ip(1300), "high", "ODO")
	next.EndOdo, next.OdoAi.End = ip(1330), ai(ip(1330), "high", "ODO")
	if got := eval(next, domain.DefaultSettings, testNow, before, rt); !strings.Contains(got["ODO_GAP"].Reason, "1,050km") {
		t.Fatalf("gap across route trip: %v", got)
	}
	// The earlier trip gets no ODO_ORDER from the route trip after it.
	if got := eval(before, domain.DefaultSettings, testNow, rt, next); len(got) != 0 {
		t.Fatalf("trip before a route trip: %v", got)
	}
}

// Time overlap: a route trip that overlaps the same person's odometer trip
// (any car) is flagged on the route trip; two route trips on the same day,
// even at the same time, are not (the screen warns, V2-13).
func TestRouteTripOverlap(t *testing.T) {
	rt := routeTrip(93, false)
	other := odoTrip("T05", "2026-12-19T11:00:00+09:00", "2026-12-19T13:00:00+09:00", 500, 520)
	other.VehicleID = "V01"
	other.Model = "K5"
	got := eval(rt, domain.DefaultSettings, testNow, other)
	if got["TIME_OVERLAP"].Level != LevelMismatch || !strings.Contains(got["TIME_OVERLAP"].Reason, "같은 날 11:00 K5 운행과 시간이 겹칩니다") || strings.Contains(got["TIME_OVERLAP"].Reason, "T05") {
		t.Fatalf("overlap with own trip: %v", got)
	}
	// Someone else's trip at the same time: nothing.
	other.EmployeeID = "E02"
	if got := eval(rt, domain.DefaultSettings, testNow, other); len(got) != 0 {
		t.Fatalf("other person's trip: %v", got)
	}
	// Another route trip at the same time: nothing, on either.
	twin := routeTrip(93, false)
	twin.ID = "TR2"
	if got := eval(rt, domain.DefaultSettings, testNow, twin); len(got) != 0 {
		t.Fatalf("two route trips: %v", got)
	}
	// The odometer trip itself is not flagged against the route trip.
	other.EmployeeID = "E01"
	if got := eval(other, domain.DefaultSettings, testNow, rt); len(got) != 0 {
		t.Fatalf("odometer trip overlapping a route trip: %v", got)
	}
}
