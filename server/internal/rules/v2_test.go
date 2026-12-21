package rules

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

func eval(t domain.Trip, s domain.AdminSettings, now time.Time, others ...domain.Trip) map[string]domain.TripCheck {
	out := map[string]domain.TripCheck{}
	for _, c := range Evaluate(Input{Trip: t, Others: others, Settings: s, Now: now}) {
		out[c.Code] = c
	}
	return out
}

// One place where the values do not follow is shown on the later trip
// only: no ODO_ORDER on the earlier trip when the later one reads
// ODO_BACKWARD against it.
func TestOneMismatchOneRow(t *testing.T) {
	a := base() // 25,100 → 25,150, 09:00–10:00
	b := domain.Trip{ID: "T05", VehicleID: "V01", Kind: "corporate", StartedAt: "2026-12-19T12:00:00+09:00",
		EndedAt: sp("2026-12-19T13:00:00+09:00"), StartOdo: ip(25120), EndOdo: ip(25130), StartPhotoHash: sp("x5"), EndPhotoHash: sp("y5")}
	if got := eval(a, domain.DefaultSettings, testNow, b); got["ODO_ORDER"].Code != "" {
		t.Fatalf("earlier trip flagged too: %+v", got)
	}
	got := eval(b, domain.DefaultSettings, testNow, a)
	if got["ODO_BACKWARD"].Level != LevelMismatch {
		t.Fatalf("later trip must carry it: %+v", got)
	}
	// A real gap after a correct trip is still caught on the later trip.
	c := b
	c.StartOdo, c.EndOdo = ip(25300), ip(25320)
	if got := eval(c, domain.DefaultSettings, testNow, a); got["ODO_GAP"].Code == "" {
		t.Fatalf("gap missed: %+v", got)
	}
	// Two trips overlapping in time: TIME_OVERLAP says it, no ODO_ORDER.
	d := b
	d.StartedAt, d.EndedAt = "2026-12-19T09:30:00+09:00", sp("2026-12-19T09:50:00+09:00")
	got = eval(a, domain.DefaultSettings, testNow, d)
	if got["TIME_OVERLAP"].Code == "" || got["ODO_ORDER"].Code != "" {
		t.Fatalf("overlap: %+v", got)
	}
}

// NFR-404: the previous trip is the one that arrived last, not the one
// that started last.
func TestPreviousTripByArrival(t *testing.T) {
	long := domain.Trip{ID: "T01", VehicleID: "V01", StartedAt: "2026-12-17T08:00:00+09:00", EndedAt: sp("2026-12-19T08:30:00+09:00"),
		StartOdo: ip(24000), EndOdo: ip(25100)}
	short := domain.Trip{ID: "T02", VehicleID: "V01", StartedAt: "2026-12-18T08:00:00+09:00", EndedAt: sp("2026-12-18T09:00:00+09:00"),
		StartOdo: ip(24500), EndOdo: ip(24520)}
	tr := base()
	if p := PreviousTrip(tr, []domain.Trip{short, long}); p == nil || p.ID != "T01" {
		t.Fatalf("previous = %+v", p)
	}
	if got := eval(tr, domain.DefaultSettings, testNow, short, long); got["ODO_GAP"].Code != "" || got["ODO_BACKWARD"].Code != "" {
		t.Fatalf("follows the trip that arrived last: %+v", got)
	}
	// A previous trip that arrived without a value has nothing to compare.
	long.EndOdo = nil
	if got := eval(tr, domain.DefaultSettings, testNow, long); got["ODO_GAP"].Code != "" || got["ODO_BACKWARD"].Code != "" {
		t.Fatalf("nil previous end: %+v", got)
	}
}

// A carried start value is the previous arrival by construction.
func TestCarriedStartSkipsContinuity(t *testing.T) {
	tr := base()
	tr.StartOdoSource = domain.SourceCarried
	tr.StartPhotoHash, tr.OdoAi.Start = nil, nil
	tr.StartPhotoPolicy = domain.PolicyConditional
	got := eval(tr, domain.DefaultSettings, testNow, prev(25000))
	if got["ODO_GAP"].Code != "" || got["START_PHOTO_MISSING"].Code != "" {
		t.Fatalf("carried: %+v", got)
	}
}

