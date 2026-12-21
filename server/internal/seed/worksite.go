package seed

// Worksite is the demo dataset of the admin/employee mockups
// (mockups/work-site*, fixtures/worksite.json, made by tools/worksite/gen.py).
// Its dates are written for baseDate 2026-12-21 at 10:27; LoadWorksite moves
// every date and time so that "today" and "now" of the data fall on the given
// now (whole days, plus up to -3h…+4h in 30-minute steps for the time of day).
// The same rule is in web/src/api/worksiteSeed.ts.

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

// WorksiteEmployee is a fictional person plus the department words used to
// pick a real ERP employee for them (first word that matches wins).
type WorksiteEmployee struct {
	domain.Employee
	Match []string `json:"match"`
}

type Worksite struct {
	BaseDate       string                     `json:"baseDate"`
	BaseNow        string                     `json:"baseNow"`
	Employees      []WorksiteEmployee         `json:"employees"`
	Projects       []domain.Project           `json:"projects"`
	Vehicles       []domain.Vehicle           `json:"vehicles"`
	Trips          []domain.Trip              `json:"trips"`
	Reservations   []domain.Reservation       `json:"reservations"`
	Maintenance    []domain.MaintenanceRecord `json:"maintenance"`
	RecordRequests []domain.RecordRequest     `json:"recordRequests"`
}

var (
	reDateTime = regexp.MustCompile(`^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\+09:00$`)
	reDate     = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
)

// WorksiteShift returns how far the data moves for now: whole days between
// baseDate and today (KST), and the time-of-day offset between baseNow
// (10:27) and now rounded to 30 minutes, kept within -3h…+4h so no trip
// crosses midnight.
func WorksiteShift(now time.Time) (days int, offset time.Duration) {
	now = now.In(domain.KST)
	base := time.Date(2026, 12, 21, 0, 0, 0, 0, domain.KST)
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, domain.KST)
	days = int(today.Sub(base).Hours()/24 + 0.5*sign(today.Sub(base).Hours()))
	mins := now.Hour()*60 + now.Minute() - (10*60 + 27)
	steps := int(float64(mins)/30 + 0.5*sign(float64(mins)))
	if steps < -6 {
		steps = -6
	}
	if steps > 8 {
		steps = 8
	}
	return days, time.Duration(steps) * 30 * time.Minute
}

func sign(f float64) float64 {
	if f < 0 {
		return -1
	}
	return 1
}

// LoadWorksite reads fixtures/worksite.json and moves its dates to now.
// Trips with a photo hash get a fake odometer picture (ODO digits SVG).
func LoadWorksite(now time.Time) (Worksite, error) {
	var w Worksite
	b, err := files.ReadFile("fixtures/worksite.json")
	if err != nil {
		return w, fmt.Errorf("seed worksite: %w", err)
	}
	var raw any
	if err := json.Unmarshal(b, &raw); err != nil {
		return w, fmt.Errorf("seed worksite: %w", err)
	}
	days, offset := WorksiteShift(now)
	raw = shiftDates(raw, days, offset)
	b, err = json.Marshal(raw)
	if err != nil {
		return w, err
	}
	if err := json.Unmarshal(b, &w); err != nil {
		return w, fmt.Errorf("seed worksite: %w", err)
	}
	for i := range w.Trips {
		t := &w.Trips[i]
		if t.StartPhotoHash != nil && t.StartPhotoURL == nil && t.StartOdo != nil {
			v := *t.StartOdo
			if t.OdoAi.Start != nil && t.OdoAi.Start.Value != nil {
				v = *t.OdoAi.Start.Value
			}
			t.StartPhotoURL = domain.Ptr(DemoOdoPhoto(v, t.ID, "START"))
		}
		if t.EndPhotoHash != nil && t.EndPhotoURL == nil && t.EndOdo != nil {
			t.EndPhotoURL = domain.Ptr(DemoOdoPhoto(*t.EndOdo, t.ID, "END"))
		}
	}
	return w, nil
}

func shiftDates(v any, days int, offset time.Duration) any {
	switch x := v.(type) {
	case map[string]any:
		for k, e := range x {
			x[k] = shiftDates(e, days, offset)
		}
		return x
	case []any:
		for i, e := range x {
			x[i] = shiftDates(e, days, offset)
		}
		return x
	case string:
		if reDateTime.MatchString(x) {
			if t, err := time.ParseInLocation("2006-01-02T15:04:05-07:00", x, domain.KST); err == nil {
				return domain.FormatTime(t.In(domain.KST).AddDate(0, 0, days).Add(offset))
			}
		}
		if reDate.MatchString(x) {
			if t, err := time.ParseInLocation("2006-01-02", x, domain.KST); err == nil {
				return t.AddDate(0, 0, days).Format("2006-01-02")
			}
		}
		return x
	}
	return v
}

// DemoOdoPhoto is the fake odometer picture of the fixtures (480×240 SVG,
// "ODO / 61,634 km / DEMO / T109 / END"). ASCII only.
func DemoOdoPhoto(odo int, tripID, side string) string {
	svg := fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240">`+
		`<rect width="480" height="240" rx="16" fill="#142033"/><g font-family="sans-serif" text-anchor="middle">`+
		`<text x="240" y="54" font-size="17" fill="#9cc6ea">ODO</text>`+
		`<text x="240" y="142" font-size="54" fill="#fff">%s km</text>`+
		`<text x="240" y="202" font-size="16" fill="#b1c1d1">DEMO / %s / %s</text></g></svg>`, commas(odo), tripID, side)
	return "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(svg))
}

func commas(n int) string {
	s := strconv.Itoa(n)
	out := ""
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			out += ","
		}
		out += string(c)
	}
	return out
}
