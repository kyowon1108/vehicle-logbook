package excel

import (
	"archive/zip"
	"bytes"
	"io"
	"regexp"
	"strconv"
	"time"
)

// The template formulas (J=$R$6*I, P=SUM(J:O), B=TEXT(A,"aaaa"), row-7
// totals, C4=TODAY()) keep their cached result in <v>. Excel recalculates
// on open (fullCalcOnLoad), but previews and LibreOffice show the cached
// value, so we write the correct results there too. Formulas are untouched.

type cachedVal struct{ v string }

// sheetCache maps a worksheet part (xl/worksheets/sheetN.xml) to cell → value.
type sheetCache map[string]map[string]cachedVal

var (
	formulaCellRe  = regexp.MustCompile(`<c r="([A-Z]+[0-9]+)"([^>]*)>(<f[^>]*>[^<]*</f>|<f[^>]*/>)(?:<v>[^<]*</v>|<v/>|<v></v>)?</c>`)
	cellTypeAttrRe = regexp.MustCompile(`\s+t="[^"]*"`)
)

func patchCachedValues(pkg []byte, cache sheetCache) ([]byte, error) {
	zr, err := zip.NewReader(bytes.NewReader(pkg), int64(len(pkg)))
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	zw := zip.NewWriter(&out)
	for _, zf := range zr.File {
		rc, err := zf.Open()
		if err != nil {
			return nil, err
		}
		b, err := io.ReadAll(rc)
		rc.Close()
		if err != nil {
			return nil, err
		}
		if cells, ok := cache[zf.Name]; ok {
			b = formulaCellRe.ReplaceAllFunc(b, func(m []byte) []byte {
				sm := formulaCellRe.FindSubmatch(m)
				cv, ok := cells[string(sm[1])]
				if !ok {
					return m
				}
				attrs := sm[2]
				if _, err := strconv.ParseFloat(cv.v, 64); err != nil {
					attrs = append(cellTypeAttrRe.ReplaceAll(attrs, nil), ` t="str"`...)
				}
				var buf bytes.Buffer
				buf.WriteString(`<c r="`)
				buf.Write(sm[1])
				buf.WriteString(`"`)
				buf.Write(attrs)
				buf.WriteString(`>`)
				buf.Write(sm[3])
				buf.WriteString(`<v>`)
				buf.WriteString(xmlEscape(cv.v))
				buf.WriteString(`</v></c>`)
				return buf.Bytes()
			})
		}
		w, err := zw.CreateHeader(&zip.FileHeader{Name: zf.Name, Method: zip.Deflate})
		if err != nil {
			return nil, err
		}
		if _, err := w.Write(b); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

var koWeekday = [...]string{"일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"}

// personalCache computes the template formula results for one sheet.
func personalCache(trips []PersonalTrip, ratePerKm int, firstRow int, now time.Time) map[string]cachedVal {
	c := map[string]cachedVal{"C4": {v: strconv.Itoa(excelDate(now))}}
	var sum [8]int // I..P
	for k, t := range trips {
		r := strconv.Itoa(firstRow + k)
		dist := 0
		if t.DistanceKm != nil && *t.DistanceKm > 0 {
			dist = *t.DistanceKm
		}
		fuel := dist * ratePerKm
		total := fuel + t.TollCost + t.ParkingCost + t.DailyAllowance + t.HolidayPay + t.EtcCost
		c["B"+r] = cachedVal{v: koWeekday[t.StartedAt.In(kst).Weekday()]}
		c["J"+r] = cachedVal{v: strconv.Itoa(fuel)}
		c["P"+r] = cachedVal{v: strconv.Itoa(total)}
		for i, n := range []int{dist, fuel, t.TollCost, t.ParkingCost, t.DailyAllowance, t.HolidayPay, t.EtcCost, total} {
			sum[i] += n
		}
	}
	for i, col := range []string{"I", "J", "K", "L", "M", "N", "O", "P"} {
		c[col+"7"] = cachedVal{v: strconv.Itoa(sum[i])}
	}
	return c
}
