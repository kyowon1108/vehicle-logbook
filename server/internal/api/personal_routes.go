package api

// 개인차량 구간 목록 (FR-131, FR-134, POL-206, docs/plan/09-api.md §16):
//
//	GET    /api/employees/{employeeId}/routes            — the person's routes, latest first
//	POST   /api/employees/{employeeId}/routes            — save (same from·to: update oneWayKm)
//	DELETE /api/employees/{employeeId}/routes/{routeId}  — delete (trips made from it stay)
//
// The road distance is looked up with the existing geo provider (the one
// trips use) only when the screen sends all four coordinates; otherwise, or
// when the lookup is off or fails, roadKm is null and roadChecked false.

import (
	"context"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/geo"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// MaxRouteKm: a one-way distance above this is a typing mistake (contract §1).
const MaxRouteKm = 1000

// routeLookupTimeout bounds the road distance lookup of one save.
const routeLookupTimeout = 8 * time.Second

// routeView is the Route of the contract.
type routeView struct {
	ID          string   `json:"id"`
	From        string   `json:"from"`
	To          string   `json:"to"`
	OneWayKm    int      `json:"oneWayKm"`
	RoadKm      *float64 `json:"roadKm"`
	RoadChecked bool     `json:"roadChecked"`
	FarFromRoad bool     `json:"farFromRoad"`
	LastUsedAt  *string  `json:"lastUsedAt"`
}

func viewRoute(r domain.PersonalRoute) routeView {
	v := routeView{ID: r.ID, From: r.From, To: r.To, OneWayKm: r.OneWayKm, LastUsedAt: r.LastUsedAt}
	if r.RoadKm != nil && *r.RoadKm > 0 {
		v.RoadKm, v.RoadChecked = domain.Ptr(*r.RoadKm), true
		v.FarFromRoad = rules.RouteFar(r.OneWayKm, *r.RoadKm)
	}
	return v
}

// checkRouteFields validates from, to (trimmed, not empty) and the one-way
// distance (1 … MaxRouteKm). prefix is "" for the route list and "route."
// inside POST /api/trips.
func checkRouteFields(prefix, from, to string, oneWayKm *int) (string, string, int, error) {
	from, to = strings.TrimSpace(from), strings.TrimSpace(to)
	if from == "" {
		return "", "", 0, badField(prefix+"from", "출발지를 입력해 주세요.")
	}
	if to == "" {
		return "", "", 0, badField(prefix+"to", "도착지를 입력해 주세요.")
	}
	switch {
	case oneWayKm == nil:
		return "", "", 0, badField(prefix+"oneWayKm", "편도 거리를 입력해 주세요.")
	case *oneWayKm <= 0:
		return "", "", 0, badField(prefix+"oneWayKm", "편도 거리는 1km 이상으로 입력해 주세요.") // V2-43
	case *oneWayKm > MaxRouteKm:
		return "", "", 0, badField(prefix+"oneWayKm", "편도 거리는 1,000km 이하로 입력해 주세요.")
	}
	return from, to, *oneWayKm, nil
}

// sameRoute: from and to match after trimming (contract §1).
func sameRoute(r domain.PersonalRoute, from, to string) bool {
	return strings.TrimSpace(r.From) == strings.TrimSpace(from) && strings.TrimSpace(r.To) == strings.TrimSpace(to)
}

// routeOwner checks the employee in the path exists.
func routeOwner(tx *store.Tx, id string) error {
	e, err := tx.Employee(id)
	if err != nil {
		return err
	}
	if e == nil {
		return notFound("사원", id)
	}
	return nil
}

// sortRoutes: latest first by the later of last use and last save, then id.
func sortRoutes(rs []domain.PersonalRoute) {
	touched := func(r domain.PersonalRoute) time.Time {
		at := domain.MustTime(r.UpdatedAt)
		if r.LastUsedAt != nil {
			if u := domain.MustTime(*r.LastUsedAt); u.After(at) {
				at = u
			}
		}
		return at
	}
	sort.SliceStable(rs, func(i, j int) bool {
		ti, tj := touched(rs[i]), touched(rs[j])
		if !ti.Equal(tj) {
			return ti.After(tj)
		}
		return domain.IDLess(rs[j].ID, rs[i].ID)
	})
}

func (s *Server) listRoutes(w http.ResponseWriter, r *http.Request) error {
	emp := strings.TrimSpace(r.PathValue("employeeId"))
	s.ensureEmployee(r.Context(), emp)
	out := []routeView{}
	err := s.st.Do(func(tx *store.Tx) error {
		if err := routeOwner(tx, emp); err != nil {
			return err
		}
		rs, err := tx.Routes(emp)
		if err != nil {
			return err
		}
		sortRoutes(rs)
		for _, rt := range rs {
			out = append(out, viewRoute(rt))
		}
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]any{"routes": out})
	return nil
}

type routeInput struct {
	From     string   `json:"from"`
	To       string   `json:"to"`
	OneWayKm *int     `json:"oneWayKm"`
	FromLat  *float64 `json:"fromLat"`
	FromLng  *float64 `json:"fromLng"`
	ToLat    *float64 `json:"toLat"`
	ToLng    *float64 `json:"toLng"`
}

// coords: all four or none; a partial set names the first missing field.
func (in routeInput) coords() (from, to *geo.Point, err error) {
	vals := []struct {
		name string
		v    *float64
		max  float64
	}{{"fromLat", in.FromLat, 90}, {"fromLng", in.FromLng, 180}, {"toLat", in.ToLat, 90}, {"toLng", in.ToLng, 180}}
	n := 0
	for _, c := range vals {
		if c.v != nil {
			n++
			if err := checkCoordVal(c.name, c.v, c.max); err != nil {
				return nil, nil, err
			}
		}
	}
	if n == 0 {
		return nil, nil, nil
	}
	if n < len(vals) {
		for _, c := range vals {
			if c.v == nil {
				return nil, nil, badField(c.name, "좌표는 fromLat, fromLng, toLat, toLng를 모두 보내야 합니다")
			}
		}
	}
	return &geo.Point{Lat: *in.FromLat, Lng: *in.FromLng}, &geo.Point{Lat: *in.ToLat, Lng: *in.ToLng}, nil
}

// saveRoute: POST /api/employees/{employeeId}/routes. 201 with a new route;
// 200 with the existing one when the same from·to is saved again (its
// oneWayKm replaced). The road distance is looked up before the save,
// outside the store transaction.
func (s *Server) saveRoute(w http.ResponseWriter, r *http.Request) error {
	emp := strings.TrimSpace(r.PathValue("employeeId"))
	var in routeInput
	if err := decode(r, &in); err != nil {
		return err
	}
	from, to, oneWay, err := checkRouteFields("", in.From, in.To, in.OneWayKm)
	if err != nil {
		return err
	}
	fromPt, toPt, err := in.coords()
	if err != nil {
		return err
	}
	s.ensureEmployee(r.Context(), emp)
	var roadKm *float64
	roadProvider := ""
	if fromPt != nil && s.cfg.Geo != nil {
		ctx, cancel := context.WithTimeout(r.Context(), routeLookupTimeout)
		km, _, prov, lerr := s.cfg.Geo.RouteKm(ctx, *fromPt, *toPt)
		cancel()
		if lerr == nil && km > 0 {
			roadKm, roadProvider = &km, prov
		}
	}
	now := s.now()
	status := http.StatusCreated
	var out routeView
	err = s.st.Do(func(tx *store.Tx) error {
		if err := routeOwner(tx, emp); err != nil {
			return err
		}
		rs, err := tx.Routes(emp)
		if err != nil {
			return err
		}
		var rt *domain.PersonalRoute
		for i := range rs {
			if sameRoute(rs[i], from, to) {
				rt = &rs[i]
			}
		}
		if rt == nil {
			id, err := tx.NextRouteID()
			if err != nil {
				return err
			}
			rt = &domain.PersonalRoute{ID: id, EmployeeID: emp, From: from, To: to, CreatedAt: domain.FormatTime(now)}
		} else {
			status = http.StatusOK
		}
		rt.OneWayKm = oneWay
		rt.UpdatedAt = domain.FormatTime(now)
		if fromPt != nil {
			// New coordinates: this lookup decides the road distance (null
			// when it was off or failed). Without coordinates the earlier
			// road distance stays: it does not depend on oneWayKm.
			rt.FromLat, rt.FromLng = domain.Ptr(fromPt.Lat), domain.Ptr(fromPt.Lng)
			rt.ToLat, rt.ToLng = domain.Ptr(toPt.Lat), domain.Ptr(toPt.Lng)
			rt.RoadKm, rt.RoadProvider = roadKm, roadProvider
		}
		if err := tx.PutRoute(rt); err != nil {
			return err
		}
		out = viewRoute(*rt)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, status, out)
	return nil
}

// deleteRoute: DELETE /api/employees/{employeeId}/routes/{routeId} → 204.
// Trips made from the route keep their own distance and routeId.
func (s *Server) deleteRoute(w http.ResponseWriter, r *http.Request) error {
	emp := strings.TrimSpace(r.PathValue("employeeId"))
	id := strings.TrimSpace(r.PathValue("routeId"))
	err := s.st.Do(func(tx *store.Tx) error {
		if err := routeOwner(tx, emp); err != nil {
			return err
		}
		rt, err := tx.Route(id)
		if err != nil {
			return err
		}
		if rt == nil || rt.EmployeeID != emp {
			return notFound("구간", id)
		}
		return tx.DeleteRoute(id)
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}