// POL-208: START_PHOTO_MISSING follows the policy stored at start.
func TestStartPhotoMissingPolicy(t *testing.T) {
	tr := base()
	tr.StartPhotoHash, tr.OdoAi.Start, tr.ManualReason = nil, nil, "계기판이 안 보임"
	tr.StartOdoSource = domain.SourceManual
	tr.StartPhotoPolicy = domain.PolicyConditional
	if got := eval(tr, domain.DefaultSettings, testNow, prev(25100)); got["START_PHOTO_MISSING"].Code != "" {
		t.Fatalf("no photo was required: %+v", got)
	}
	tr.StartPhotoConditions = []string{"hours_passed"}
	got := eval(tr, domain.DefaultSettings, testNow, prev(25100))
	if c := got["START_PHOTO_MISSING"]; c.Code == "" || !strings.Contains(c.Reason, "계기판이 안 보임") {
		t.Fatalf("required by a condition: %+v", got)
	}
	// Older trips have no policy: "always".
	old := base()
	old.StartPhotoHash, old.OdoAi.Start = nil, nil
	if got := eval(old, domain.DefaultSettings, testNow, prev(25100)); got["START_PHOTO_MISSING"].Code == "" {
		t.Fatalf("older trip: %+v", got)
	}
	// Changing the setting later does not change a stored trip.
	s := domain.DefaultSettings
	s.StartPhotoPolicy = domain.PolicyAlways
	tr.StartPhotoConditions = []string{}
	if got := eval(tr, s, testNow, prev(25100)); got["START_PHOTO_MISSING"].Code != "" {
		t.Fatalf("POL-208: %+v", got)
	}
}

// POL-204: daily distance × days, speed rules unchanged.
func TestLongTripDays(t *testing.T) {
	tr := base()
	tr.OdoAi.End = nil
	tr.EndedAt, tr.EndOdo = sp("2026-12-20T18:00:00+09:00"), ip(25100+1300) // 33h → 2 days
	if got := eval(tr, domain.DefaultSettings, testNow); got["LONG_TRIP"].Code != "" {
		t.Fatalf("1,300km in 2 days under 2×700: %+v", got)
	}
	tr.EndOdo = ip(25100 + 1450)
	got := eval(tr, domain.DefaultSettings, testNow)
	want := "2일 동안 1,450km는 기준 1,400km보다 깁니다. 출발·도착 누적 주행거리를 확인해 주세요."
	if got["LONG_TRIP"].Reason != want {
		t.Fatalf("reason %q", got["LONG_TRIP"].Reason)
	}
	// 23:50 → 00:10 counts as one day.
	n := base()
	n.StartedAt, n.EndedAt = "2026-12-18T23:50:00+09:00", sp("2026-12-19T00:10:00+09:00")
	if TripDays(n) != 1 {
		t.Fatalf("days = %d", TripDays(n))
	}
	// The daily value comes from the settings.
	s := domain.DefaultSettings
	s.LongTripDailyKm = 600
	tr.EndOdo = ip(25100 + 1250)
	if got := eval(tr, s, testNow); got["LONG_TRIP"].Code == "" {
		t.Fatalf("2×600 setting: %+v", got)
	}
	// Speed: 400km in one hour is still flagged on a long trip.
	f := base()
	f.OdoAi.End = nil
	f.EndOdo = ip(25500)
	if got := eval(f, domain.DefaultSettings, testNow); !strings.Contains(got["LONG_TRIP"].Reason, "평균 시속") {
		t.Fatalf("speed: %+v", got)
	}
}

