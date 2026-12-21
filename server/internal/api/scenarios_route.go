package api

// Demo personal-car route distance (FR-131, FR-132, POL-206, 09-api.md
// §16): one saved route of the fixture employee E01 and three trips on
// E01's own personal car (V05) entered with it, one of them a round trip.
// Fictional places; no road distance is made up (the route has none, so
// the screen shows it as not compared). Added once (own kv flag) and only
// when E01 and E01's personal car V05 are there.

import (
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const routeScenarioFlag = "seed-scenarios-route"

const (
	routeDemoEmployee = "E01"
	routeDemoVehicle  = "V05"
)

// routeDemoTrip is one made-up trip on the demo route.
type routeDemoTrip struct {
	daysAgo    int
	startH     int
	startM     int
	minutes    int
	roundTrip  bool
	tripType   string
	clientName string
	tollCost   int
}

func routeDemoTrips() []routeDemoTrip {
	return []routeDemoTrip{
		{daysAgo: 5, startH: 8, startM: 40, minutes: 8*60 + 20, roundTrip: true, tripType: "국내출장", clientName: "가상전자", tollCost: 5600},
		{daysAgo: 4, startH: 9, startM: 30, minutes: 80, tripType: "외근", clientName: "가상전자", tollCost: 2800},
		{daysAgo: 4, startH: 16, startM: 10, minutes: 85, tripType: "외근", clientName: "가상전자", tollCost: 2800},
	}
}

// seedRouteScenario adds the demo route and its trips once. It returns
// whether it did.
func (s *Server) seedRouteScenario(now time.Time) (bool, error) {
	now = now.In(domain.KST)
	seeded := false
	err := s.st.Do(func(tx *store.Tx) error {
		if flag, err := tx.KV(routeScenarioFlag); err != nil || flag != nil {
			return err
		}
		e, err := tx.Employee(routeDemoEmployee)
		if err != nil || e == nil {
			return err // ERP employees: the demo does not fit
		}
		v, err := tx.Vehicle(routeDemoVehicle)
		if err != nil {
			return err
		}
		if v == nil || v.DeletedAt != nil || v.Kind != "personal" || v.OwnerEmployeeID == nil || *v.OwnerEmployeeID != e.ID {
			return nil // not E01's personal car: leave the data alone
		}
		if have, err := tx.Routes(e.ID); err != nil || len(have) > 0 {
			return err
		}
		id, err := tx.NextRouteID()
		if err != nil {
			return err
		}
		saved := now.AddDate(0, 0, -6)
		rt := &domain.PersonalRoute{ID: id, EmployeeID: e.ID, From: "용인 본사", To: "평택 협력사", OneWayKm: 56,
			CreatedAt: domain.FormatTime(saved), UpdatedAt: domain.FormatTime(saved)}

		wd, err := loadWorldAt(tx, now)
		if err != nil {
			return err
		}
		for _, d := range routeDemoTrips() {
			day := now.AddDate(0, 0, -d.daysAgo)
			start := time.Date(day.Year(), day.Month(), day.Day(), d.startH, d.startM, 0, 0, domain.KST)
			end := start.Add(time.Duration(d.minutes) * time.Minute)
			from, to := rt.From, rt.To
			if !d.roundTrip && d.startH >= 12 {
				from, to = to, from // the way back of a day with two one-way trips
			}
			ended := domain.FormatTime(end)
			t := &domain.Trip{
				VehicleID: v.ID, Kind: v.Kind, PlateNo: v.PlateNo, Model: v.Model,
				EmployeeID: e.ID, EmployeeName: e.Name, Department: e.Department,
				Origin: from, Destination: to, StartedAt: domain.FormatTime(start), EndedAt: &ended,
				Usage: "general", StartOdoSource: domain.SourceRoute, EndOdoSource: domain.SourceRoute,
				Route:    &domain.TripRoute{RouteID: domain.Ptr(rt.ID), OneWayKm: rt.OneWayKm, RoundTrip: d.roundTrip},
				TripType: d.tripType, ClientName: d.clientName, TollCost: d.tollCost, AccountTitle: "여비교통비",
				Status: domain.TripCompleted, ReviewStatus: "unconfirmed", Checks: []domain.TripCheck{},
				Stops: []string{}, Fuels: []domain.Fuel{}, StartPhotoConditions: []string{},
				ReturnDate: start.Format("2006-01-02"), ReturnDateHistory: []domain.ReturnDateChange{}, Edits: []domain.TripEdit{},
			}
			if from != rt.From {
				// The saved route goes the other way; the trip keeps no routeId.
				t.Route.RouteID = nil
			}
			tid, err := tx.NextID("trips", "T")
			if err != nil {
				return err
			}
			t.ID = tid
			wd.judge(t, now)
			markOrganized(t, now)
			if err := tx.PutTrip(t); err != nil {
				return err
			}
			wd.replaceTrip(*t)
			if t.Route.RouteID != nil {
				rt.LastUsedAt = domain.Ptr(ended)
			}
		}
		if err := tx.PutRoute(rt); err != nil {
			return err
		}
		seeded = true
		return tx.PutKV(routeScenarioFlag, map[string]string{"at": domain.FormatTime(now)})
	})
	return seeded, err
}
