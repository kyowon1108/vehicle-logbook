package api

// GET /api/stats (§8, fleet-rules.md §5). Completed trips only; cancelled and
// open trips are left out. Ratios are 0–1.

import (
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

type statsPeriod struct {
	From           string `json:"from"`
	To             string `json:"to"`
	RequestedTo    string `json:"requestedTo,omitempty"`
	ClampedToToday bool   `json:"clampedToToday,omitempty"`
	BusinessDays   int    `json:"businessDays"`
}

type statsSummary struct {
	DistanceKm    int     `json:"distanceKm"`
	Trips         int     `json:"trips"`
	FuelLiters    float64 `json:"fuelLiters"`
	FuelAmount    int     `json:"fuelAmount"`
	Waiting       int     `json:"waiting"`
	WaitingCount  int     `json:"waitingCount"`
	CheckCount    int     `json:"checkCount"`
	MismatchCount int     `json:"mismatchCount"`
	Unconfirmed   int     `json:"unconfirmed"`
	GapCount      int     `json:"gapCount"`
	GapKm         int     `json:"gapKm"`
}

type cardSplit struct {
	Corporate int `json:"corporate"`
	Personal  int `json:"personal"`
}

type statsVehicle struct {
	VehicleID     string    `json:"vehicleId"`
	PlateNo       string    `json:"plateNo"`
	Model         string    `json:"model"`
	Kind          string    `json:"kind"`
	Trips         int       `json:"trips"`
	DistanceKm    int       `json:"distanceKm"`
	CommuteKm     int       `json:"commuteKm"`
	BusinessRatio float64   `json:"businessRatio"`
	CommuteRatio  float64   `json:"commuteRatio"`
	ActiveDays    int       `json:"activeDays"`
	Utilization   float64   `json:"utilization"`
	FuelLiters    float64   `json:"fuelLiters"`
	FuelAmount    int       `json:"fuelAmount"`
	FuelByCard    cardSplit `json:"fuelByCard"`
	FuelCost      int       `json:"fuelCost"`
	TollCost      int       `json:"tollCost"`
	ParkingCost   int       `json:"parkingCost"`
	TotalCost     int       `json:"totalCost"`
	GapCount      int       `json:"gapCount"`
	CheckCount    int       `json:"checkCount"`
	MismatchCount int       `json:"mismatchCount"`
	// Users: who drove the car (completed trips) and on which days.
	Users []statsUse `json:"users"`

	days map[string]bool
	uses map[string]*statsUse
}

// statsUse is one person's use of one car in the period: for a car, ID is
// the employee (Name, Sub = name, department); for a person, ID is the car
// (Name, Sub = model, plate). Days are the start days (YYYY-MM-DD) of its trips.
type statsUse struct {
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Sub        string   `json:"sub"`
	Trips      int      `json:"trips"`
	DistanceKm int      `json:"distanceKm"`
	Days       []string `json:"days"`
	// Fuel of these trips: every entry's liters; amounts split by card.
	FuelLiters float64   `json:"fuelLiters"`
	FuelByCard cardSplit `json:"fuelByCard"`
}

// tripFuel is one trip's fuel: liters of every entry, amounts by card.
type tripFuel struct {
	liters     float64
	corp, pers int
}

func addUse(m map[string]*statsUse, id, name, sub string, dist int, day string, fu tripFuel) {
	u, ok := m[id]
	if !ok {
		u = &statsUse{ID: id, Name: name, Sub: sub, Days: []string{}}
		m[id] = u
	}
	u.Trips++
	u.DistanceKm += dist
	u.FuelLiters += fu.liters
	u.FuelByCard.Corporate += fu.corp
	u.FuelByCard.Personal += fu.pers
	for _, d := range u.Days {
		if d == day {
			return
		}
	}
	u.Days = append(u.Days, day)
}

func sortedUses(m map[string]*statsUse) []statsUse {
	out := make([]statsUse, 0, len(m))
	for _, u := range m {
		sort.Strings(u.Days)
		u.FuelLiters = round2(u.FuelLiters)
		out = append(out, *u)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Days[0] != out[j].Days[0] {
			return out[i].Days[0] < out[j].Days[0]
		}
		return out[i].ID < out[j].ID
	})
	return out
}

