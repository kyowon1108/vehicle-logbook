package excel

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"strings"
	"testing"
	"time"
)

func TestPatchCachedValuesStripsExistingTypeAttr(t *testing.T) {
	const sheetPath = "xl/worksheets/sheet1.xml"
	origXML := `<?xml version="1.0" encoding="UTF-8"?>` +
		`<worksheet><sheetData><row r="10">` +
		`<c r="B10" s="5" t="n"><f>TEXT(A10,"aaaa")</f><v>0</v></c>` +
		`<c r="B11" t="s" s="5"><f>TEXT(A11,"aaaa")</f></c>` +
		`<c r="J10" s="6" t="n"><f>$R$6*I10</f><v>0</v></c>` +
		`</row></sheetData></worksheet>`

	var pkg bytes.Buffer
	zw := zip.NewWriter(&pkg)
	w, err := zw.Create(sheetPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := w.Write([]byte(origXML)); err != nil {
		t.Fatal(err)
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}

	patched, err := patchCachedValues(pkg.Bytes(), sheetCache{
		sheetPath: {
			"B10": {v: "월요일"},
			"B11": {v: "화요일"},
			"J10": {v: "3800"},
		},
	})
	if err != nil {
		t.Fatal(err)
	}

	zr, err := zip.NewReader(bytes.NewReader(patched), int64(len(patched)))
	if err != nil {
		t.Fatal(err)
	}
	rc, err := zr.File[0].Open()
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(rc)
	rc.Close()
	if err != nil {
		t.Fatal(err)
	}
	gotXML := string(raw)
	if strings.Contains(gotXML, `t="n"><f>TEXT`) || strings.Contains(gotXML, `t="s"`) {
		t.Fatalf("stale cell type attribute remained: %s", gotXML)
	}

	// Verify strict XML well-formedness and ensure no element has duplicate attributes.
	dec := xml.NewDecoder(bytes.NewReader(raw))
	cellTypes := map[string]string{}
	for {
		tok, err := dec.Token()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("invalid XML after patchCachedValues: %v (%s)", err, gotXML)
		}
		se, ok := tok.(xml.StartElement)
		if !ok {
			continue
		}
		seen := map[string]bool{}
		var ref, typ string
		for _, a := range se.Attr {
			if seen[a.Name.Local] {
				t.Fatalf("duplicate XML attribute %q on <%s>: %s", a.Name.Local, se.Name.Local, gotXML)
			}
			seen[a.Name.Local] = true
			if a.Name.Local == "r" {
				ref = a.Value
			}
			if a.Name.Local == "t" {
				typ = a.Value
			}
		}
		if se.Name.Local == "c" {
			cellTypes[ref] = typ
		}
	}
	if cellTypes["B10"] != "str" || cellTypes["B11"] != "str" || cellTypes["J10"] != "n" {
		t.Fatalf("unexpected cell types: %v (xml=%s)", cellTypes, gotXML)
	}
}

func TestNegativeDistanceClampedInExcelCacheAndPreview(t *testing.T) {
	neg := -25
	pos := 10
	now := time.Date(2026, 12, 19, 10, 0, 0, 0, kst)
	trips := []PersonalTrip{
		{EmployeeID: "E01", EmployeeName: "한서진", StartedAt: now, DistanceKm: &neg, TollCost: 1000},
		{EmployeeID: "E01", EmployeeName: "한서진", StartedAt: now, DistanceKm: &pos},
	}
	c := personalCache(trips, 190, 10, now)
	if c["J10"].v != "0" || c["P10"].v != "1000" || c["I7"].v != "10" {
		t.Fatalf("negative distance leaked into personalCache: %+v", c)
	}
	pv := TablePersonal(trips, 190, "", 50)
	if len(pv.Rows) != 2 || pv.Rows[0][8] != "0" || pv.Totals[8] != "10" {
		t.Fatalf("negative distance leaked into TablePersonal: rows=%v totals=%v", pv.Rows, pv.Totals)
	}
}
