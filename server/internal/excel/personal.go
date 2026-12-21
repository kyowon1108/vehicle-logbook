package excel

import (
	"bytes"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"
)

const (
	personalSheet    = "개인경비 청구 내역서"
	personalListSh   = "목록" // hidden sheet with the dropdown sources
	personalFirstRow = 10
	personalLastRow  = 80  // last row with template formulas and dropdowns
	personalSumRow   = 120 // row-7 totals are =SUM(x8:x120)
)

// personalGroup is one employee's sheet of the claim form.
type personalGroup struct {
	name, dept string
	trips      []PersonalTrip
}

// personalGroups groups trips by employee (the form is a per-person monthly
// claim; employees ordered by name, trips by start time) and names the
// sheets; the writer and the preview both use it. One employee or none →
// the template sheet name.
func personalGroups(trips []PersonalTrip) ([]*personalGroup, []string) {
	byID := map[string]*personalGroup{}
	var groups []*personalGroup
	for _, t := range trips {
		key := t.EmployeeID
		if key == "" {
			key = t.EmployeeName
		}
		g := byID[key]
		if g == nil {
			g = &personalGroup{name: t.EmployeeName, dept: t.Department}
			byID[key] = g
			groups = append(groups, g)
		}
		g.trips = append(g.trips, t)
	}
	sort.SliceStable(groups, func(i, j int) bool { return groups[i].name < groups[j].name })
	for _, g := range groups {
		sort.SliceStable(g.trips, func(a, b int) bool { return g.trips[a].StartedAt.Before(g.trips[b].StartedAt) })
	}
	names := []string{personalSheet}
	if len(groups) > 1 {
		labels := make([]string, len(groups))
		for i, g := range groups {
			labels[i] = g.name
		}
		names = sheetNames(labels, "사원")
	}
	return groups, names
}

func writePersonal(w io.Writer, trips []PersonalTrip, ratePerKm int, _, _ time.Time) error {
	groups, names := personalGroups(trips)
	pkg, paths, err := cloneSheets(personalTemplate, personalSheet, names)
	if err != nil {
		return err
	}
	f, err := excelize.OpenReader(strings.NewReader(string(pkg)))
	if err != nil {
		return err
	}
	defer f.Close()

	lists, err := dropdownLists(f)
	if err != nil {
		return err
	}

	now := time.Now()
	cache := sheetCache{}
	for i := range names {
		sh := names[i]
		var gt []PersonalTrip
		if err := f.SetCellInt(sh, "R6", int64(ratePerKm)); err != nil {
			return err
		}
		if i < len(groups) {
			gt = groups[i].trips
		}
		cache[paths[i]] = personalCache(gt, ratePerKm, personalFirstRow, now)
		if i >= len(groups) {
			continue // empty export: header-only
		}
		g := groups[i]
		if err := f.SetCellStr(sh, "A4", g.dept); err != nil {
			return err
		}
		if err := f.SetCellStr(sh, "B4", g.name); err != nil {
			return err
		}
		last := personalFirstRow + len(g.trips) - 1
		for k, t := range g.trips {
			row := personalFirstRow + k
			if row > personalLastRow {
				if err := extendPersonalRow(f, sh, row); err != nil {
					return err
				}
			}
			if err := fillPersonalRow(f, sh, row, t, lists); err != nil {
				return err
			}
		}
		if last > personalSumRow {
			for _, col := range []string{"I", "J", "K", "L", "M", "N", "O", "P"} {
				if err := f.SetCellFormula(sh, col+"7", fmt.Sprintf("SUM(%s8:%s%d)", col, col, last)); err != nil {
					return err
				}
			}
		}
	}
	var buf bytes.Buffer
	if _, err := f.WriteTo(&buf); err != nil {
		return err
	}
	out, err := patchCachedValues(buf.Bytes(), cache)
	if err != nil {
		return err
	}
	_, err = w.Write(out)
	return err
}

func fillPersonalRow(f *excelize.File, sh string, row int, t PersonalTrip, lists [3][]string) error {
	r := strconv.Itoa(row)
	// A: date as an Excel serial so the template's yy/mm/dd format and the
	// B-column TEXT(A,"aaaa") weekday formula work.
	if err := f.SetCellInt(sh, "A"+r, int64(excelDate(t.StartedAt))); err != nil {
		return err
	}
	strs := []struct {
		col, v string
	}{
		{"C", matchList(t.AccountTitle, lists[0])},
		{"D", matchList(t.TripType, lists[1])},
		{"E", matchList(t.ClientName, lists[2])},
		{"F", t.Origin},
		{"G", t.Waypoint},
		{"H", t.Destination},
		{"Q", t.ProjectName},
		{"R", t.Memo},
	}
	for _, s := range strs {
		if s.v == "" {
			continue
		}
		if err := f.SetCellStr(sh, s.col+r, s.v); err != nil {
			return err
		}
	}
	if t.DistanceKm != nil {
		d := *t.DistanceKm
		if d < 0 {
			d = 0
		}
		if err := f.SetCellInt(sh, "I"+r, int64(d)); err != nil {
			return err
		}
	}
	ints := []struct {
		col string
		v   int
	}{
		{"K", t.TollCost}, {"L", t.ParkingCost}, {"M", t.DailyAllowance}, {"N", t.HolidayPay}, {"O", t.EtcCost},
	}
	for _, n := range ints {
		if n.v == 0 {
			continue // blank like the example; the cell format shows "-" anyway
		}
		if err := f.SetCellInt(sh, n.col+r, int64(n.v)); err != nil {
			return err
		}
	}
	return nil
}

// extendPersonalRow prepares a row past the template's last formula row:
// copies row 80's styles and writes the same B, J, P formulas.
func extendPersonalRow(f *excelize.File, sh string, row int) error {
	if err := copyRowStyle(f, sh, personalLastRow, row, "A", "R"); err != nil {
		return err
	}
	r := strconv.Itoa(row)
	if err := f.SetCellFormula(sh, "B"+r, fmt.Sprintf(`IF(A%s="","",TEXT(A%s,"aaaa"))`, r, r)); err != nil {
		return err
	}
	if err := f.SetCellFormula(sh, "J"+r, "$R$6*I"+r); err != nil {
		return err
	}
	return f.SetCellFormula(sh, "P"+r, fmt.Sprintf("SUM(J%s:O%s)", r, r))
}

// dropdownLists reads the dropdown sources from the hidden 목록 sheet:
// 계정과목 (A2:A8), 외근/출장 (C2:C5), 업체명 (E2:E38).
func dropdownLists(f *excelize.File) ([3][]string, error) {
	var out [3][]string
	rows, err := f.GetRows(personalListSh)
	if err != nil {
		return out, err
	}
	for i, row := range rows {
		if i == 0 {
			continue
		}
		for k, col := range []int{0, 2, 4} {
			if col < len(row) && strings.TrimSpace(row[col]) != "" {
				out[k] = append(out[k], row[col])
			}
		}
	}
	return out, nil
}

// matchList returns the dropdown item equal to v ignoring spaces (the
// template pads some items, e.g. "외    근", "기         타"), else v.
func matchList(v string, list []string) string {
	key := strings.Join(strings.Fields(v), "")
	if key == "" {
		return ""
	}
	for _, item := range list {
		if strings.Join(strings.Fields(item), "") == key {
			return item
		}
	}
	return v
}