type statsEmployee struct {
	EmployeeID string `json:"employeeId"`
	Name       string `json:"name"`
	Department string `json:"department"`
	Trips      int    `json:"trips"`
	DistanceKm int    `json:"distanceKm"`
	TotalCost  int    `json:"totalCost"`
	// Fuel the person put in (every entry; card split as for cars) and the
	// cars they drove.
	FuelLiters float64    `json:"fuelLiters"`
	FuelByCard cardSplit  `json:"fuelByCard"`
	Cars       []statsUse `json:"cars"`

	uses map[string]*statsUse
}

type statsDepartment struct {
	Department string `json:"department"`
	Trips      int    `json:"trips"`
	DistanceKm int    `json:"distanceKm"`
	TotalCost  int    `json:"totalCost"`
}

type cardTotal struct {
	Count  int     `json:"count"`
	Liters float64 `json:"liters"`
	Amount int     `json:"amount"`
}

type Stats struct {
	Basis       string            `json:"basis"`
	Period      statsPeriod       `json:"period"`
	Trips       overviewTrips     `json:"trips"`
	Review      overviewReview    `json:"review"`
	Gaps        overviewGaps      `json:"gaps"`
	Summary     statsSummary      `json:"summary"`
	Vehicles    []*statsVehicle   `json:"vehicles"`
	Employees   []statsEmployee   `json:"employees"`
	Departments []statsDepartment `json:"departments"`
	FuelByCard  struct {
		Corporate cardTotal `json:"corporate"`
		Personal  cardTotal `json:"personal"`
	} `json:"fuelByCard"`
}

type statsQuery struct {
	From, To       time.Time // day starts (KST), inclusive
	RequestedTo    string
	ClampedToToday bool
	VehicleID      string
	Kind           string
	FutureOnly     bool
	Reservations   []domain.Reservation
	Now            time.Time
}

// BusinessDays counts Mon–Fri in [from, to] (public holidays not removed).
func BusinessDays(from, to time.Time) int {
	n := 0
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		if wd := d.Weekday(); wd != time.Saturday && wd != time.Sunday {
			n++
		}
	}
	return n
}

func round2(f float64) float64 { return math.Round(f*100) / 100 }

// gapKms returns trip id → km missing before it, for trips with ODO_GAP (> 5km);
// the previous trip is the one that arrived latest before (NFR-404).
func gapKms(trips []domain.Trip) map[string]int {
	out := map[string]int{}
	for _, t := range trips {
		if t.Cancelled() {
			continue
		}
		gap := false
		for _, c := range t.Checks {
			gap = gap || c.Code == "ODO_GAP"
		}
		if !gap {
			continue
		}
		if p := rules.PreviousTrip(t, trips); p != nil && p.EndOdo != nil && t.StartOdo != nil && *t.StartOdo-*p.EndOdo > rules.GapMinKm {
			out[t.ID] = *t.StartOdo - *p.EndOdo
		}
	}
	return out
}

