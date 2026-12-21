package excel

import (
	"archive/zip"
	"bytes"
	_ "embed"
	"fmt"
	"io"
	"regexp"
	"strings"
	"time"
)

// Byte-identical copies of data/provided/forms/2. and 4.
//
//go:embed templates/logbook.xlsx
var logbookTemplate []byte

//go:embed templates/personal.xlsx
var personalTemplate []byte

var kst = time.FixedZone("KST", 9*3600)

// cloneSheets returns a copy of the xlsx package in src where the worksheet
// named srcName is renamed to names[0] and duplicated as names[1:], placed
// right after it. The copy is done on the raw package parts (sheet XML, its
// rels, printer settings, header/footer VML drawing, print-area defined
// names), so styles, merged cells, formulas, data validations (x14 extLst)
// and page setup carry over exactly. calcChain.xml is dropped so Excel
// rebuilds it (it would otherwise list only the original sheet's formulas).
// It also returns the worksheet part path of each name.
func cloneSheets(src []byte, srcName string, names []string) ([]byte, []string, error) {
	zr, err := zip.NewReader(bytes.NewReader(src), int64(len(src)))
	if err != nil {
		return nil, nil, err
	}
	parts := map[string][]byte{}
	var order []string
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			return nil, nil, err
		}
		b, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return nil, nil, err
		}
		parts[f.Name] = b
		order = append(order, f.Name)
	}

	wb := string(parts["xl/workbook.xml"])
	wbRels := string(parts["xl/_rels/workbook.xml.rels"])
	ct := string(parts["[Content_Types].xml"])

	// Locate the source <sheet> element.
	sheetRe := regexp.MustCompile(`<sheet name="` + regexp.QuoteMeta(xmlEscape(srcName)) + `" sheetId="(\d+)"[^>]*r:id="(rId\d+)"/>`)
	m := sheetRe.FindStringSubmatchIndex(wb)
	if m == nil {
		return nil, nil, fmt.Errorf("excel: sheet %q not in template", srcName)
	}
	srcSheetEl := wb[m[0]:m[1]]
	srcRID := wb[m[4]:m[5]]
	relRe := regexp.MustCompile(`<Relationship Id="` + srcRID + `" Type="[^"]+" Target="worksheets/([^"]+)"/>`)
	rm := relRe.FindStringSubmatch(wbRels)
	if rm == nil {
		return nil, nil, fmt.Errorf("excel: rel %s not found", srcRID)
	}
	srcFile := rm[1] // e.g. sheet1.xml
	srcXML := string(parts["xl/worksheets/"+srcFile])
	srcRels := string(parts["xl/worksheets/_rels/"+srcFile+".rels"])
	paths := []string{"xl/worksheets/" + srcFile}

	maxSheetID := 0
	for _, s := range regexp.MustCompile(`sheetId="(\d+)"`).FindAllStringSubmatch(wb, -1) {
		var n int
		fmt.Sscan(s[1], &n)
		if n > maxSheetID {
			maxSheetID = n
		}
	}

	// Rename the source sheet (and references in defined names).
	newSrcEl := strings.Replace(srcSheetEl, `name="`+xmlEscape(srcName)+`"`, `name="`+xmlEscape(names[0])+`"`, 1)
	var newEls strings.Builder
	newEls.WriteString(newSrcEl)
	oldRef := xmlEscape(quoteSheet(srcName)) + "!"
	wb = strings.ReplaceAll(wb, oldRef, xmlEscape(quoteSheet(names[0]))+"!")

	// Defined names local to the source sheet (print area etc.), to copy.
	dnRe := regexp.MustCompile(`<definedName [^>]*localSheetId="0"[^>]*>[^<]*</definedName>`)
	srcDNs := dnRe.FindAllString(wb, -1)
	var newDNs strings.Builder

	for i, name := range names[1:] {
		idx := i + 1
		sheetID := maxSheetID + idx
		rid := fmt.Sprintf("rId%d", 900+idx)
		file := fmt.Sprintf("sheet%d.xml", 900+idx)
		paths = append(paths, "xl/worksheets/"+file)

		newEls.WriteString(fmt.Sprintf(`<sheet name="%s" sheetId="%d" r:id="%s"/>`, xmlEscape(name), sheetID, rid))
		wbRels = strings.Replace(wbRels, "</Relationships>",
			fmt.Sprintf(`<Relationship Id="%s" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/%s"/></Relationships>`, rid, file), 1)
		ct = strings.Replace(ct, "</Types>",
			fmt.Sprintf(`<Override PartName="/xl/worksheets/%s" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`, file), 1)

		x := strings.Replace(srcXML, `tabSelected="1" `, "", 1)
		// Revision uids must not repeat across sheets; they are optional.
		x = regexp.MustCompile(` xr:uid="\{[0-9A-Fa-f-]+\}"`).ReplaceAllString(x, "")
		parts["xl/worksheets/"+file] = []byte(x)
		order = append(order, "xl/worksheets/"+file)

		if srcRels != "" {
			rels := srcRels
			// Give each copy its own printer settings / VML parts.
			for _, t := range regexp.MustCompile(`Target="\.\./([^"]+)"`).FindAllStringSubmatch(srcRels, -1) {
				target := t[1] // printerSettings/printerSettings1.bin, drawings/vmlDrawing1.vml
				dot := strings.LastIndex(target, ".")
				newTarget := fmt.Sprintf("%s_c%d%s", target[:dot], idx, target[dot:])
				parts["xl/"+newTarget] = parts["xl/"+target]
				order = append(order, "xl/"+newTarget)
				slash := strings.LastIndex(target, "/")
				subRels := "xl/" + target[:slash] + "/_rels/" + target[slash+1:] + ".rels"
				if b, ok := parts[subRels]; ok {
					ns := strings.LastIndex(newTarget, "/")
					p := "xl/" + newTarget[:ns] + "/_rels/" + newTarget[ns+1:] + ".rels"
					parts[p] = b
					order = append(order, p)
				}
				rels = strings.Replace(rels, `Target="../`+target+`"`, `Target="../`+newTarget+`"`, 1)
			}
			p := "xl/worksheets/_rels/" + file + ".rels"
			parts[p] = []byte(rels)
			order = append(order, p)
		}

		for _, dn := range srcDNs {
			d := strings.Replace(dn, `localSheetId="0"`, fmt.Sprintf(`localSheetId="%d"`, idx), 1)
			d = strings.ReplaceAll(d, xmlEscape(quoteSheet(names[0]))+"!", xmlEscape(quoteSheet(name))+"!")
			newDNs.WriteString(d)
		}
	}
	wb = strings.Replace(wb, srcSheetEl, newEls.String(), 1)
	if newDNs.Len() > 0 {
		wb = strings.Replace(wb, "</definedNames>", newDNs.String()+"</definedNames>", 1)
	}
	if len(names) > 1 {
		// Source must be the first sheet for localSheetId shifting to be right.
		if !strings.Contains(wb, "<sheets>"+newSrcEl) {
			return nil, nil, fmt.Errorf("excel: template sheet %q is not first", srcName)
		}
	}

	// Drop calcChain.
	delete(parts, "xl/calcChain.xml")
	wbRels = regexp.MustCompile(`<Relationship Id="rId\d+" Type="[^"]+/calcChain" Target="calcChain.xml"/>`).ReplaceAllString(wbRels, "")
	ct = strings.Replace(ct, `<Override PartName="/xl/calcChain.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.calcChain+xml"/>`, "", 1)
	// Recalculate formulas when the file is opened.
	wb = strings.Replace(wb, `<calcPr calcId="191029"/>`, `<calcPr calcId="191029" fullCalcOnLoad="1"/>`, 1)

	parts["xl/workbook.xml"] = []byte(wb)
	parts["xl/_rels/workbook.xml.rels"] = []byte(wbRels)
	parts["[Content_Types].xml"] = []byte(ct)

	var out bytes.Buffer
	zw := zip.NewWriter(&out)
	for _, name := range order {
		b, ok := parts[name]
		if !ok {
			continue
		}
		w, err := zw.Create(name)
		if err != nil {
			return nil, nil, err
		}
		if _, err := w.Write(b); err != nil {
			return nil, nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, nil, err
	}
	return out.Bytes(), paths, nil
}

var xmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")

func xmlEscape(s string) string { return xmlEscaper.Replace(s) }

// quoteSheet returns the sheet name as used in formulas: 'name'.
func quoteSheet(name string) string {
	return "'" + strings.ReplaceAll(name, "'", "''") + "'"
}

// sheetNames turns labels into unique, valid worksheet names.
func sheetNames(labels []string, fallback string) []string {
	bad := strings.NewReplacer("[", "(", "]", ")", ":", "-", "*", "-", "?", "-", "/", "-", `\`, "-")
	seen := map[string]bool{}
	out := make([]string, len(labels))
	for i, l := range labels {
		n := strings.TrimSpace(bad.Replace(l))
		n = strings.Trim(n, "'")
		if n == "" {
			n = fallback
		}
		if r := []rune(n); len(r) > 28 {
			n = string(r[:28])
		}
		base := n
		for k := 2; seen[strings.ToLower(n)]; k++ {
			// Excel allows 31 characters: shorten the base so "(k)" fits.
			suffix := fmt.Sprintf("(%d)", k)
			b := []rune(base)
			if room := 31 - len([]rune(suffix)); len(b) > room {
				b = b[:room]
			}
			n = string(b) + suffix
		}
		seen[strings.ToLower(n)] = true
		out[i] = n
	}
	return out
}

// excelDate returns the Excel serial day number for t's KST calendar date.
func excelDate(t time.Time) int {
	t = t.In(kst)
	d := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
	return int(d.Sub(time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)).Hours() / 24)
}
