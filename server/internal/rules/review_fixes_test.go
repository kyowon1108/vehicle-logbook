package rules

// Checks for the code review fixes (docs/plan/review/code-review-antigravity.md
// §5): CLOSE_FAILED from current values, continuity and order past trips
// with no odometer value, and the small rule fixes.

import (
	"strings"
	"testing"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

// CLOSE_FAILED follows corrections: the stored closeBlock only names the
// later trip; the reason is checked again with both trips' values now.
func TestCloseFailedUsesCurrentValues(t *testing.T) {
	open := base() // starts 25,100 at 09:00
	open.EndedAt, open.EndOdo, open.EndPhotoHash, open.OdoAi.End, open.Status = nil, nil, nil, nil, domain.TripInUse
	next := domain.Trip{ID: "T50", VehicleID: "V01", StartedAt: "2026-12-19T12:00:00+09:00", StartOdo: ip(25050), Status: domain.TripInUse}
	open.CloseBlock = &domain.CloseBlock{TripID: "T50", Code: domain.CloseStartSmaller, StartOdo: 25050, StartedAt: next.StartedAt}

	// Still smaller after a correction: told with today's value.
	next.StartOdo = ip(25080)
	got := eval(open, domain.DefaultSettings, testNow, next)
	if !strings.Contains(got["CLOSE_FAILED"].Reason, "25,080km가 이 운행 출발 25,100km보다 작아") {
		t.Fatalf("current value: %+v", got)
	}
	// The later start corrected above this one: nothing blocks any more, and
	// OPEN_TOO_LONG names the later trip instead.
	next.StartOdo = ip(25200)
	got = eval(open, domain.DefaultSettings, testNow, next)
	if got["CLOSE_FAILED"].Code != "" || !strings.Contains(got["OPEN_TOO_LONG"].Reason, "다음 운행(12/19 12:00 출발)이 시작됐는데") {
		t.Fatalf("resolved by the later trip: %+v", got)
	}
	// Or this trip's start corrected below the later one: resolved too.
	next.StartOdo = ip(25050)
	open.StartOdo, open.OdoAi.Start = ip(25000), nil
	if got := eval(open, domain.DefaultSettings, testNow, next); got["CLOSE_FAILED"].Code != "" {
		t.Fatalf("resolved by this trip: %+v", got)
	}
	// A time block is checked again the same way, with today's times.
	open = base()
	open.EndedAt, open.EndOdo, open.EndPhotoHash, open.OdoAi.End, open.Status = nil, nil, nil, nil, domain.TripInUse
	early := domain.Trip{ID: "T51", VehicleID: "V01", StartedAt: "2026-12-19T08:30:00+09:00", StartOdo: ip(25300), Status: domain.TripInUse}
	open.CloseBlock = &domain.CloseBlock{TripID: "T51", Code: domain.CloseStartNotLater, StartOdo: 25300, StartedAt: "2026-12-19T08:00:00+09:00"}
	got = eval(open, domain.DefaultSettings, testNow, early)
	if !strings.Contains(got["CLOSE_FAILED"].Reason, "다음 운행의 출발 12/19 08:30이 이 운행 출발 12/19 09:00과 같거나 빨라") {
		t.Fatalf("time block: %+v", got)
	}
	early.StartedAt = "2026-12-19T10:30:00+09:00"
	if got := eval(open, domain.DefaultSettings, testNow, early); got["CLOSE_FAILED"].Code != "" {
		t.Fatalf("time corrected: %+v", got)
	}
}

// A trip with no odometer values between two others does not hide a
// backward start: the later trip compares with the last known arrival
// (ODO_BACKWARD only; what the empty trip drove is unknown, so no ODO_GAP)
// and the earlier trip carries nothing (one mismatch, one row).
func TestContinuityPastEmptyTrip(t *testing.T) {
	t1 := odoTrip("T01", "2026-12-19T09:00:00+09:00", "2026-12-19T10:00:00+09:00", 25100, 25200)
	t2 := domain.Trip{ID: "T02", VehicleID: "V05", Kind: "personal", EmployeeID: "E01", Status: domain.TripCompleted,
		StartedAt: "2026-12-19T11:00:00+09:00", EndedAt: sp("2026-12-19T12:00:00+09:00"),
		StartPhotoHash: sp("e1"), EndPhotoHash: sp("e2"), StartReading: domain.ReadingFailed, EndReading: domain.ReadingFailed}
	t3 := odoTrip("T03", "2026-12-19T13:00:00+09:00", "2026-12-19T14:00:00+09:00", 25150, 25180)

	got := eval(t3, domain.DefaultSettings, testNow, t1, t2)
	if got["ODO_BACKWARD"].Level != LevelMismatch || got["ODO_BACKWARD"].Reason != "출발 누적 주행거리 25,150km가 앞 운행(12/19 10:00 도착) 25,200km보다 작습니다." {
		t.Fatalf("later trip: %+v", got)
	}
	if got := eval(t1, domain.DefaultSettings, testNow, t2, t3); got["ODO_ORDER"].Code != "" {
		t.Fatalf("earlier trip flagged too: %+v", got)
	}
	// Ahead of the last known arrival: no ODO_GAP (the empty trip drove it).
	t3.StartOdo, t3.EndOdo = ip(25400), ip(25450)
	if got := eval(t3, domain.DefaultSettings, testNow, t1, t2); got["ODO_GAP"].Code != "" || got["ODO_BACKWARD"].Code != "" {
		t.Fatalf("forward past empty trip: %+v", got)
	}
	// Within the 1km tolerance ODO_BACKWARD is not shown (odometer rounding).
	t3.StartOdo, t3.EndOdo = ip(25199), ip(25220)
	if got := eval(t3, domain.DefaultSettings, testNow, t1, t2); got["ODO_BACKWARD"].Code != "" {
		t.Fatalf("tolerance: %+v", got)
	}

	// When the later trip has no continuity check of its own (its start was
	// carried), the earlier trip says it: ODO_ORDER skips the trip with no
	// start value and compares with the next known start.
	t3 = odoTrip("T03", "2026-12-19T13:00:00+09:00", "2026-12-19T14:00:00+09:00", 25150, 25180)
	t3.StartOdoSource = domain.SourceCarried
	got = eval(t1, domain.DefaultSettings, testNow, t2, t3)
	if got["ODO_ORDER"].Level != LevelMismatch || !strings.Contains(got["ODO_ORDER"].Reason, "다음 운행(12/19 13:00 출발) 출발 25,150km보다 큽니다") || strings.Contains(got["ODO_ORDER"].Reason, "T03") {
		t.Fatalf("order past empty trip: %+v", got)
	}
	if PreviousWithValue(t3, []domain.Trip{t1, t2}).ID != "T01" || PreviousTrip(t3, []domain.Trip{t1, t2}).ID != "T02" {
		t.Fatal("previous trips")
	}
}

// TIME_OVERLAP needs both trips arrived, not their arrival values (a
// reading that failed still means the car was out until then).
func TestOverlapWithEmptyArrival(t *testing.T) {
	t1 := odoTrip("T01", "2026-12-19T09:00:00+09:00", "2026-12-19T11:00:00+09:00", 25000, 25040)
	t1.EndOdo, t1.EndReading = nil, domain.ReadingFailed
	t2 := odoTrip("T02", "2026-12-19T10:00:00+09:00", "2026-12-19T12:00:00+09:00", 25000, 25050)
	if got := eval(t2, domain.DefaultSettings, testNow, t1); got["TIME_OVERLAP"].Code == "" {
		t.Fatalf("later trip: %+v", got)
	}
	if got := eval(t1, domain.DefaultSettings, testNow, t2); got["TIME_OVERLAP"].Code == "" || got["DUPLICATE_TRIP"].Code != "" {
		t.Fatalf("empty arrival trip: %+v", got)
	}
	// An open trip (not arrived) is still left to OPEN_TOO_LONG.
	t1.EndedAt, t1.Status = nil, domain.TripInUse
	if got := eval(t2, domain.DefaultSettings, testNow, t1); got["TIME_OVERLAP"].Code != "" {
		t.Fatalf("open trip: %+v", got)
	}
}

func TestSmallRuleFixes(t *testing.T) {
	// Reversed times: TIME_REVERSED, not a "1분 미만" LONG_TRIP as well.
	tr := base()
	tr.StartedAt, tr.EndedAt = "2026-12-19T10:00:00+09:00", sp("2026-12-19T09:00:00+09:00")
	tr.StartOdo, tr.EndOdo = ip(1000), ip(1350)
	tr.OdoAi = domain.OdoAiPair{}
	if got := eval(tr, domain.DefaultSettings, testNow); got["TIME_REVERSED"].Code == "" || got["LONG_TRIP"].Code != "" {
		t.Fatalf("reversed: %+v", got)
	}
	// A real short-time long trip is still caught.
	tr.StartedAt, tr.EndedAt = "2026-12-19T09:00:00+09:00", sp("2026-12-19T09:10:00+09:00")
	if got := eval(tr, domain.DefaultSettings, testNow); !strings.Contains(got["LONG_TRIP"].Reason, "10분 동안 350km") {
		t.Fatalf("short long trip: %+v", got)
	}

	// The arrival photo was not read and the next start (or a person in
	// charge) closed the trip: CLOSED_BY_* says it, no MANUAL_ODO.
	for _, src := range []string{domain.SourceNextStart, domain.SourceAdmin} {
		c := base()
		c.OdoAi.End = nil // photo kept, nothing read
		c.EndOdoSource = src
		got := eval(c, domain.DefaultSettings, testNow)
		if got["MANUAL_ODO"].Code != "" {
			t.Fatalf("%s: %+v", src, got)
		}
	}
	// Typed by the driver after a failed reading: still MANUAL_ODO.
	c := base()
	c.OdoAi.End = nil
	if got := eval(c, domain.DefaultSettings, testNow); !strings.Contains(got["MANUAL_ODO"].Reason, "도착 사진에서 누적거리를 읽지 못해") {
		t.Fatalf("typed after failure: %+v", got)
	}

	// Both values empty and nothing being read: one line naming both.
	m := base()
	m.StartOdo, m.EndOdo, m.OdoAi = nil, nil, domain.OdoAiPair{}
	m.StartReading, m.EndReading = domain.ReadingFailed, domain.ReadingFailed
	if got := eval(m, domain.DefaultSettings, testNow); got["ODO_MISSING"].Reason != "출발·도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요." {
		t.Fatalf("both missing: %+v", got)
	}
	m.EndReading = domain.ReadingPending
	if got := eval(m, domain.DefaultSettings, testNow); got["ODO_MISSING"].Reason != "출발 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요." {
		t.Fatalf("start only: %+v", got)
	}
	m.StartOdo, m.EndReading = ip(25100), domain.ReadingFailed
	if got := eval(m, domain.DefaultSettings, testNow); got["ODO_MISSING"].Reason != "도착 누적 주행거리가 비어 있습니다. 사진을 보고 값을 넣어 주세요." {
		t.Fatalf("end only: %+v", got)
	}
}