// computeStats is pure: trips must already carry their checks.
func computeStats(trips []domain.Trip, vehicles map[string]domain.Vehicle, employees map[string]domain.Employee, settings domain.AdminSettings, q statsQuery) Stats {
	var st Stats
	st.Basis = countingBasis
	bdays := BusinessDays(q.From, q.To)
	if q.FutureOnly {
		bdays = 0
	}
	st.Period = statsPeriod{
		From:           q.From.Format("2006-01-02"),
		To:             q.To.Format("2006-01-02"),
		RequestedTo:    q.RequestedTo,
		ClampedToToday: q.ClampedToToday,
		BusinessDays:   bdays,
	}
	end := q.To.AddDate(0, 0, 1)
	if q.FutureOnly {
		end = q.From
	}
	gaps := gapKms(trips)

	vstats := map[string]*statsVehicle{}
	getV := func(id string, t *domain.Trip) *statsVehicle {
		if s, ok := vstats[id]; ok {
			return s
		}
		s := &statsVehicle{VehicleID: id, days: map[string]bool{}, uses: map[string]*statsUse{}}
		if v, ok := vehicles[id]; ok {
			s.PlateNo, s.Model, s.Kind = v.PlateNo, v.Model, v.Kind
		} else if t != nil {
			s.PlateNo, s.Model, s.Kind = t.PlateNo, t.Model, t.Kind
		}
		vstats[id] = s
		return s
	}
	// Corporate cars show up even with no trips (utilization 0).
	if q.Kind == "" || q.Kind == "corporate" {
		for id, v := range vehicles {
			if v.Kind == "corporate" && v.DeletedAt == nil && (q.VehicleID == "" || q.VehicleID == id) {
				getV(id, nil)
			}
		}
	}
	estats := map[string]*statsEmployee{}
	dstats := map[string]*statsDepartment{}
	var inPeriod []domain.Trip

	for i := range trips {
		t := &trips[i]
		at := domain.MustTime(t.StartedAt)
		if at.Before(q.From) || !at.Before(end) {
			continue
		}
		if q.VehicleID != "" && t.VehicleID != q.VehicleID {
			continue
		}
		kind := t.Kind
		if kind == "" {
			if v, ok := vehicles[t.VehicleID]; ok {
				kind = v.Kind
			}
		}
		if q.Kind != "" && kind != q.Kind {
			continue
		}
		inPeriod = append(inPeriod, *t)
		if t.Cancelled() {
			continue
		}
		vs := getV(t.VehicleID, t)
		if isWaitingTrip(*t) {
			switch t.Level {
			case rules.LevelMismatch:
				vs.MismatchCount++
			case rules.LevelCheck:
				vs.CheckCount++
			}
		}
		if _, ok := gaps[t.ID]; ok {
			vs.GapCount++
		}
		if t.Open() || t.Status != domain.TripCompleted {
			continue
		}
		dist := tripDistanceKm(*t)
		vs.Trips++
		vs.DistanceKm += dist
		if t.Usage == "commute" {
			vs.CommuteKm += dist
		}
		// A trip uses the car on each weekday it spans, its start day
		// included (FR-121). Weekends are left out: BusinessDays, the
		// utilization's denominator, has none.
		first := dayOf(at)
		for d := first; d.Before(end); d = d.AddDate(0, 0, 1) {
			if !d.Equal(first) && (t.EndedAt == nil || d.After(domain.MustTime(*t.EndedAt))) {
				break
			}
			if wd := d.Weekday(); wd != time.Saturday && wd != time.Sunday {
				vs.days[d.Format("2006-01-02")] = true
			}
		}
		// Every fuel entry of the trip counts (FR-123). The card split counts
		// only entries with a card, as the review list does: an entry with no
		// card (an amount alone) is in the totals but in neither card.
		fuelAmount := 0
		fuelLiters := 0.0
		fuels := t.FuelList()
		for _, f := range fuels {
			var card *cardTotal
			var vcard *int
			switch f.Card {
			case "corporate":
				card, vcard = &st.FuelByCard.Corporate, &vs.FuelByCard.Corporate
			case "personal":
				card, vcard = &st.FuelByCard.Personal, &vs.FuelByCard.Personal
			}
			if card != nil {
				card.Count++
			}
			if f.Liters != nil {
				vs.FuelLiters += *f.Liters
				fuelLiters += *f.Liters
				if card != nil {
					card.Liters += *f.Liters
				}
			}
			if f.Amount != nil {
				fuelAmount += *f.Amount
				vs.FuelAmount += *f.Amount
				if card != nil {
					card.Amount += *f.Amount
					*vcard += *f.Amount
				}
			}
		}
		// Corporate: what was paid at the pump; personal: km × 유류비 단가.
		fuelCost := fuelAmount
		if kind == "personal" {
			fuelCost = dist * settings.FuelRatePerKm
		}
		vs.FuelCost += fuelCost
		vs.TollCost += t.TollCost
		vs.ParkingCost += t.ParkingCost
		// 엑셀·내 기록 합계와 같게: 일비·휴일 근무·기타까지 포함
		cost := fuelCost + t.TollCost + t.ParkingCost + t.DailyAllowance + t.HolidayPay + t.EtcCost
		vs.TotalCost += cost

		st.Summary.Trips++
		st.Summary.DistanceKm += dist
		if len(fuels) > 0 {
			st.Summary.FuelLiters += fuelLiters
			st.Summary.FuelAmount += fuelAmount
		}

		es, ok := estats[t.EmployeeID]
		if !ok {
			es = &statsEmployee{EmployeeID: t.EmployeeID, Name: t.EmployeeName, Department: t.Department, uses: map[string]*statsUse{}}
			if e, ok := employees[t.EmployeeID]; ok {
				es.Name, es.Department = e.Name, e.Department
			}
			estats[t.EmployeeID] = es
		}
		es.Trips++
		es.DistanceKm += dist
		es.TotalCost += cost
		var fu tripFuel
		for _, f := range fuels {
			if f.Liters != nil {
				fu.liters += *f.Liters
			}
			if f.Amount != nil {
				switch f.Card {
				case "corporate":
					fu.corp += *f.Amount
				case "personal":
					fu.pers += *f.Amount
				}
			}
		}
		es.FuelLiters += fu.liters
		es.FuelByCard.Corporate += fu.corp
		es.FuelByCard.Personal += fu.pers
		day := first.Format("2006-01-02")
		addUse(vs.uses, t.EmployeeID, es.Name, es.Department, dist, day, fu)
		addUse(es.uses, t.VehicleID, vs.Model, vs.PlateNo, dist, day, fu)

		dep := es.Department
		if strings.TrimSpace(dep) == "" {
			dep = "미지정"
		}
		ds, ok := dstats[dep]
		if !ok {
			ds = &statsDepartment{Department: dep}
			dstats[dep] = ds
		}
		ds.Trips++
		ds.DistanceKm += dist
		ds.TotalCost += cost
	}

	sum := summarizePeriodTrips(inPeriod, trips, q.Reservations, q.Now)
	st.Trips = sum.Trips
	st.Review = sum.Review
	st.Gaps = sum.Gaps
	st.Summary.Waiting = sum.Review.Waiting
	st.Summary.WaitingCount = sum.Review.Waiting
	st.Summary.Unconfirmed = sum.Review.Waiting
	st.Summary.CheckCount = sum.Review.Check
	st.Summary.MismatchCount = sum.Review.Mismatch
	st.Summary.GapCount = sum.Gaps.Count
	st.Summary.GapKm = sum.Gaps.Km

	st.Summary.FuelLiters = round2(st.Summary.FuelLiters)
	st.FuelByCard.Corporate.Liters = round2(st.FuelByCard.Corporate.Liters)
	st.FuelByCard.Personal.Liters = round2(st.FuelByCard.Personal.Liters)

	st.Vehicles = make([]*statsVehicle, 0, len(vstats))
	for _, vs := range vstats {
		vs.ActiveDays = len(vs.days)
		if vs.DistanceKm > 0 {
			// fleet-rules §5: every recorded trip is business use (commute included).
			vs.BusinessRatio = 1
			vs.CommuteRatio = round2(float64(vs.CommuteKm) / float64(vs.DistanceKm))
		}
		if st.Period.BusinessDays > 0 {
			vs.Utilization = round2(math.Min(1, float64(vs.ActiveDays)/float64(st.Period.BusinessDays)))
		}
		vs.FuelLiters = round2(vs.FuelLiters)
		vs.Users = sortedUses(vs.uses)
		st.Vehicles = append(st.Vehicles, vs)
	}
	sort.SliceStable(st.Vehicles, func(i, j int) bool {
		a, b := st.Vehicles[i], st.Vehicles[j]
		if a.DistanceKm != b.DistanceKm {
			return a.DistanceKm > b.DistanceKm
		}
		return a.VehicleID < b.VehicleID
	})
	st.Employees = []statsEmployee{}
	for _, e := range estats {
		e.FuelLiters = round2(e.FuelLiters)
		e.Cars = sortedUses(e.uses)
		st.Employees = append(st.Employees, *e)
	}
	sort.SliceStable(st.Employees, func(i, j int) bool {
		if st.Employees[i].DistanceKm != st.Employees[j].DistanceKm {
			return st.Employees[i].DistanceKm > st.Employees[j].DistanceKm
		}
		return st.Employees[i].EmployeeID < st.Employees[j].EmployeeID
	})
	st.Departments = []statsDepartment{}
	for _, d := range dstats {
		st.Departments = append(st.Departments, *d)
	}
	sort.SliceStable(st.Departments, func(i, j int) bool {
		if st.Departments[i].DistanceKm != st.Departments[j].DistanceKm {
			return st.Departments[i].DistanceKm > st.Departments[j].DistanceKm
		}
		return st.Departments[i].Department < st.Departments[j].Department
	})
	return st
}

