package rules

import "testing"

func fp(v float64) *float64 { return &v }

// 17-final-scope.md §3.3: odometer trips never raise ROUTE_SHORT or ROUTE_LONG
// even if legacy routeKm and coordinates are populated.
func TestOdometerTripSkipsRouteShortAndLong(t *testing.T) {
	for _, odo := range []int{5, 20, 42, 200} {
		tr := base()
		tr.OriginLat, tr.OriginLng = fp(37.2410), fp(127.1776)
		tr.DestinationLat, tr.DestinationLng = fp(37.3947), fp(127.1112)
		tr.RouteKm = fp(42)
		tr.EndOdo = ip(*tr.StartOdo + odo)
		tr.OdoAi.End = ai(ip(*tr.StartOdo+odo), "high", "ODO")
		got, _ := run(tr, prev(25100))
		if got["ROUTE_SHORT"] != "" || got["ROUTE_LONG"] != "" || got["ROUTE_FAR"] != "" {
			t.Fatalf("odo %d: unexpected ROUTE_* check in %v", odo, got)
		}
	}
}
