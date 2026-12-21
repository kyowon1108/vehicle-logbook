package rules

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

// testNow is the same day as base(), before 19:00.
var testNow = time.Date(2026, 12, 19, 11, 0, 0, 0, domain.KST)

func ip(n int) *int       { return &n }
func sp(s string) *string { return &s }
func ai(v *int, conf, read string) *domain.OdoAi {
	return &domain.OdoAi{Value: v, Confidence: conf, DisplayRead: read}
}

// base is a clean corporate trip on V01: 25,100 → 25,150, 09:00–10:00.
func base() domain.Trip {
	return domain.Trip{
		ID: "T99", VehicleID: "V01", Kind: "corporate", PlateNo: "12가3456",
		StartedAt: "2026-12-19T09:00:00+09:00", EndedAt: sp("2026-12-19T10:00:00+09:00"),
		StartOdo: ip(25100), EndOdo: ip(25150),
		StartPhotoHash: sp("aaa"), EndPhotoHash: sp("bbb"),
		StartPhotoTakenAt: sp("2026-12-19T09:00:00+09:00"), EndPhotoTakenAt: sp("2026-12-19T10:00:00+09:00"),
		OdoAi: domain.OdoAiPair{Start: ai(ip(25100), "high", "ODO"), End: ai(ip(25150), "high", "ODO")},
	}
}

// prev is the trip right before base on the same vehicle, ending at endOdo.
func prev(endOdo int) domain.Trip {
	return domain.Trip{
		ID: "T01", VehicleID: "V01", Kind: "corporate",
		StartedAt: "2026-12-19T07:00:00+09:00", EndedAt: sp("2026-12-19T08:00:00+09:00"),
		StartOdo: ip(endOdo - 10), EndOdo: ip(endOdo),
		StartPhotoHash: sp("p1"), EndPhotoHash: sp("p2"),
	}
}

func codes(cs []domain.TripCheck) map[string]string {
	m := map[string]string{}
	for _, c := range cs {
		m[c.Code] = c.Level
	}
	return m
}

func run(t domain.Trip, others ...domain.Trip) (map[string]string, []domain.TripCheck) {
	cs := Evaluate(Input{Trip: t, Others: others, Settings: domain.DefaultSettings, Now: testNow})
	return codes(cs), cs
}

func TestCleanTripHasNoChecks(t *testing.T) {
	got, cs := run(base(), prev(25100))
	if len(got) != 0 {
		t.Fatalf("want no checks, got %+v", cs)
	}
	if LevelOf(cs) != LevelOK {
		t.Fatal("level should be ok")
	}
}

