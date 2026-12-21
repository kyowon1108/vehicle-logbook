package rules

import (
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

func corpDayTrip(id, car, model, dayStr, dest string, startOdo, dist int) domain.Trip {
	sh := "h-" + id + "-s"
	eh := "h-" + id + "-e"
	startAt := dayStr + "T09:00:00+09:00"
	endAt := dayStr + "T11:00:00+09:00"
	endOdo := startOdo + dist
	return domain.Trip{
		ID: id, VehicleID: car, Kind: "corporate", PlateNo: "12가3456", Model: model,
		EmployeeID: "E01", Destination: dest,
		StartedAt: startAt, EndedAt: &endAt,
		StartOdo: ip(startOdo), EndOdo: ip(endOdo),
		StartOdoSource: domain.SourcePhoto, EndOdoSource: domain.SourcePhoto,
		StartPhotoHash: &sh, EndPhotoHash: &eh,
		OdoAi:  domain.OdoAiPair{Start: ai(ip(startOdo), "high", "ODO"), End: ai(ip(endOdo), "high", "ODO")},
		Status: domain.TripCompleted,
	}
}

func TestUsualFar(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, domain.KST)
	// Different vehicles/models and spacing/brackets in destination all share one baseline.
	b1 := corpDayTrip("T01", "V01", "K5", "2026-11-01", "평택 사업장", 10000, 45)
	b2 := corpDayTrip("T02", "V02", "쏘나타", "2026-11-15", "평택사업장", 20000, 46)
	b3 := corpDayTrip("T03", "V03", "카니발", "2026-12-01", "평택(사업장)", 30000, 47)

	// Fewer than 3 baseline trips → not judged, no usualDistanceKm.
	cur := corpDayTrip("T10", "V01", "K5", "2026-12-18", "평택 사업장", 11000, 132)
	if got := eval(cur, domain.DefaultSettings, now, b1, b2); got["USUAL_FAR"].Code != "" {
		t.Fatalf("2 baseline trips should not flag USUAL_FAR: %+v", got)
	}
	if u := UsualDistance(cur, []domain.Trip{b1, b2}); u != nil {
		t.Fatalf("want nil usualDistance with 2 trips, got %v", *u)
	}

	// 3 baseline trips (median 46km) + 132km → USUAL_FAR(check) with exact reason.
	Apply(&cur, []domain.Trip{b1, b2, b3}, nil, domain.DefaultSettings, now)
	if cur.UsualDistanceKm == nil || *cur.UsualDistanceKm != 46 {
		t.Fatalf("usualDistanceKm = %v, want 46", cur.UsualDistanceKm)
	}
	got := byCode(cur.Checks)
	wantReason := "평택 사업장 운행은 보통 약 46km인데 이번에는 132km입니다."
	if got["USUAL_FAR"].Level != LevelCheck || got["USUAL_FAR"].Reason != wantReason {
		t.Fatalf("USUAL_FAR = %+v, want %q", got["USUAL_FAR"], wantReason)
	}

	// Shorter than usual is not flagged (10km vs 46km).
	short := corpDayTrip("T11", "V01", "K5", "2026-12-18", "[평택] 사업장", 12000, 10)
	if g := eval(short, domain.DefaultSettings, now, b1, b2, b3); g["USUAL_FAR"].Code != "" {
		t.Fatalf("shorter-than-usual trip must not flag: %+v", g)
	}
	// Usual distance under 20km is not judged (17km usual, 47km trip).
	n1 := corpDayTrip("N1", "V01", "K5", "2026-11-01", "용인", 1000, 17)
	n2 := corpDayTrip("N2", "V01", "K5", "2026-11-05", "용인", 2000, 17)
	n3 := corpDayTrip("N3", "V01", "K5", "2026-11-10", "용인", 3000, 18)
	if g := eval(corpDayTrip("N47", "V01", "K5", "2026-12-18", "용인", 4000, 47), domain.DefaultSettings, now, n1, n2, n3); g["USUAL_FAR"].Code != "" {
		t.Fatalf("usual under 20km must not be judged: %+v", g)
	}

	// Both >40% AND >15km are required:
	// 1) Median 100km: 130km (+30%, +30km) and 140km (+40% exact) pass; 141km flags.
	m1 := corpDayTrip("M1", "V01", "K5", "2026-11-01", "대전 공단", 1000, 100)
	m2 := corpDayTrip("M2", "V02", "K5", "2026-11-10", "대전 공단", 2000, 100)
	m3 := corpDayTrip("M3", "V03", "K5", "2026-11-20", "대전 공단", 3000, 100)
	for _, tc := range []struct {
		dist int
		want bool
	}{{130, false}, {140, false}, {141, true}, {60, false}, {59, false}} {
		tr := corpDayTrip(fmt.Sprintf("MD%d", tc.dist), "V01", "K5", "2026-12-18", "대전 공단", 5000, tc.dist)
		g := eval(tr, domain.DefaultSettings, now, m1, m2, m3)
		if (g["USUAL_FAR"].Code != "") != tc.want {
			t.Errorf("median 100, dist %d: got %+v, want %v", tc.dist, g["USUAL_FAR"], tc.want)
		}
	}
	// 2) Median 30km: 45km (+50%, +15km exact) passes; 46km (+53%, +16km) flags.
	s1 := corpDayTrip("S1", "V01", "K5", "2026-11-01", "수원 센터", 1000, 30)
	s2 := corpDayTrip("S2", "V01", "K5", "2026-11-05", "수원 센터", 2000, 30)
	s3 := corpDayTrip("S3", "V01", "K5", "2026-11-10", "수원 센터", 3000, 30)
	if g := eval(corpDayTrip("S45", "V01", "K5", "2026-12-18", "수원 센터", 4000, 45), domain.DefaultSettings, now, s1, s2, s3); g["USUAL_FAR"].Code != "" {
		t.Fatalf("+15km exact should not flag: %+v", g)
	}
	if g := eval(corpDayTrip("S46", "V01", "K5", "2026-12-18", "수원 센터", 4000, 46), domain.DefaultSettings, now, s1, s2, s3); g["USUAL_FAR"].Level != LevelCheck {
		t.Fatalf("+16km (>40%% and >15km) should flag: %+v", g)
	}

	// Trips with stops or spanning multiple days are neither judged nor counted in baseline.
	withStops := cur
	withStops.SetStops([]string{"오산"})
	if g := eval(withStops, domain.DefaultSettings, now, b1, b2, b3); g["USUAL_FAR"].Code != "" {
		t.Fatalf("trip with stops must skip USUAL_FAR: %+v", g)
	}
	multiDay := cur
	multiDay.EndedAt = sp("2026-12-19T11:00:00+09:00")
	if g := eval(multiDay, domain.DefaultSettings, now, b1, b2, b3); g["USUAL_FAR"].Code != "" {
		t.Fatalf("multi-day trip must skip USUAL_FAR: %+v", g)
	}

	// Personal car trips and trips older than 180 days do not count toward the 3-trip baseline.
	old := corpDayTrip("T04", "V01", "K5", "2026-06-01", "평택 사업장", 5000, 46) // >180 days before 2026-12-18
	pers := corpDayTrip("T05", "V05", "아반떼", "2026-12-10", "평택 사업장", 6000, 46)
	pers.Kind = "personal"
	if g := eval(cur, domain.DefaultSettings, now, b1, b2, old, pers); g["USUAL_FAR"].Code != "" {
		t.Fatalf("old (>180d) and personal trips should not form baseline: %+v", g)
	}
}

