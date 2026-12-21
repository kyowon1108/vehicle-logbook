package api

import "testing"

// Each car lists who drove it; the users add up to the car's trips and km,
// and each person lists the cars they drove the same way.
func TestStatsUsersAddUp(t *testing.T) {
	e := newEnv(t)
	st := e.get("/api/stats?from=2026-12-01&to=2026-12-31&kind=corporate")
	withUsers := 0
	for _, raw := range st["vehicles"].([]any) {
		v := raw.(map[string]any)
		trips, km := 0.0, 0.0
		for _, u := range v["users"].([]any) {
			um := u.(map[string]any)
			trips += um["trips"].(float64)
			km += um["distanceKm"].(float64)
			if len(um["days"].([]any)) == 0 || um["name"] == "" {
				t.Fatalf("user without day or name: %v", um)
			}
		}
		if trips != v["trips"].(float64) || km != v["distanceKm"].(float64) {
			t.Fatalf("%v: users %v trips %v km, car %v / %v", v["plateNo"], trips, km, v["trips"], v["distanceKm"])
		}
		if trips > 0 {
			withUsers++
		}
	}
	if withUsers == 0 {
		t.Fatal("no car with users")
	}
	for _, raw := range st["employees"].([]any) {
		p := raw.(map[string]any)
		trips, corp, liters := 0.0, 0.0, 0.0
		for _, c := range p["cars"].([]any) {
			cm := c.(map[string]any)
			trips += cm["trips"].(float64)
			corp += cm["fuelByCard"].(map[string]any)["corporate"].(float64)
			liters += cm["fuelLiters"].(float64)
		}
		if trips != p["trips"].(float64) || corp != p["fuelByCard"].(map[string]any)["corporate"].(float64) {
			t.Fatalf("%v: cars %v trips %v corp, person %v / %v", p["name"], trips, corp, p["trips"], p["fuelByCard"])
		}
		if d := liters - p["fuelLiters"].(float64); d > 0.05 || d < -0.05 {
			t.Fatalf("%v: cars %v L, person %v L", p["name"], liters, p["fuelLiters"])
		}
	}
}
