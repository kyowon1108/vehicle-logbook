package excel

// Grid is one sheet of a written file read back cell by cell, so the screen
// can show the file as Excel would open it: the text each cell displays, and
// the sheet's own look (column widths, row heights, merged areas, fonts,
// alignment, fills, borders). The file is produced by the same writers
// (WriteLogbook, WritePersonal, WriteReview), never redrawn.

import (
	"bytes"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"

	"github.com/xuri/excelize/v2"
)

// GridMerge is a merged area, 1-based like the sheet (row, column, size).
type GridMerge struct {
	Row  int `json:"row"`
	Col  int `json:"col"`
	Rows int `json:"rows"`
	Cols int `json:"cols"`
}

// Grid is the visible part of one sheet: Rows[i][j] is the text of row i+1,
// column j+1. Title, Head and Sum are 1-based row numbers of the form's title
// row, header rows and total row; data rows start at DataFrom.
type Grid struct {
	Sheet    string      `json:"sheet"`
	Cols     int         `json:"cols"`
	Widths   []float64   `json:"widths"`
	Rows     [][]string  `json:"rows"`
	Merges   []GridMerge `json:"merges"`
	Title    []int       `json:"title"`
	Head     []int       `json:"head"`
	Sum      []int       `json:"sum"`
	DataFrom int         `json:"dataFrom"`
	// ColPx and RowPx are the column widths and row heights in screen
	// pixels at 100%; Styles are the distinct cell looks and Style[i][j] the
	// look of row i+1, column j+1 (0 = the plain default look). A merged
	// area's top-left cell carries the borders of the whole area.
	ColPx  []int       `json:"colPx"`
	RowPx  []int       `json:"rowPx"`
	Styles []GridStyle `json:"styles"`
	Style  [][]int     `json:"style"`
}

// GridLine is one cell edge: width in px (1 thin, 2 medium, 3 thick), line
// kind (solid | dashed | dotted | double) and color (#RRGGBB, "" = black).
type GridLine struct {
	W int    `json:"w"`
	S string `json:"s"`
	C string `json:"c,omitempty"`
}

// GridStyle is a cell look. Size is in points; H is left | center | right |
// "" (general: numbers right, text left) and V top | center | bottom ("" =
// bottom, Excel's default). Num marks a numeric value (general alignment).
type GridStyle struct {
	Bold   bool      `json:"b,omitempty"`
	Italic bool      `json:"i,omitempty"`
	Size   float64   `json:"sz,omitempty"`
	Color  string    `json:"fc,omitempty"`
	Fill   string    `json:"bg,omitempty"`
	H      string    `json:"h,omitempty"`
	V      string    `json:"v,omitempty"`
	Wrap   bool      `json:"wrap,omitempty"`
	Num    bool      `json:"n,omitempty"`
	Left   *GridLine `json:"l,omitempty"`
	Right  *GridLine `json:"r,omitempty"`
	Top    *GridLine `json:"t,omitempty"`
	Bottom *GridLine `json:"bt,omitempty"`
}

type gridLayout struct {
	cols     int
	title    []int
	head     []int
	sum      []int
	dataFrom int
}

var (
	logbookLayout  = gridLayout{cols: 12, title: []int{1}, head: []int{2, 3, 4}, dataFrom: logbookFirstRow}
	personalLayout = gridLayout{cols: 18, title: []int{1}, head: []int{8, 9}, sum: []int{7}, dataFrom: personalFirstRow}
)

