package excel

import (
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"
)

const (
	logbookSheet    = "Sheet1" // sheet name inside the template
	logbookFirstRow = 5        // first data row
	logbookLastRow  = 31       // last pre-formatted data row ("/" in A, C, K)
)

// logbookGroup is one vehicle sheet of the logbook.
type logbookGroup struct {
	vehicleID    string
	plate, model string
	trips        []LogbookTrip
}

// logbookGroups groups trips by vehicle (vehicles ordered by plate number,
// trips by start time) and names the sheets; the writer and the preview
// both use it. No trips → no groups and the one name "운행기록부".
func logbookGroups(trips []LogbookTrip) ([]*logbookGroup, []string) {
	byID := map[string]*logbookGroup{}
	var groups []*logbookGroup
	for _, t := range trips {
		g := byID[t.VehicleID]
		if g == nil {
			g = &logbookGroup{vehicleID: t.VehicleID, plate: t.PlateNo, model: t.Model}
			byID[t.VehicleID] = g
			groups = append(groups, g)
		}
		if t.SheetOnly {
			continue
		}
		g.trips = append(g.trips, t)
	}
	sort.SliceStable(groups, func(i, j int) bool { return groups[i].plate < groups[j].plate })
	for _, g := range groups {
		sort.SliceStable(g.trips, func(a, b int) bool { return g.trips[a].StartedAt.Before(g.trips[b].StartedAt) })
	}
	labels := make([]string, len(groups))
	for i, g := range groups {
		labels[i] = g.plate
	}
	if len(labels) == 0 {
		labels = []string{"운행기록부"}
	}
	return groups, sheetNames(labels, "차량")
}

func writeLogbook(w io.Writer, trips []LogbookTrip, _, _ time.Time) error {
	groups, names := logbookGroups(trips)
	pkg, _, err := cloneSheets(logbookTemplate, logbookSheet, names)
	if err != nil {
		return err
	}
	f, err := excelize.OpenReader(strings.NewReader(string(pkg)))
	if err != nil {
		return err
	}
	defer f.Close()

	if len(groups) == 0 {
		// Header-only file: clear the sample vehicle in the title.
		if err := f.SetCellStr(names[0], "A1", "업무용 차량 운행기록부 (          /          )"); err != nil {
			return err
		}
	}
	for i, g := range groups {
		sh := names[i]
		if err := f.SetCellStr(sh, "A1", fmt.Sprintf("업무용 차량 운행기록부 (%s / %s)", g.plate, g.model)); err != nil {
			return err
		}
		for k, t := range g.trips {
			row := logbookFirstRow + k
			if row > logbookLastRow {
				if err := copyRowStyle(f, sh, logbookLastRow, row, "A", "L"); err != nil {
					return err
				}
			}
			if err := fillLogbookRow(f, sh, row, t); err != nil {
				return err
			}
		}
	}
	_, err = f.WriteTo(w)
	return err
}