// POL-211: an empty value waiting for a reading is not flagged; a failed
// one is.
func TestOdoMissing(t *testing.T) {
	tr := base()
	tr.EndOdo, tr.OdoAi.End = nil, nil
	tr.EndReading = domain.ReadingPending
	tr.EndOdoSource = domain.SourcePhoto
	if got := eval(tr, domain.DefaultSettings, testNow); got["ODO_MISSING"].Code != "" {
		t.Fatalf("pending: %+v", got)
	}
	tr.EndReading = domain.ReadingFailed
	if got := eval(tr, domain.DefaultSettings, testNow); got["ODO_MISSING"].Code == "" {
		t.Fatalf("failed: %+v", got)
	}
	open := base()
	open.EndedAt, open.EndOdo, open.Status = nil, nil, domain.TripInUse
	open.StartOdo, open.StartReading = nil, domain.ReadingFailed
	if got := eval(open, domain.DefaultSettings, testNow); !strings.Contains(got["ODO_MISSING"].Reason, "출발") {
		t.Fatalf("start: %+v", got)
	}
}

// POL-202: a trip closed by the next start value, and the closing trip
// cancelled afterwards.
func TestClosedByNext(t *testing.T) {
	a := base()
	a.EndPhotoHash, a.OdoAi.End = nil, nil
	a.EndOdoSource = domain.SourceNextStart
	a.ClosedBy = &domain.TripClosure{EmployeeID: "E03", EmployeeName: "다음사람", TripID: "T50"}
	next := domain.Trip{ID: "T50", VehicleID: "V01", StartedAt: "2026-12-19T12:00:00+09:00", StartOdo: ip(25150), Status: domain.TripInUse}
	got := eval(a, domain.DefaultSettings, testNow, next)
	if got["CLOSED_BY_NEXT"].Reason != "도착 기록이 없어 다음 운행 출발 25,150km로 마무리했습니다." || got["MANUAL_ODO"].Code != "" {
		t.Fatalf("closed: %+v", got)
	}
	next.Status = domain.TripCancelled
	got = eval(a, domain.DefaultSettings, testNow, next)
	if !strings.Contains(got["CLOSING_TRIP_CANCELLED"].Reason, "12/19 12:00 출발 운행이 취소되었습니다") {
		t.Fatalf("cancelled closer: %+v", got)
	}
}

// POL-202: why the previous trip could not be closed.
func TestCloseFailed(t *testing.T) {
	open := base()
	open.EndedAt, open.EndOdo, open.EndPhotoHash, open.OdoAi.End, open.Status = nil, nil, nil, nil, domain.TripInUse
	next := domain.Trip{ID: "T50", VehicleID: "V01", StartedAt: "2026-12-19T12:00:00+09:00", StartOdo: ip(25050), Status: domain.TripInUse}
	open.CloseBlock = &domain.CloseBlock{TripID: "T50", Code: domain.CloseStartSmaller, StartOdo: 25050, StartedAt: next.StartedAt}
	got := eval(open, domain.DefaultSettings, testNow, next)
	if !strings.Contains(got["CLOSE_FAILED"].Reason, "25,050km가 이 운행 출발 25,100km보다 작아") || got["OPEN_TOO_LONG"].Code != "" {
		t.Fatalf("smaller: %+v", got)
	}
	// The closing attempt was cancelled: back to OPEN_TOO_LONG causes.
	next.Status = domain.TripCancelled
	if got := eval(open, domain.DefaultSettings, testNow, next); got["CLOSE_FAILED"].Code != "" {
		t.Fatalf("cancelled attempt: %+v", got)
	}
}

