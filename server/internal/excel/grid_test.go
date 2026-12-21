package excel

import (
	"bytes"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
)

func TestGridLogbookMatchesFile(t *testing.T) {
	start := time.Date(2026, 12, 2, 9, 10, 0, 0, kst)
	end := start.Add(150 * time.Minute)
	endOdo := 39866
	trips := []LogbookTrip{{VehicleID: "V02", PlateNo: "34나5678", Model: "카니발", Department: "영업1팀", EmployeeName: "한서진",
		StartedAt: start, EndedAt: &end, StartOdo: 39820, EndOdo: &endOdo, Destination: "수원 센터"}}
	g, err := GridLogbook(trips, "34나5678", "34나5678", "카니발", 30)
	if err != nil {
		t.Fatal(err)
	}
	if g.Sheet != "34나5678" || g.Cols != 12 || g.DataFrom != 5 || len(g.Rows) < 34 {
		t.Fatalf("grid shape: %+v", g)
	}
	if g.Rows[0][0] != "업무용 차량 운행기록부 (34나5678 / 카니발)" {
		t.Fatalf("title: %q", g.Rows[0][0])
	}
	want := logbookCells(trips[0])
	for j, v := range want {
		if v == "/" {
			v = g.Rows[4][j]
		}
		if g.Rows[4][j] != v {
			t.Fatalf("cell %d: grid %q, preview %q (row %v)", j, g.Rows[4][j], v, g.Rows[4])
		}
	}
	if len(g.Merges) == 0 {
		t.Fatal("merges missing")
	}
	// A car with no trips in the period: empty form titled with that car.
	e, err := GridLogbook(trips, "12가3456", "12가3456", "K5", 10)
	if err != nil || e.Rows[0][0] != "업무용 차량 운행기록부 (12가3456 / K5)" || e.Rows[4][5] != "" {
		t.Fatalf("empty sheet: %v %q", err, e.Rows[0][0])
	}
}

func TestGridPersonalHasSumRow(t *testing.T) {
	d := 40
	trips := []PersonalTrip{{EmployeeID: "E01", EmployeeName: "한서진", Department: "영업1팀",
		StartedAt: time.Date(2026, 12, 3, 9, 0, 0, 0, kst), Origin: "본사", Destination: "수원", DistanceKm: &d}}
	g, err := GridPersonal(trips, 190, "", 5)
	if err != nil {
		t.Fatal(err)
	}
	if g.Cols != 18 || g.Rows[9][8] == "" || g.Rows[6][9] == "" {
		t.Fatalf("personal grid: row10 %v row7 %v", g.Rows[9], g.Rows[6])
	}
	t.Logf("row1 %q row4 %v row7 %v row10 %v", g.Rows[0][0], g.Rows[3], g.Rows[6], g.Rows[9])
}

// The look sent to the screen is the file's own: widths, heights, fonts,
// fills, alignment and borders read back from the written workbook.
func TestGridLookMatchesFile(t *testing.T) {
	g, err := GridLogbook(nil, "", "", "", 27)
	if err != nil {
		t.Fatal(err)
	}
	if len(g.ColPx) != 12 || len(g.RowPx) != len(g.Rows) || len(g.Style) != len(g.Rows) || len(g.Styles) < 5 {
		t.Fatalf("look shape: cols %d rows %d/%d styles %d", len(g.ColPx), len(g.RowPx), len(g.Style), len(g.Styles))
	}
	var buf bytes.Buffer
	if err := writeLogbook(&buf, nil, kstZero, kstZero); err != nil {
		t.Fatal(err)
	}
	f, err := excelize.OpenReader(&buf)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	sh := f.GetSheetList()[0]
	// J column width 18.5 → 134px; row 1 height in px.
	if w, _ := f.GetColWidth(sh, "J"); g.ColPx[9] != colPx(w) || g.ColPx[9] != 134 {
		t.Fatalf("J width: file %v, grid %d", w, g.ColPx[9])
	}
	if h, _ := f.GetRowHeight(sh, 1); g.RowPx[0] != int(h*96/72+0.5) {
		t.Fatalf("row 1 height: file %v pt, grid %d px", h, g.RowPx[0])
	}
	for _, cell := range []string{"A1", "A2", "E3", "G4", "A5", "K5"} {
		c, r, _ := excelize.CellNameToCoordinates(cell)
		id, _ := f.GetCellStyle(sh, cell)
		xs, _ := f.GetStyle(id)
		st := g.Styles[g.Style[r-1][c-1]]
		if st.Bold != xs.Font.Bold || st.Size != xs.Font.Size {
			t.Fatalf("%s font: file %+v, grid %+v", cell, xs.Font, st)
		}
		if want := xs.Alignment.Horizontal; want != "" && st.H != want {
			t.Fatalf("%s align: file %q, grid %q", cell, want, st.H)
		}
		fill := ""
		if xs.Fill.Pattern == 1 && len(xs.Fill.Color) > 0 {
			fill = hexColor(xs.Fill.Color[0])
		}
		if fill != "" && fill != "#FFFFFF" && st.Fill != fill {
			t.Fatalf("%s fill: file %q, grid %q", cell, fill, st.Fill)
		}
		for _, b := range xs.Border {
			var got *GridLine
			switch b.Type {
			case "left":
				got = st.Left
			case "right":
				got = st.Right
			case "top":
				got = st.Top
			case "bottom":
				got = st.Bottom
			}
			if b.Style > 0 && got == nil {
				t.Fatalf("%s %s border missing", cell, b.Type)
			}
		}
	}
	// Header cells are bold on the grey fill; A1 (merged title) carries the
	// bottom border of the whole A1:L1 area.
	if st := g.Styles[g.Style[1][0]]; !st.Bold || st.Fill != "#F2F2F2" {
		t.Fatalf("A2 look: %+v", st)
	}
	if st := g.Styles[g.Style[0][0]]; st.Bottom == nil || st.Size != 14 {
		t.Fatalf("A1 look: %+v", st)
	}
}

func TestGridReviewHasLook(t *testing.T) {
	g, err := GridReview(Review{Trips: reviewTrips, Scope: reviewScope}, ReviewListSheet)
	if err != nil {
		t.Fatal(err)
	}
	if g.Cols != len(wantListHeaders) || g.Rows[1][0] != "구분" || g.DataFrom != 3 {
		t.Fatalf("review grid: cols %d, row 2 %v", g.Cols, g.Rows[1][:3])
	}
	if st := g.Styles[g.Style[1][0]]; !st.Bold || st.Fill == "" {
		t.Fatalf("review header look: %+v", st)
	}
}