// GridLogbook writes the 운행기록부 and reads back the sheet named sheet.
// A sheet not in the file (a car with no trips in the period) is shown as
// the empty form with that car in the title, as the writer would title it.
func GridLogbook(trips []LogbookTrip, sheet, plate, model string, dataRows int) (Grid, error) {
	var buf bytes.Buffer
	if err := writeLogbook(&buf, trips, kstZero, kstZero); err != nil {
		return Grid{}, err
	}
	_, names := logbookGroups(trips)
	if len(trips) > 0 && !contains(names, sheet) {
		buf.Reset()
		if err := writeLogbook(&buf, nil, kstZero, kstZero); err != nil {
			return Grid{}, err
		}
		g, err := readGrid(buf.Bytes(), "", logbookLayout, dataRows)
		if err != nil {
			return g, err
		}
		g.Sheet = sheet
		if len(g.Rows) > 0 && len(g.Rows[0]) > 0 && plate != "" {
			g.Rows[0][0] = fmt.Sprintf("업무용 차량 운행기록부 (%s / %s)", plate, model)
		}
		return g, nil
	}
	return readGrid(buf.Bytes(), sheet, logbookLayout, dataRows)
}

// GridPersonal writes the 개인차량 경비 정산서 and reads back one sheet.
func GridPersonal(trips []PersonalTrip, ratePerKm int, sheet string, dataRows int) (Grid, error) {
	var buf bytes.Buffer
	if err := writePersonal(&buf, trips, ratePerKm, kstZero, kstZero); err != nil {
		return Grid{}, err
	}
	return readGrid(buf.Bytes(), sheet, personalLayout, dataRows)
}

// GridReview writes the 검토용 목록 and reads back one of its sheets.
func GridReview(r Review, sheet string) (Grid, error) {
	var buf bytes.Buffer
	if err := WriteReview(&buf, r); err != nil {
		return Grid{}, err
	}
	// Row 1 is the totals row, row 2 the header, data from row 3 (writeTable).
	return readGrid(buf.Bytes(), sheet, gridLayout{sum: []int{1}, head: []int{2}, dataFrom: reviewFirstRow}, 0)
}

// kstZero: the writers do not print the period.
var kstZero time.Time

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}

// readGrid reads rows 1..(last filled data row) of sheet (first sheet when
// empty or missing), at least dataRows data rows deep.
func readGrid(file []byte, sheet string, lay gridLayout, dataRows int) (Grid, error) {
	f, err := excelize.OpenReader(bytes.NewReader(file))
	if err != nil {
		return Grid{}, err
	}
	defer f.Close()
	sheets := f.GetSheetList()
	if len(sheets) == 0 {
		return Grid{}, fmt.Errorf("excel: no sheet")
	}
	if !contains(sheets, sheet) {
		sheet = sheets[0]
	}
	rows, err := f.GetRows(sheet, excelize.Options{RawCellValue: false})
	if err != nil {
		return Grid{}, err
	}
	if lay.cols == 0 { // a sheet we built: as wide as its header row
		if len(rows) > 0 {
			lay.cols = len(rows[0])
		}
		for _, r := range rows {
			lay.cols = max(lay.cols, min(len(r), 64))
		}
		lay.cols = max(lay.cols, 1)
	}
	// A data row counts when one of its first eight cells (date … place)
	// has a value: the form's "/" marks and formula results ("0") do not.
	last := lay.dataFrom - 1
	for i := lay.dataFrom - 1; i < len(rows); i++ {
		for j, v := range rows[i] {
			if v = strings.TrimSpace(v); j < 8 && v != "" && v != "/" {
				last = i + 1
				break
			}
		}
	}
	if want := lay.dataFrom - 1 + dataRows; want > last {
		last = want
	}
	g := Grid{Sheet: sheet, Cols: lay.cols, Rows: make([][]string, last), Merges: []GridMerge{},
		Title: lay.title, Head: lay.head, Sum: lay.sum, DataFrom: lay.dataFrom}
	if g.Sum == nil {
		g.Sum = []int{}
	}
	for i := 0; i < last; i++ {
		row := make([]string, lay.cols)
		if i < len(rows) {
			for j := 0; j < lay.cols && j < len(rows[i]); j++ {
				row[j] = strings.TrimSpace(rows[i][j])
			}
		}
		g.Rows[i] = row
	}
	for j := 1; j <= lay.cols; j++ {
		name, _ := excelize.ColumnNumberToName(j)
		w, err := f.GetColWidth(sheet, name)
		if err != nil {
			w = 9
		}
		g.Widths = append(g.Widths, w)
	}
	merges, err := f.GetMergeCells(sheet)
	if err != nil {
		return g, err
	}
	for _, m := range merges {
		c1, r1, e1 := excelize.CellNameToCoordinates(m.GetStartAxis())
		c2, r2, e2 := excelize.CellNameToCoordinates(m.GetEndAxis())
		if e1 != nil || e2 != nil || c1 > lay.cols || r1 > last {
			continue
		}
		if c2 > lay.cols {
			c2 = lay.cols
		}
		g.Merges = append(g.Merges, GridMerge{Row: r1, Col: c1, Rows: r2 - r1 + 1, Cols: c2 - c1 + 1})
	}
	return g, readLook(f, sheet, &g)
}