func TestCodes(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*domain.Trip)
		others []domain.Trip
		code   string
		level  string
		absent bool
	}{
		{"odo reversed", func(x *domain.Trip) { x.EndOdo = ip(25090); x.OdoAi.End = nil }, nil, "ODO_REVERSED", LevelMismatch, false},
		{"time reversed", func(x *domain.Trip) { x.EndedAt = sp("2026-12-19T08:59:00+09:00") }, nil, "TIME_REVERSED", LevelMismatch, false},
		{"time equal", func(x *domain.Trip) { x.EndedAt = sp(x.StartedAt) }, nil, "TIME_REVERSED", LevelMismatch, false},
		{"same photo", func(x *domain.Trip) { x.EndPhotoHash = sp("aaa") }, nil, "DUPLICATE_PHOTO", LevelMismatch, false},
		{"photo of other trip", func(x *domain.Trip) { x.StartPhotoHash = sp("p2") }, []domain.Trip{prev(25100)}, "DUPLICATE_PHOTO", LevelCheck, false},
		{"time overlap", func(x *domain.Trip) {}, []domain.Trip{{ID: "T05", VehicleID: "V01", StartedAt: "2026-12-19T09:30:00+09:00", EndedAt: sp("2026-12-19T11:00:00+09:00"), StartOdo: ip(25300), EndOdo: ip(25320)}}, "TIME_OVERLAP", LevelMismatch, false},
		{"overlap other vehicle ignored", func(x *domain.Trip) {}, []domain.Trip{{ID: "T05", VehicleID: "V02", StartedAt: "2026-12-19T09:30:00+09:00", EndedAt: sp("2026-12-19T11:00:00+09:00"), StartOdo: ip(25300), EndOdo: ip(25320)}}, "TIME_OVERLAP", "", true},
		{"duplicate trip", func(x *domain.Trip) {}, []domain.Trip{{ID: "T05", VehicleID: "V01", StartedAt: "2026-12-19T09:00:00+09:00", EndedAt: sp("2026-12-19T10:00:00+09:00"), StartOdo: ip(25100), EndOdo: ip(25150)}}, "DUPLICATE_TRIP", LevelCheck, false},
		{"gap within 1km ignored", func(x *domain.Trip) {}, []domain.Trip{prev(25099)}, "ODO_GAP", "", true},
		{"gap 3km ignored", func(x *domain.Trip) {}, []domain.Trip{prev(25097)}, "ODO_GAP", "", true},
		{"gap 5km ignored", func(x *domain.Trip) {}, []domain.Trip{prev(25095)}, "ODO_GAP", "", true},
		{"gap 6km", func(x *domain.Trip) {}, []domain.Trip{prev(25094)}, "ODO_GAP", LevelCheck, false},
		{"gap 43km", func(x *domain.Trip) {}, []domain.Trip{prev(25057)}, "ODO_GAP", LevelCheck, false},
		{"backward 1km ignored", func(x *domain.Trip) {}, []domain.Trip{prev(25101)}, "ODO_BACKWARD", "", true},
		{"backward 2km is mismatch", func(x *domain.Trip) {}, []domain.Trip{prev(25102)}, "ODO_BACKWARD", LevelMismatch, false},
		{"ai edited by 1km is info", func(x *domain.Trip) { x.OdoAi.End = ai(ip(25151), "high", "ODO") }, nil, "AI_EDITED", LevelInfo, false},
		{"ai edited by 2km is info", func(x *domain.Trip) { x.OdoAi.End = ai(ip(25152), "high", "ODO") }, nil, "AI_EDITED", LevelInfo, false},
		{"ai edited by 3km is check", func(x *domain.Trip) { x.OdoAi.End = ai(ip(25153), "high", "ODO") }, nil, "AI_EDITED", LevelCheck, false},
		{"ai edited", func(x *domain.Trip) { x.OdoAi.End = ai(ip(25170), "high", "ODO") }, nil, "AI_EDITED", LevelCheck, false},
		{"ai edited by 1000+ is mismatch", func(x *domain.Trip) { x.OdoAi.End = ai(ip(26150), "high", "ODO") }, nil, "AI_EDITED", LevelMismatch, false},
		{"low confidence", func(x *domain.Trip) { x.OdoAi.Start.Confidence = "low" }, nil, "LOW_CONFIDENCE", LevelCheck, false},
		{"trip meter read with high confidence", func(x *domain.Trip) { x.OdoAi.End.DisplayRead = "TRIP" }, nil, "LOW_CONFIDENCE", LevelCheck, false},
		{"range read with high confidence", func(x *domain.Trip) { x.OdoAi.Start.DisplayRead = "RANGE" }, nil, "LOW_CONFIDENCE", LevelCheck, false},
		{"medium confidence ok", func(x *domain.Trip) { x.OdoAi.Start.Confidence = "medium" }, nil, "LOW_CONFIDENCE", "", true},
		{"manual odo (range read)", func(x *domain.Trip) { x.OdoAi.End = ai(nil, "low", "RANGE") }, nil, "MANUAL_ODO", LevelCheck, false},
		{"start photo missing", func(x *domain.Trip) { x.StartPhotoHash = nil; x.OdoAi.Start = nil; x.ManualReason = "배터리 방전" }, nil, "START_PHOTO_MISSING", LevelCheck, false},
		{"long trip corporate", func(x *domain.Trip) {
			x.EndOdo = ip(25801) // 701km in a day: over the 700km daily default
			x.EndedAt = sp("2026-12-19T19:00:00+09:00")
			x.OdoAi.End = nil
			x.EndPhotoHash = sp("bbb")
		}, nil, "LONG_TRIP", LevelCheck, false},
		{"corporate 400km over 10h ok", func(x *domain.Trip) {
			x.EndOdo = ip(25500)
			x.EndedAt = sp("2026-12-19T19:00:00+09:00")
			x.OdoAi.End = nil
		}, nil, "LONG_TRIP", "", true},
		{"long trip personal", func(x *domain.Trip) {
			x.Kind = "personal"
			x.EndOdo = ip(25401)
			x.EndedAt = sp("2026-12-19T19:00:00+09:00")
			x.OdoAi.End = nil
		}, nil, "LONG_TRIP", LevelCheck, false},
		{"too fast", func(x *domain.Trip) { x.EndOdo = ip(25220); x.OdoAi.End = nil }, nil, "LONG_TRIP", LevelCheck, false},
		{"short trip skips speed rule", func(x *domain.Trip) {
			x.EndOdo = ip(25130)
			x.EndedAt = sp("2026-12-19T09:10:00+09:00")
			x.OdoAi.End = nil
		}, nil, "LONG_TRIP", "", true},
		{"500km in 5 minutes", func(x *domain.Trip) {
			x.EndOdo = ip(25600)
			x.EndedAt = sp("2026-12-19T09:05:00+09:00")
			x.OdoAi.End = nil
		}, nil, "LONG_TRIP", LevelCheck, false},
		{"300km in 5 minutes not flagged", func(x *domain.Trip) {
			x.EndOdo = ip(25400)
			x.EndedAt = sp("2026-12-19T09:05:00+09:00")
			x.OdoAi.End = nil
		}, nil, "LONG_TRIP", "", true},
		// One mismatch, one row: the later trip reads ODO_BACKWARD against
		// this one, so this one stays clean (TestOneMismatchOneRow).
		{"odo past next trip start", func(x *domain.Trip) {}, []domain.Trip{{ID: "T05", VehicleID: "V01", StartedAt: "2026-12-19T12:00:00+09:00", EndedAt: sp("2026-12-19T13:00:00+09:00"), StartOdo: ip(25120), EndOdo: ip(25130)}}, "ODO_ORDER", "", true},
		// The next trip started before this one arrived (this one entered
		// late): its own continuity check cannot see it, ODO_ORDER does.
		{"odo past next trip start, next started before arrival", func(x *domain.Trip) {}, []domain.Trip{{ID: "T05", VehicleID: "V01", StartedAt: "2026-12-19T09:30:00+09:00", StartOdo: ip(25120), Status: domain.TripInUse}}, "ODO_ORDER", LevelMismatch, false},
		{"next trip within 1km ok", func(x *domain.Trip) {}, []domain.Trip{{ID: "T05", VehicleID: "V01", StartedAt: "2026-12-19T12:00:00+09:00", EndedAt: sp("2026-12-19T13:00:00+09:00"), StartOdo: ip(25149), EndOdo: ip(25160)}}, "ODO_ORDER", "", true},
		{"end photo missing reason", func(x *domain.Trip) {
			x.EndPhotoHash = nil
			x.OdoAi.End = nil
			x.EndPhotoMissingReason = "계기판 고장"
		}, nil, "MANUAL_ODO", LevelCheck, false},
		{"zero distance", func(x *domain.Trip) { x.EndOdo = ip(25100); x.OdoAi.End = nil }, nil, "ZERO_DISTANCE", LevelCheck, false},
		{"exif missing personal", func(x *domain.Trip) { x.Kind = "personal"; x.EndPhotoTakenAt = nil }, nil, "EXIF_MISSING", LevelCheck, false},
		{"exif from another day", func(x *domain.Trip) { x.Kind = "personal"; x.StartPhotoTakenAt = sp("2026-12-18T09:00:00+09:00") }, nil, "EXIF_MISMATCH", LevelCheck, false},
		{"exif after trip by a day", func(x *domain.Trip) { x.Kind = "personal"; x.EndPhotoTakenAt = sp("2026-12-20T10:00:00+09:00") }, nil, "EXIF_MISMATCH", LevelCheck, false},
		{"exif within a day ok", func(x *domain.Trip) { x.Kind = "personal"; x.StartPhotoTakenAt = sp("2026-12-18T09:00:01+09:00") }, nil, "EXIF_MISMATCH", "", true},
		{"exif other day corporate ignored", func(x *domain.Trip) { x.StartPhotoTakenAt = sp("2026-12-10T09:00:00+09:00") }, nil, "EXIF_MISMATCH", "", true},
		{"exif missing corporate ignored", func(x *domain.Trip) { x.EndPhotoTakenAt = nil }, nil, "EXIF_MISSING", "", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			tr := base()
			c.mutate(&tr)
			got, cs := run(tr, c.others...)
			lv, ok := got[c.code]
			if c.absent {
				if ok {
					t.Fatalf("%s should be absent, got %+v", c.code, cs)
				}
				return
			}
			if !ok || lv != c.level {
				t.Fatalf("want %s/%s, got %+v", c.code, c.level, cs)
			}
		})
	}
}