// GET /api/stats?from&to&month&vehicleId&kind — default: this month to today.
func (s *Server) stats(w http.ResponseWriter, r *http.Request) error {
	qs := r.URL.Query()
	now := s.now().In(domain.KST)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, domain.KST)
	q := statsQuery{From: today.AddDate(0, 0, 1-today.Day()), To: today,
		VehicleID: strings.TrimSpace(qs.Get("vehicleId")), Kind: strings.TrimSpace(qs.Get("kind"))}
	if mRaw := strings.TrimSpace(qs.Get("month")); mRaw != "" {
		_, mStart, mEnd, perr := parseMonthParam(mRaw, now)
		if perr != nil {
			return perr
		}
		q.From = mStart
		q.To = time.Date(mEnd.Year(), mEnd.Month(), mEnd.Day(), 0, 0, 0, 0, domain.KST)
	}
	for _, p := range []struct {
		name string
		dst  *time.Time
	}{{"from", &q.From}, {"to", &q.To}} {
		if v := strings.TrimSpace(qs.Get(p.name)); v != "" {
			d, err := time.ParseInLocation("2006-01-02", v[:min(len(v), 10)], domain.KST)
			if err != nil {
				return badField(p.name, "%s는 YYYY-MM-DD", p.name)
			}
			*p.dst = d
		}
	}
	if q.To.Before(q.From) {
		return badField("to", "to가 from보다 앞입니다")
	}
	if err := checkDateSpan(q.From, q.To); err != nil {
		return err
	}
	if q.From.After(today) {
		q.RequestedTo = q.To.Format("2006-01-02")
		q.ClampedToToday = true
		q.To = q.From
		q.FutureOnly = true
	} else if q.To.After(today) {
		q.RequestedTo = q.To.Format("2006-01-02")
		q.ClampedToToday = true
		q.To = today
	}
	if q.Kind != "" && q.Kind != "corporate" && q.Kind != "personal" {
		return badField("kind", "kind는 corporate 또는 personal")
	}
	var out Stats
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		settings, err := tx.Settings()
		if err != nil {
			return err
		}
		q.Reservations = wd.reservations
		q.Now = now
		viewed := make([]domain.Trip, len(wd.trips))
		for i, raw := range wd.trips {
			viewed[i] = wd.tripView(raw, now)
		}
		out = computeStats(viewed, wd.vehicles, wd.employees, settings, q)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}
