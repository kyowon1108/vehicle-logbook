package api

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http/httptest"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/xuri/excelize/v2"
)

// [전체 받기(zip)] = every sheet of the chosen form, one xlsx per sheet, each
// the same file [내려받기] writes for that sheet.
func TestExportZipOneFilePerSheet(t *testing.T) {
	e := newEnv(t)
	for _, form := range []string{"logbook", "personal"} {
		pv := e.get("/api/admin/export/preview?form=" + form + "&from=2026-12-01&to=2026-12-31")
		sheets := pv["sheets"].([]any)

		rec := httptest.NewRecorder()
		e.h.ServeHTTP(rec, httptest.NewRequest("GET", "/api/admin/export/zip?form="+form+"&from=2026-12-01&to=2026-12-31", nil))
		if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/zip" {
			t.Fatalf("%s zip: %d %s %s", form, rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
		}
		title := formTitles[form]
		if cd := rec.Header().Get("Content-Disposition"); !strings.Contains(cd, form+"_20261201_20261231.zip") ||
			!strings.Contains(cd, "UTF-8''"+urlPct(title+"_20261201_20261231.zip")) {
			t.Fatalf("%s disposition: %s", form, cd)
		}
		zr, err := zip.NewReader(bytes.NewReader(rec.Body.Bytes()), int64(rec.Body.Len()))
		if err != nil {
			t.Fatal(err)
		}
		if len(zr.File) != len(sheets) || len(sheets) == 0 {
			t.Fatalf("%s: %d files, %d sheets", form, len(zr.File), len(sheets))
		}
		seen := map[string]bool{}
		for i, f := range zr.File {
			if !utf8.ValidString(f.Name) || f.Flags&0x800 == 0 || f.NonUTF8 {
				t.Fatalf("%s: %q must be a UTF-8 flagged name (flags %#x)", form, f.Name, f.Flags)
			}
			if f.CreatorVersion>>8 != 3 {
				t.Fatalf("%s: %q must be made by Unix (macOS unzip), creator %#x", form, f.Name, f.CreatorVersion)
			}
			if !bytes.Contains(f.Extra, []byte(f.Name)) {
				t.Fatalf("%s: %q has no Unicode Path extra field", form, f.Name)
			}
			if !strings.HasPrefix(f.Name, title+"_") || !strings.HasSuffix(f.Name, "_20261201_20261231.xlsx") || seen[f.Name] {
				t.Fatalf("%s file %d name %q", form, i, f.Name)
			}
			seen[f.Name] = true
			rc, _ := f.Open()
			data, _ := io.ReadAll(rc)
			rc.Close()
			x, err := excelize.OpenReader(bytes.NewReader(data))
			if err != nil || len(visibleSheets(x)) != 1 {
				t.Fatalf("%s: %s must be a one-sheet workbook: %v", form, f.Name, err)
			}
			sh := sheets[i].(map[string]any)
			if form == "logbook" {
				// 운행기록부_{차종}_{차량번호}_{기간}.xlsx, sheet named after the plate.
				plate := visibleSheets(x)[0]
				if !strings.Contains(f.Name, "_"+plate+"_") || plate != sh["name"] {
					t.Fatalf("logbook file %q, sheet %q, preview sheet %v", f.Name, plate, sh["name"])
				}
				if a1, _ := x.GetCellValue(plate, "A1"); !strings.Contains(a1, plate) {
					t.Fatalf("logbook %s title %q", f.Name, a1)
				}
			}
			x.Close()

			// [내려받기] with that sheet writes the same file name and one sheet.
			one := e.raw("GET", "/api/admin/export?form="+form+"&from=2026-12-01&to=2026-12-31&sheet="+urlPct(sh["name"].(string)), nil)
			if one.Code != 200 || !strings.Contains(one.Header().Get("Content-Disposition"), urlPct(f.Name)) {
				t.Fatalf("%s single sheet %v: %d %s", form, sh["name"], one.Code, one.Header().Get("Content-Disposition"))
			}
			ox, err := excelize.OpenReader(bytes.NewReader(one.Body.Bytes()))
			if err != nil || len(visibleSheets(ox)) != 1 {
				t.Fatalf("%s single sheet %v: not one sheet: %v", form, sh["name"], err)
			}
			ox.Close()
		}
	}
	if code, body := e.do("GET", "/api/admin/export/zip?form=review&from=2026-12-01&to=2026-12-31", nil); code != 400 || body["field"] != "form" {
		t.Fatalf("review zip: %d %v", code, body)
	}
	if code, body := e.do("GET", "/api/admin/export/zip?from=2026-12-31&to=2026-12-01", nil); code != 400 || body["field"] != "to" {
		t.Fatalf("bad range: %d %v", code, body)
	}
	if code, body := e.do("GET", "/api/admin/export?form=logbook&from=2026-12-01&to=2026-12-31&sheet=없는시트", nil); code != 400 || body["field"] != "sheet" {
		t.Fatalf("unknown sheet: %d %v", code, body)
	}
}

// visibleSheets: the sheets a person sees (the personal form keeps its
// hidden 목록 sheet of dropdown sources).
func visibleSheets(x *excelize.File) []string {
	var out []string
	for _, n := range x.GetSheetList() {
		if v, _ := x.GetSheetVisible(n); v {
			out = append(out, n)
		}
	}
	return out
}

// urlPct %-encodes like contentDisposition's filename*.
func urlPct(s string) string {
	d := contentDisposition(s, "x")
	return d[strings.Index(d, "UTF-8''")+len("UTF-8''"):]
}