func TestOpenTripOnlyStartSide(t *testing.T) {
	tr := base()
	tr.EndedAt, tr.EndOdo, tr.EndPhotoHash, tr.OdoAi.End = nil, nil, nil, nil
	got, cs := run(tr, prev(25100))
	if len(got) != 0 {
		t.Fatalf("open clean trip should have no checks: %+v", cs)
	}
}

func TestGapNamesReservationHolder(t *testing.T) {
	tr := base()
	res := []domain.Reservation{{VehicleID: "V01", EmployeeName: "정유나", StartAt: "2026-12-19T08:10:00+09:00", EndAt: "2026-12-19T08:50:00+09:00", Status: "returned"}}
	cs := Evaluate(Input{Trip: tr, Others: []domain.Trip{prev(25057)}, Reservations: res, Settings: domain.DefaultSettings, Now: testNow})
	if len(cs) != 1 || cs[0].Code != "ODO_GAP" {
		t.Fatalf("got %+v", cs)
	}
	want := "직전 도착 25,057km와 출발 25,100km 사이 43km의 기록이 없습니다. 그 시간 예약자: 정유나(08:10~08:50)."
	if cs[0].Reason != want {
		t.Fatalf("reason\n got %q\nwant %q", cs[0].Reason, want)
	}
}