func byCode(cs []domain.TripCheck) map[string]domain.TripCheck {
	m := map[string]domain.TripCheck{}
	for _, c := range cs {
		m[c.Code] = c
	}
	return m
}

func TestReasonsContainNoInternalIDs(t *testing.T) {
	internalID := regexp.MustCompile(`\b(T\d+|V\d+|R\d+)\b`)
	now := time.Date(2026, 12, 19, 15, 0, 0, 0, domain.KST)

	earlier := corpDayTrip("T01", "V01", "K5", "2026-12-19", "판교", 25000, 40)
	// Overlap on same day: "같은 날 09:00 K5 운행과 시간이 겹칩니다. 일시를 확인해 주세요."
	overlap := corpDayTrip("T02", "V01", "K5", "2026-12-19", "수원", 25040, 30)
	overlap.StartedAt = "2026-12-19T09:30:00+09:00"
	overlap.EndedAt = sp("2026-12-19T11:30:00+09:00")
	cs := Evaluate(Input{Trip: overlap, Others: []domain.Trip{earlier}, Settings: domain.DefaultSettings, Now: now})
	got := byCode(cs)
	if !strings.Contains(got["TIME_OVERLAP"].Reason, "같은 날 09:00 K5 운행과 시간이 겹칩니다") {
		t.Fatalf("TIME_OVERLAP reason = %q", got["TIME_OVERLAP"].Reason)
	}

	// Duplicate photo with another trip & duplicate trip & ODO_ORDER.
	dupPhoto := corpDayTrip("T03", "V02", "쏘나타", "2026-12-19", "수원", 40000, 20)
	dupPhoto.StartedAt = "2026-12-19T13:00:00+09:00"
	dupPhoto.EndedAt = sp("2026-12-19T14:00:00+09:00")
	dupPhoto.StartPhotoHash = earlier.StartPhotoHash

	dupTrip := earlier
	dupTrip.ID = "T04"
	dupTrip.StartPhotoHash = sp("other-s")
	dupTrip.EndPhotoHash = sp("other-e")

	nextCarried := corpDayTrip("T05", "V01", "K5", "2026-12-19", "용인", 25010, 20)
	nextCarried.StartedAt = "2026-12-19T13:00:00+09:00"
	nextCarried.EndedAt = sp("2026-12-19T14:00:00+09:00")
	nextCarried.StartOdoSource = domain.SourceCarried

	for _, checkList := range [][]domain.TripCheck{
		cs,
		Evaluate(Input{Trip: dupPhoto, Others: []domain.Trip{earlier}, Settings: domain.DefaultSettings, Now: now}),
		Evaluate(Input{Trip: dupTrip, Others: []domain.Trip{earlier}, Settings: domain.DefaultSettings, Now: now}),
		Evaluate(Input{Trip: earlier, Others: []domain.Trip{nextCarried}, Settings: domain.DefaultSettings, Now: now}),
	} {
		if len(checkList) == 0 {
			t.Fatal("expected checks, got none")
		}
		for _, c := range checkList {
			if m := internalID.FindString(c.Reason); m != "" {
				t.Errorf("%s reason leaked internal ID %q: %q", c.Code, m, c.Reason)
			}
		}
	}
}
