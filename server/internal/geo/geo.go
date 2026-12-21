// Package geo looks up road distance and addresses for trip coordinates.
// With a Kakao REST key it uses Kakao Mobility directions and Kakao Local
// coord2address; without one it uses the public OSRM and Nominatim servers.
// Every call has a 5s timeout and results are cached in memory by rounded
// coordinates.
package geo

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"
)

// Point is a WGS84 coordinate.
type Point struct{ Lat, Lng float64 }

// Provider is what the API needs; tests use a fake.
type Provider interface {
	RouteKm(ctx context.Context, from, to Point) (km float64, minutes int, provider string, err error)
	Address(ctx context.Context, lat, lng float64) (string, error)
}

const userAgent = "vehicle-logbook-demo"

// Client is the real Provider.
type Client struct {
	key  string
	http *http.Client
	// Base URLs, replaceable in tests.
	osrmURL, nominatimURL, kakaoNaviURL, kakaoLocalURL string

	mu     sync.Mutex
	routes map[string]route
	addrs  map[string]string
}

type route struct {
	km      float64
	minutes int
	prov    string
}

// New returns a Client; kakaoKey "" → OSRM + Nominatim.
func New(kakaoKey string) *Client {
	return &Client{
		key:           kakaoKey,
		http:          &http.Client{Timeout: 5 * time.Second},
		osrmURL:       "https://router.project-osrm.org",
		nominatimURL:  "https://nominatim.openstreetmap.org",
		kakaoNaviURL:  "https://apis-navi.kakaomobility.com",
		kakaoLocalURL: "https://dapi.kakao.com",
		routes:        map[string]route{},
		addrs:         map[string]string{},
	}
}

func f(v float64) string { return strconv.FormatFloat(v, 'f', 6, 64) }

// key4 rounds to ~10m so repeated lookups hit the cache.
func key4(v float64) string { return strconv.FormatFloat(math.Round(v*1e4)/1e4, 'f', 4, 64) }

func (c *Client) getJSON(ctx context.Context, u string, kakao bool, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", userAgent)
	if kakao {
		req.Header.Set("Authorization", "KakaoAK "+c.key)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// RouteKm returns the shortest road distance (km), duration (minutes) and the
// provider name ("kakao" | "osrm").
func (c *Client) RouteKm(ctx context.Context, from, to Point) (float64, int, string, error) {
	k := key4(from.Lat) + "," + key4(from.Lng) + ";" + key4(to.Lat) + "," + key4(to.Lng)
	c.mu.Lock()
	r, ok := c.routes[k]
	c.mu.Unlock()
	if ok {
		return r.km, r.minutes, r.prov, nil
	}
	var meters, seconds float64
	var prov string
	if c.key != "" {
		prov = "kakao"
		u := c.kakaoNaviURL + "/v1/directions?" + url.Values{
			"origin":      {f(from.Lng) + "," + f(from.Lat)},
			"destination": {f(to.Lng) + "," + f(to.Lat)},
		}.Encode()
		var out struct {
			Routes []struct {
				ResultCode int `json:"result_code"`
				Summary    *struct {
					Distance float64 `json:"distance"`
					Duration float64 `json:"duration"`
				} `json:"summary"`
			} `json:"routes"`
		}
		if err := c.getJSON(ctx, u, true, &out); err != nil {
			return 0, 0, prov, err
		}
		if len(out.Routes) == 0 || out.Routes[0].Summary == nil {
			return 0, 0, prov, fmt.Errorf("kakao: no route")
		}
		meters, seconds = out.Routes[0].Summary.Distance, out.Routes[0].Summary.Duration
	} else {
		prov = "osrm"
		u := c.osrmURL + "/route/v1/driving/" + f(from.Lng) + "," + f(from.Lat) + ";" + f(to.Lng) + "," + f(to.Lat) + "?overview=false"
		var out struct {
			Code   string `json:"code"`
			Routes []struct {
				Distance float64 `json:"distance"`
				Duration float64 `json:"duration"`
			} `json:"routes"`
		}
		if err := c.getJSON(ctx, u, false, &out); err != nil {
			return 0, 0, prov, err
		}
		if out.Code != "Ok" || len(out.Routes) == 0 {
			return 0, 0, prov, fmt.Errorf("osrm: %s", out.Code)
		}
		meters, seconds = out.Routes[0].Distance, out.Routes[0].Duration
	}
	r = route{km: math.Round(meters/100) / 10, minutes: int(math.Round(seconds / 60)), prov: prov}
	c.mu.Lock()
	c.routes[k] = r
	c.mu.Unlock()
	return r.km, r.minutes, r.prov, nil
}

// Address turns a coordinate into a Korean address label ("" if none found).
func (c *Client) Address(ctx context.Context, lat, lng float64) (string, error) {
	k := key4(lat) + "," + key4(lng)
	c.mu.Lock()
	a, ok := c.addrs[k]
	c.mu.Unlock()
	if ok {
		return a, nil
	}
	var label string
	if c.key != "" {
		u := c.kakaoLocalURL + "/v2/local/geo/coord2address.json?" + url.Values{"x": {f(lng)}, "y": {f(lat)}}.Encode()
		var out struct {
			Documents []struct {
				RoadAddress *struct {
					AddressName  string `json:"address_name"`
					BuildingName string `json:"building_name"`
				} `json:"road_address"`
				Address *struct {
					AddressName string `json:"address_name"`
				} `json:"address"`
			} `json:"documents"`
		}
		if err := c.getJSON(ctx, u, true, &out); err != nil {
			return "", err
		}
		for _, d := range out.Documents {
			if d.RoadAddress != nil && d.RoadAddress.AddressName != "" {
				label = d.RoadAddress.AddressName
				if d.RoadAddress.BuildingName != "" {
					label += " (" + d.RoadAddress.BuildingName + ")"
				}
				break
			}
			if d.Address != nil && d.Address.AddressName != "" {
				label = d.Address.AddressName
				break
			}
		}
	} else {
		u := c.nominatimURL + "/reverse?" + url.Values{
			"format": {"jsonv2"}, "lat": {f(lat)}, "lon": {f(lng)}, "accept-language": {"ko"},
		}.Encode()
		var out struct {
			DisplayName string            `json:"display_name"`
			Address     map[string]string `json:"address"`
		}
		if err := c.getJSON(ctx, u, false, &out); err != nil {
			return "", err
		}
		label = nominatimLabel(out.Address, out.DisplayName)
	}
	if label != "" {
		c.mu.Lock()
		c.addrs[k] = label
		c.mu.Unlock()
	}
	return label, nil
}

// nominatimLabel builds a short Korean-order label (시/도 구 동 도로) from
// Nominatim's address parts; falls back to display_name.
func nominatimLabel(a map[string]string, display string) string {
	var parts []string
	for _, k := range []string{"province", "state", "city", "county", "borough", "suburb", "quarter", "road"} {
		if v := a[k]; v != "" && (len(parts) == 0 || parts[len(parts)-1] != v) {
			parts = append(parts, v)
		}
	}
	if len(parts) >= 2 {
		out := parts[0]
		for _, p := range parts[1:] {
			out += " " + p
		}
		return out
	}
	return display
}

// HaversineKm is the straight-line distance between two points.
func HaversineKm(a, b Point) float64 {
	const r = 6371.0
	rad := math.Pi / 180
	dLat := (b.Lat - a.Lat) * rad
	dLng := (b.Lng - a.Lng) * rad
	h := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(a.Lat*rad)*math.Cos(b.Lat*rad)*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * r * math.Asin(math.Sqrt(h))
}