func TestOrderMismatchFirst(t *testing.T) {
	tr := base()
	tr.OdoAi.Start.Confidence = "low"
	tr.OdoAi.End = ai(ip(25152), "high", "ODO") // 2km diff → info
	tr.EndPhotoHash = sp("aaa")                 // same photo → mismatch
	_, cs := run(tr)
	if len(cs) != 3 || cs[0].Level != LevelMismatch || cs[1].Level != LevelCheck || cs[2].Level != LevelInfo {
		t.Fatalf("order wrong: %+v", cs)
	}
}

func TestLevelOfIgnoresInfo(t *testing.T) {
	tr := base()
	tr.OdoAi.End = ai(ip(25152), "high", "ODO") // 2km diff → info only
	Apply(&tr, nil, nil, domain.DefaultSettings, testNow)
	if len(tr.Checks) != 1 || tr.Checks[0].Code != "AI_EDITED" || tr.Checks[0].Level != LevelInfo {
		t.Fatalf("want sole AI_EDITED info check, got %+v", tr.Checks)
	}
	if tr.Level != LevelOK || tr.ReasonWord != "" || tr.ReasonMore != 0 {
		t.Fatalf("info-only trip must have level=ok and empty reasonSummary, got level=%q word=%q more=%d",
			tr.Level, tr.ReasonWord, tr.ReasonMore)
	}
}

func TestApplyFillsDerivedFields(t *testing.T) {
	tr := base()
	tr.OdoAi.End = ai(ip(25170), "high", "ODO")
	Apply(&tr, nil, nil, domain.DefaultSettings, testNow)
	if tr.DistanceKm == nil || *tr.DistanceKm != 50 || !tr.UserEdited || tr.Level != LevelCheck {
		t.Fatalf("got distance=%v edited=%v level=%s", tr.DistanceKm, tr.UserEdited, tr.Level)
	}
}