// colPx is Excel's column width (characters of the default font) in pixels.
func colPx(w float64) int {
	if w <= 0 {
		return 0
	}
	return int(math.Floor(w*7 + 5))
}

// borderLine maps an Excel border style number (excelize styleBorders) to a
// screen line.
func borderLine(style int, color string) *GridLine {
	l := &GridLine{W: 1, S: "solid"}
	switch style {
	case 0:
		return nil
	case 2:
		l.W = 2
	case 5:
		l.W = 3
	case 6:
		l.W, l.S = 3, "double"
	case 3, 9, 11:
		l.S = "dashed"
	case 8, 10, 12, 13:
		l.W, l.S = 2, "dashed"
	case 4, 7:
		l.S = "dotted"
	}
	if c := strings.TrimPrefix(strings.ToUpper(color), "FF"); len(c) == 6 && c != "000000" {
		l.C = "#" + c
	} else if len(color) == 6 && strings.ToUpper(color) != "000000" {
		l.C = "#" + strings.ToUpper(color)
	}
	return l
}

func hexColor(c string) string {
	c = strings.TrimPrefix(strings.ToUpper(c), "#")
	if len(c) == 8 {
		c = c[2:]
	}
	if len(c) != 6 {
		return ""
	}
	return "#" + c
}

// readLook fills ColPx, RowPx, Styles and Style from the sheet's formatting.
func readLook(f *excelize.File, sheet string, g *Grid) error {
	g.ColPx = make([]int, g.Cols)
	for j := range g.ColPx {
		g.ColPx[j] = colPx(g.Widths[j])
		name, _ := excelize.ColumnNumberToName(j + 1)
		if vis, err := f.GetColVisible(sheet, name); err == nil && !vis {
			g.ColPx[j] = 0
		}
	}
	g.RowPx = make([]int, len(g.Rows))
	for i := range g.RowPx {
		h, err := f.GetRowHeight(sheet, i+1)
		if err != nil || h <= 0 {
			h = 15
		}
		g.RowPx[i] = int(math.Round(h * 96 / 72))
	}
	g.Styles = []GridStyle{{}}
	index := map[string]int{"{}": 0}
	add := func(st GridStyle) int {
		key := fmt.Sprintf("%+v|%+v|%+v|%+v|%+v", st, st.Left, st.Right, st.Top, st.Bottom)
		if k, ok := index[key]; ok {
			return k
		}
		g.Styles = append(g.Styles, st)
		index[key] = len(g.Styles) - 1
		return len(g.Styles) - 1
	}
	cache := map[int]GridStyle{}
	look := func(r, c int) (GridStyle, error) {
		cell, _ := excelize.CoordinatesToCellName(c, r)
		id, err := f.GetCellStyle(sheet, cell)
		if err != nil {
			return GridStyle{}, err
		}
		st, ok := cache[id]
		if !ok {
			xs, err := f.GetStyle(id)
			if err != nil || xs == nil {
				return GridStyle{}, nil
			}
			if xs.Font != nil {
				st.Bold, st.Italic, st.Size = xs.Font.Bold, xs.Font.Italic, xs.Font.Size
				if fc := hexColor(f.GetBaseColor(xs.Font.Color, xs.Font.ColorIndexed, xs.Font.ColorTheme)); fc != "#000000" {
					st.Color = fc
				}
			}
			if xs.Fill.Type == "pattern" && xs.Fill.Pattern == 1 && len(xs.Fill.Color) > 0 {
				if bg := hexColor(xs.Fill.Color[0]); bg != "#FFFFFF" {
					st.Fill = bg
				}
			}
			if xs.Alignment != nil {
				st.H = map[string]string{"left": "left", "center": "center", "centerContinuous": "center", "right": "right", "distributed": "center", "justify": "left", "fill": "left"}[xs.Alignment.Horizontal]
				st.V = map[string]string{"top": "top", "center": "center", "distributed": "center", "justify": "center"}[xs.Alignment.Vertical]
				st.Wrap = xs.Alignment.WrapText
			}
			for _, b := range xs.Border {
				line := borderLine(b.Style, b.Color)
				switch b.Type {
				case "left":
					st.Left = line
				case "right":
					st.Right = line
				case "top":
					st.Top = line
				case "bottom":
					st.Bottom = line
				}
			}
			cache[id] = st
		}
		raw, _ := f.GetCellValue(sheet, cellName(c, r), excelize.Options{RawCellValue: true})
		if t, _ := f.GetCellType(sheet, cellName(c, r)); t != excelize.CellTypeSharedString && t != excelize.CellTypeInlineString && raw != "" {
			if _, err := strconv.ParseFloat(strings.TrimSpace(raw), 64); err == nil {
				st.Num = true
			}
		}
		return st, nil
	}
	looks := make([][]GridStyle, len(g.Rows))
	for i := range g.Rows {
		looks[i] = make([]GridStyle, g.Cols)
		for j := 0; j < g.Cols; j++ {
			st, err := look(i+1, j+1)
			if err != nil {
				return err
			}
			looks[i][j] = st
		}
	}
	// A merged area shows the borders of its edge cells on its top-left.
	for _, m := range g.Merges {
		r0, c0 := m.Row-1, m.Col-1
		r1, c1 := min(r0+m.Rows, len(g.Rows))-1, c0+m.Cols-1
		st := looks[r0][c0]
		edge := func(cur *GridLine, pick func(GridStyle) *GridLine, cells [][2]int) *GridLine {
			if cur != nil {
				return cur
			}
			for _, rc := range cells {
				if l := pick(looks[rc[0]][rc[1]]); l != nil {
					return l
				}
			}
			return nil
		}
		var top, bottom, left, right [][2]int
		for c := c0; c <= c1; c++ {
			top, bottom = append(top, [2]int{r0, c}), append(bottom, [2]int{r1, c})
		}
		for r := r0; r <= r1; r++ {
			left, right = append(left, [2]int{r, c0}), append(right, [2]int{r, c1})
		}
		st.Top = edge(st.Top, func(s GridStyle) *GridLine { return s.Top }, top)
		st.Left = edge(st.Left, func(s GridStyle) *GridLine { return s.Left }, left)
		st.Bottom = edge(looks[r1][c0].Bottom, func(s GridStyle) *GridLine { return s.Bottom }, bottom)
		st.Right = edge(looks[r0][c1].Right, func(s GridStyle) *GridLine { return s.Right }, right)
		looks[r0][c0] = st
	}
	g.Style = make([][]int, len(g.Rows))
	for i := range looks {
		g.Style[i] = make([]int, g.Cols)
		for j, st := range looks[i] {
			g.Style[i][j] = add(st)
		}
	}
	return nil
}

func cellName(c, r int) string {
	n, _ := excelize.CoordinatesToCellName(c, r)
	return n
}