func fillLogbookRow(f *excelize.File, sh string, row int, t LogbookTrip) error {
	r := strconv.Itoa(row)
	set := func(col string, v any) error { return f.SetCellValue(sh, col+r, v) }

	start := t.StartedAt.In(kst)
	if err := set("A", mdDate(start)); err != nil {
		return err
	}
	if err := set("B", start.Format("15:04")); err != nil {
		return err
	}
	if t.EndedAt != nil {
		end := t.EndedAt.In(kst)
		if err := set("C", mdDate(end)); err != nil {
			return err
		}
		if err := set("D", end.Format("15:04")); err != nil {
			return err
		}
	} else if row > logbookLastRow {
		if err := set("C", "/"); err != nil {
			return err
		}
	}
	if err := set("E", t.Department); err != nil {
		return err
	}
	if err := set("F", t.EmployeeName); err != nil {
		return err
	}
	if err := set("G", t.StartOdo); err != nil {
		return err
	}
	if t.EndOdo != nil {
		if err := set("H", *t.EndOdo); err != nil {
			return err
		}
	}
	dist := t.DistanceKm
	if dist == nil && t.EndOdo != nil {
		d := *t.EndOdo - t.StartOdo
		dist = &d
	}
	if dist != nil {
		d := *dist
		if d < 0 {
			d = 0
		}
		if err := set("I", d); err != nil {
			return err
		}
	}
	if err := set("J", t.Destination); err != nil {
		return err
	}
	fuels := t.Fuels
	if len(fuels) == 0 && (t.FuelLiters != nil || t.FuelAmount != nil || t.FuelCard != "") {
		fuels = []LogbookFuel{{Liters: t.FuelLiters, Amount: t.FuelAmount, Card: t.FuelCard}}
	}
	var fuelLines, cardLines []string
	for _, fu := range fuels {
		fuelLines = append(fuelLines, fuelText(fu.Liters, fu.Amount))
		cardLines = append(cardLines, cardLabel(fu.Card))
	}
	fuelRows := 1 // lines K and L take; empty fuel entries write nothing
	if fuel := strings.TrimSpace(strings.Join(fuelLines, "\n")); fuel != "" {
		if err := set("K", strings.Join(fuelLines, "\n")); err != nil {
			return err
		}
		fuelRows = len(fuelLines)
	} else if row > logbookLastRow {
		if err := set("K", "/"); err != nil {
			return err
		}
	}
	if card := strings.TrimSpace(strings.Join(cardLines, "\n")); card != "" {
		if err := set("L", strings.Join(cardLines, "\n")); err != nil {
			return err
		}
		fuelRows = len(cardLines)
	}
	// Several lines in one cell: wrap and make the row tall enough.
	lines := max(strings.Count(t.Destination, "\n")+1, fuelRows)
	if lines > 1 {
		for _, col := range []string{"J", "K", "L"} {
			if err := wrapCell(f, sh, col+r); err != nil {
				return err
			}
		}
		if h, err := f.GetRowHeight(sh, row); err == nil && h > 0 {
			_ = f.SetRowHeight(sh, row, h*float64(lines))
		}
	}
	return nil
}

func cardLabel(card string) string {
	switch card {
	case "corporate":
		return "법인"
	case "personal":
		return "개인"
	}
	return ""
}

// wrapCell turns on text wrapping for one cell, keeping its other styles.
func wrapCell(f *excelize.File, sh, cell string) error {
	id, err := f.GetCellStyle(sh, cell)
	if err != nil {
		return err
	}
	st, err := f.GetStyle(id)
	if err != nil {
		return err
	}
	if st.Alignment == nil {
		st.Alignment = &excelize.Alignment{}
	}
	st.Alignment.WrapText = true
	nid, err := f.NewStyle(st)
	if err != nil {
		return err
	}
	return f.SetCellStyle(sh, cell, cell, nid)
}

// mdDate formats like the handwritten example: "1/14".
func mdDate(t time.Time) string { return fmt.Sprintf("%d/%d", int(t.Month()), t.Day()) }

// fuelText formats the 주유 cell "ℓ / 금액", e.g. "32.5 / 55,250".
func fuelText(liters *float64, amount *int) string {
	if liters == nil && amount == nil {
		return ""
	}
	l, a := "", ""
	if liters != nil {
		l = strconv.FormatFloat(*liters, 'f', 1, 64)
	}
	if amount != nil {
		a = commas(*amount)
	}
	return strings.TrimSpace(l + " / " + a)
}

func commas(n int) string {
	s := strconv.Itoa(n)
	neg := strings.HasPrefix(s, "-")
	if neg {
		s = s[1:]
	}
	var b strings.Builder
	for i, c := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	if neg {
		return "-" + b.String()
	}
	return b.String()
}

// copyRowStyle gives row `to` the cell styles and height of row `from`.
func copyRowStyle(f *excelize.File, sh string, from, to int, firstCol, lastCol string) error {
	c1, _ := excelize.ColumnNameToNumber(firstCol)
	c2, _ := excelize.ColumnNameToNumber(lastCol)
	for c := c1; c <= c2; c++ {
		col, _ := excelize.ColumnNumberToName(c)
		st, err := f.GetCellStyle(sh, col+strconv.Itoa(from))
		if err != nil {
			return err
		}
		if err := f.SetCellStyle(sh, col+strconv.Itoa(to), col+strconv.Itoa(to), st); err != nil {
			return err
		}
	}
	if h, err := f.GetRowHeight(sh, from); err == nil {
		_ = f.SetRowHeight(sh, to, h)
	}
	return nil
}