// The fixture's invalid examples must raise the code they were written for,
// when judged against the valid fixture trips.
func TestInvalidFixtures(t *testing.T) {
	load := func(name string) []domain.Trip {
		b, err := os.ReadFile("../seed/fixtures/" + name)
		if err != nil {
			t.Fatal(err)
		}
		var ts []domain.Trip
		if err := json.Unmarshal(b, &ts); err != nil {
			t.Fatal(err)
		}
		return ts
	}
	valid := load("trips.json")
	for _, x := range load("invalidTrips.json") {
		want := x.Checks[0].Code
		var others []domain.Trip
		for _, v := range valid {
			if v.ID != "T01" || want == "DUPLICATE_TRIP" {
				others = append(others, v)
			}
		}
		got, cs := run(x, others...)
		wantLevel := x.Checks[0].Level
		if got[want] != wantLevel {
			t.Errorf("%s: want %s %s, got %+v", x.ID, want, wantLevel, cs)
		}
	}
}

func TestOpenTooLong(t *testing.T) {
	open := base()
	open.EndedAt, open.EndOdo, open.EndPhotoHash, open.OdoAi.End = nil, nil, nil, nil
	open.Status = domain.TripInUse
	at := func(h, m int) time.Time { return time.Date(2026, 12, 19, h, m, 0, 0, domain.KST) }
	has := func(tr domain.Trip, others []domain.Trip, res []domain.Reservation, now time.Time) bool {
		cs := Evaluate(Input{Trip: tr, Others: others, Reservations: res, Settings: domain.DefaultSettings, Now: now})
		_, ok := codes(cs)["OPEN_TOO_LONG"]
		return ok
	}
	if has(open, nil, nil, at(12, 0)) {
		t.Fatal("not yet too long at 12:00")
	}
	// Unified deadline without reservation: 18:00 on the planned return day.
	if has(open, nil, nil, at(18, 0)) {
		t.Fatal("same day 18:00 is not yet past the return deadline")
	}
	if !has(open, nil, nil, at(18, 1)) {
		t.Fatal("past 18:00 on return day")
	}
	// A trip of several days: not before 18:00 on its return day.
	trip := open
	trip.ReturnDate = "2026-12-21"
	if has(trip, nil, nil, time.Date(2026, 12, 21, 18, 0, 0, 0, domain.KST)) {
		t.Fatal("multi-day trip flagged before 18:00 on its return day")
	}
	if !has(trip, nil, nil, time.Date(2026, 12, 21, 18, 1, 0, 0, domain.KST)) {
		t.Fatal("multi-day trip past 18:00 on its return day")
	}
	rid := "R05"
	withRes := open
	withRes.ReservationID = &rid
	res := []domain.Reservation{{ID: "R05", EndAt: "2026-12-19T10:00:00+09:00"}}
	if has(withRes, nil, res, at(10, 29)) || !has(withRes, nil, res, at(10, 30)) {
		t.Fatal("reservation endAt + 30min")
	}
	later := domain.Trip{ID: "T50", VehicleID: "V01", StartedAt: "2026-12-19T10:00:00+09:00", StartOdo: ip(25130), Status: domain.TripInUse}
	if !has(open, []domain.Trip{later}, nil, at(10, 5)) {
		t.Fatal("later trip on same vehicle started")
	}
	later.Status = domain.TripCancelled
	if has(open, []domain.Trip{later}, nil, at(10, 5)) {
		t.Fatal("cancelled later trip must be ignored")
	}
	done := base()
	if has(done, nil, nil, at(23, 0)) {
		t.Fatal("completed trip never OPEN_TOO_LONG")
	}
	// RefreshOpen adds and removes the code at read time.
	tr := open
	RefreshOpen(&tr, nil, nil, domain.DefaultSettings, time.Date(2026, 12, 20, 9, 0, 0, 0, domain.KST))
	want := "돌아오는 날(12/19 18:00)에서 15시간이 지났는데 도착 기록이 없습니다. 사용자에게 도착 기록이나 취소를 요청해 주세요."
	if tr.Level != LevelCheck || tr.Checks[len(tr.Checks)-1].Reason != want {
		t.Fatalf("refresh: %+v", tr.Checks)
	}
	RefreshOpen(&tr, nil, nil, domain.DefaultSettings, at(12, 0))
	if _, ok := codes(tr.Checks)["OPEN_TOO_LONG"]; ok {
		t.Fatalf("refresh must drop it: %+v", tr.Checks)
	}
}

