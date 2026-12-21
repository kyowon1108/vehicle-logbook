package api

import (
	"net/url"
	"strings"
	"testing"
)

// The on-screen sheet is the written file read back: title, header and the
// same data cells as the table preview.
func TestExportPreviewGrid(t *testing.T) {
	e := newEnv(t)
	p := e.get("/api/admin/export/preview?form=logbook&from=2026-12-01&to=2026-12-31")
	g, ok := p["grid"].(map[string]any)
	if !ok {
		t.Fatalf("no grid: %v", p["grid"])
	}
	rows := g["rows"].([]any)
	title := rows[0].([]any)[0].(string)
	sheet := g["sheet"].(string)
	if !strings.HasPrefix(title, "업무용 차량 운행기록부 (") || !strings.Contains(title, sheet) || g["dataFrom"].(float64) != 5 {
		t.Fatalf("grid title %q sheet %q", title, sheet)
	}
	tb := p["table"].(map[string]any)
	if tr := tb["rows"].([]any); len(tr) > 0 {
		first := tr[0].([]any)
		got := rows[4].([]any)
		for j := range first {
			if first[j] != "/" && first[j] != got[j] {
				t.Fatalf("cell %d: table %v, grid %v", j, first, got)
			}
		}
	}
	// Another sheet by name.
	sheets := p["sheets"].([]any)
	last := sheets[len(sheets)-1].(map[string]any)["name"].(string)
	q := e.get("/api/admin/export/preview?form=logbook&from=2026-12-01&to=2026-12-31&sheet=" + url.QueryEscape(last))
	if q["grid"].(map[string]any)["sheet"] != last {
		t.Fatalf("grid sheet %v, want %s", q["grid"].(map[string]any)["sheet"], last)
	}
	// The sheet's look travels with it: widths, heights and a style per cell.
	if len(g["colPx"].([]any)) != 12 || len(g["rowPx"].([]any)) != len(rows) || len(g["style"].([]any)) != len(rows) || len(g["styles"].([]any)) < 5 {
		t.Fatalf("grid look: %d cols, %d heights, %d style rows, %d styles", len(g["colPx"].([]any)), len(g["rowPx"].([]any)), len(g["style"].([]any)), len(g["styles"].([]any)))
	}
	head := g["styles"].([]any)[int(g["style"].([]any)[1].([]any)[0].(float64))].(map[string]any)
	if head["b"] != true || head["bg"] != "#F2F2F2" || head["h"] != "center" {
		t.Fatalf("header look: %v", head)
	}
	rv := e.get("/api/admin/export/preview?form=review&from=2026-12-01&to=2026-12-31")
	if rg, ok := rv["grid"].(map[string]any); !ok || rg["dataFrom"].(float64) != 3 || len(rg["styles"].([]any)) < 2 {
		t.Fatalf("review grid: %v", rv["grid"])
	}
	pp := e.get("/api/admin/export/preview?form=personal&from=2026-12-01&to=2026-12-31")
	if pg, ok := pp["grid"].(map[string]any); !ok || pg["dataFrom"].(float64) != 10 {
		t.Fatalf("personal grid: %v", pp["grid"])
	}
}