// POL-210: no destination N days after arriving.
func TestOrganizeOverdue(t *testing.T) {
	tr := base()
	tr.Destination = ""
	if got := eval(tr, domain.DefaultSettings, time.Date(2026, 12, 22, 9, 0, 0, 0, domain.KST)); got["ORGANIZE_OVERDUE"].Code != "" {
		t.Fatalf("2 days: %+v", got)
	}
	got := eval(tr, domain.DefaultSettings, time.Date(2026, 12, 22, 10, 0, 0, 0, domain.KST))
	if got["ORGANIZE_OVERDUE"].Level != LevelInfo || got["ORGANIZE_OVERDUE"].Reason != "도착 후 3일이 지났는데 도착지가 비어 있습니다. 사용자에게 정리를 요청해 주세요." {
		t.Fatalf("3 days: %+v", got)
	}
	Apply(&tr, nil, nil, domain.DefaultSettings, time.Date(2026, 12, 22, 10, 0, 0, 0, domain.KST))
	if tr.Level != LevelOK || tr.ReasonWord != "" || tr.ReasonMore != 0 {
		t.Fatalf("ORGANIZE_OVERDUE alone must keep level=ok and empty reasonWord, got level=%q word=%q more=%d",
			tr.Level, tr.ReasonWord, tr.ReasonMore)
	}
	s := domain.DefaultSettings
	s.OrganizeDays = 5
	if got := eval(tr, s, time.Date(2026, 12, 22, 10, 0, 0, 0, domain.KST)); got["ORGANIZE_OVERDUE"].Code != "" {
		t.Fatalf("setting: %+v", got)
	}
	tr.Destination = "고객사"
	if got := eval(tr, domain.DefaultSettings, time.Date(2027, 1, 22, 10, 0, 0, 0, domain.KST)); got["ORGANIZE_OVERDUE"].Code != "" {
		t.Fatalf("organized: %+v", got)
	}
}

func TestOrganizeStatus(t *testing.T) {
	tr := base()
	tr.Destination = "고객사"
	if s := OrganizeStatus(tr); s != domain.OrganizeDone {
		t.Fatal(s)
	}
	tr.Checks = []domain.TripCheck{{Code: "ODO_REVERSED"}}
	if s := OrganizeStatus(tr); s != domain.OrganizePending {
		t.Fatalf("late reversed: %s", s)
	}
	tr.OrganizedAt = sp("2026-12-19T12:00:00+09:00")
	if s := OrganizeStatus(tr); s != domain.OrganizeDone {
		t.Fatalf("seen by a person: %s", s)
	}
	tr.Destination = ""
	if s := OrganizeStatus(tr); s != domain.OrganizePending {
		t.Fatal(s)
	}
	tr.EndedAt, tr.Status = nil, domain.TripInUse
	if s := OrganizeStatus(tr); s != domain.OrganizeInUse {
		t.Fatal(s)
	}
	tr.Status = domain.TripCancelled
	if s := OrganizeStatus(tr); s != "" {
		t.Fatal(s)
	}
}

// NFR-402: a trip stored before v2 (startOdo a number, no v2 fields) reads
// and is judged as before.
func TestOldDocumentReads(t *testing.T) {
	raw := `{"id":"T01","vehicleId":"V01","kind":"corporate","startedAt":"2026-12-19T09:00:00+09:00",
	 "endedAt":"2026-12-19T10:00:00+09:00","startOdo":25100,"endOdo":25150,"startPhotoHash":"aaa","endPhotoHash":"bbb",
	 "waypoint":"A사, B사","fuel":{"liters":30.5,"amount":50000,"card":"corporate"},"destination":"C사","status":"completed"}`
	var tr domain.Trip
	if err := json.Unmarshal([]byte(raw), &tr); err != nil {
		t.Fatal(err)
	}
	if tr.StartOdo == nil || *tr.StartOdo != 25100 || tr.StartSource() != domain.SourcePhoto || tr.EndSource() != domain.SourcePhoto || tr.Policy() != domain.PolicyAlways {
		t.Fatalf("old doc: %+v", tr)
	}
	if stops := tr.StopList(); len(stops) != 2 || stops[1] != "B사" {
		t.Fatalf("stops %v", stops)
	}
	if fs := tr.FuelList(); len(fs) != 1 || *fs[0].Amount != 50000 {
		t.Fatalf("fuels %+v", fs)
	}
	Apply(&tr, nil, nil, domain.DefaultSettings, testNow)
	if tr.DistanceKm == nil || *tr.DistanceKm != 50 || tr.OrganizeStatus != domain.OrganizeDone {
		t.Fatalf("judged: %+v", tr)
	}
}