func TestCancelledTripsIgnoredForContinuity(t *testing.T) {
	p := prev(25057)
	p.Status = domain.TripCancelled
	got, cs := run(base(), p)
	if len(got) != 0 {
		t.Fatalf("cancelled previous trip should be ignored: %+v", cs)
	}
}

// T90 (demo mismatch) carries checks computed by these rules.
func TestT90FixtureChecks(t *testing.T) {
	b, err := os.ReadFile("../seed/fixtures/trips.json")
	if err != nil {
		t.Fatal(err)
	}
	var ts []domain.Trip
	json.Unmarshal(b, &ts)
	var t90 domain.Trip
	for _, x := range ts {
		if x.ID == "T90" {
			t90 = x
		}
	}
	got := Evaluate(Input{Trip: t90, Others: ts, Settings: domain.DefaultSettings, Now: testNow})
	if len(got) != len(t90.Checks) {
		t.Fatalf("got %+v want %+v", got, t90.Checks)
	}
	for i := range got {
		if got[i] != t90.Checks[i] {
			t.Fatalf("check %d: got %+v want %+v", i, got[i], t90.Checks[i])
		}
	}
}

// B-08: an in_use trip in between must not hide the gap to the last completed trip.
func TestGapSkipsOpenTripInBetween(t *testing.T) {
	open := domain.Trip{ID: "T02", VehicleID: "V01", Kind: "corporate", StartedAt: "2026-12-19T08:30:00+09:00", StartOdo: ip(25060), Status: domain.TripInUse}
	got, cs := run(base(), prev(25057), open)
	if got["ODO_GAP"] != LevelCheck {
		t.Fatalf("want ODO_GAP vs last completed trip, got %+v", cs)
	}
	got, cs = run(base(), prev(25200), open)
	if got["ODO_BACKWARD"] == "" {
		t.Fatalf("want ODO_BACKWARD vs last completed trip, got %+v", cs)
	}
}

// B-03: holders of the previous/this trip's reservation are not blamed.
func TestGapIgnoresHoldersWithTrips(t *testing.T) {
	tr := base()
	tr.EmployeeID, tr.ReservationID = "E02", sp("R2")
	p := prev(25057)
	p.EmployeeID, p.ReservationID = "E01", sp("R1")
	res := []domain.Reservation{
		{ID: "R1", VehicleID: "V01", EmployeeID: "E01", EmployeeName: "앞사람", StartAt: "2026-12-19T07:00:00+09:00", EndAt: "2026-12-19T08:30:00+09:00", Status: "returned", TripID: sp("T01")},
		{ID: "R2", VehicleID: "V01", EmployeeID: "E02", EmployeeName: "뒷사람", StartAt: "2026-12-19T08:40:00+09:00", EndAt: "2026-12-19T10:00:00+09:00", Status: "in_use"},
		{ID: "R3", VehicleID: "V01", EmployeeID: "E03", EmployeeName: "빈칸", StartAt: "2026-12-19T08:10:00+09:00", EndAt: "2026-12-19T08:35:00+09:00", Status: "active"},
	}
	cs := Evaluate(Input{Trip: tr, Others: []domain.Trip{p}, Reservations: res, Settings: domain.DefaultSettings, Now: testNow})
	if len(cs) != 1 || cs[0].Code != "ODO_GAP" {
		t.Fatalf("got %+v", cs)
	}
	want := "직전 도착 25,057km와 출발 25,100km 사이 43km의 기록이 없습니다. 그 시간 예약자: 빈칸(08:10~08:35)."
	if cs[0].Reason != want {
		t.Fatalf("reason\n got %q\nwant %q", cs[0].Reason, want)
	}
}

// B-07: "" photo hash means no photo (START_PHOTO_MISSING still fires).
func TestEmptyPhotoHashIsMissing(t *testing.T) {
	tr := base()
	tr.StartPhotoHash, tr.StartPhotoURL = sp(""), sp("")
	got, cs := run(tr, prev(25100))
	if got["START_PHOTO_MISSING"] == "" {
		t.Fatalf("want START_PHOTO_MISSING, got %+v", cs)
	}
}
