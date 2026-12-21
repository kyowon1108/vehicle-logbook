package api

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/geo"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

type fakeGeo struct{ km float64 }

func (f fakeGeo) RouteKm(ctx context.Context, from, to geo.Point) (float64, int, string, error) {
	return f.km, 55, "fake", nil
}
func (f fakeGeo) Address(ctx context.Context, lat, lng float64) (string, error) {
	return "경기 성남시 분당구 판교역로", nil
}

// 17-final-scope.md §3.3: corporate/odometer trips never look up road distance
// on arrival and never raise ROUTE_SHORT or ROUTE_LONG.
func TestCorporateTripDoesNotFillRoute(t *testing.T) {
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.SeedIfEmpty(false); err != nil {
		t.Fatal(err)
	}
	e := &env{t: t, now: time.Date(2026, 12, 19, 13, 0, 0, 0, domain.KST)}
	s := New(st, ai.Mock{}, nil, Config{UploadDir: t.TempDir(), WebDir: t.TempDir(), Geo: fakeGeo{km: 42}})
	s.now = func() time.Time { return e.now }
	t.Cleanup(s.WaitReadings)
	e.h, e.s = s.Handler(), s

	start := e.upload("V01", "start", 10)
	_, trip := e.do("POST", "/api/trips/start", map[string]any{
		"vehicleId": "V01", "employeeId": "E01", "startOdo": 25143, "startPhotoId": start["photoId"],
		"origin": "용인 본사", "originLat": 37.2410, "originLng": 127.1776, "usage": "general",
	})
	id := trip["id"].(string)
	e.now = e.now.Add(40 * time.Minute)
	end := e.upload("V01", "end", 200)
	st2, trip := e.do("POST", "/api/trips/"+id+"/end", map[string]any{
		"employeeId": "E01", "endOdo": 25153, "endPhotoId": end["photoId"],
		"destination": "판교", "destinationLat": 37.3947, "destinationLng": 127.1112,
	})
	if st2 != 200 {
		t.Fatalf("end: %d %v", st2, trip)
	}
	_, got := e.do("GET", "/api/trips/"+id, nil)
	if got["routeKm"] != nil || got["routeMinutes"] != nil || (got["routeProvider"] != nil && got["routeProvider"] != "") {
		t.Fatalf("corporate trip should have no route fields: %v", got)
	}
	if strings.Contains(codesOf(got), "ROUTE_") {
		t.Fatalf("unexpected ROUTE_* check: %s", codesOf(got))
	}
}
