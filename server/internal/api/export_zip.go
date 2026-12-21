package api

// GET /api/admin/export/zip?form=logbook|personal&from&to — every sheet of
// the chosen form, each as an xlsx of its own (the same file [내려받기]
// writes for that sheet), in one zip:
//
//	운행기록부: one file per corporate car (cars not driven too),
//	  운행기록부_{차종}_{차량번호}_{시작일}_{끝일}.xlsx; zip 운행기록부_{시작일}_{끝일}.zip
//	개인차량 경비 정산서: one file per person,
//	  개인차량정산서_{이름}_{시작일}_{끝일}.xlsx; zip 개인차량정산서_{시작일}_{끝일}.zip
//
// The review list is one sheet of its own and has no zip (400).
// File names carry the UTF-8 flag (bit 11) and the Info-ZIP Unicode Path
// extra field, so Windows Explorer, macOS Archive Utility and macOS unzip
// all show the Korean names.

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

func (s *Server) exportZip(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	form := strings.TrimSpace(q.Get("form"))
	if form == "" {
		form = formLogbook
	}
	if form != formLogbook && form != formPersonal {
		return badField("form", "전체 받기는 form=logbook 또는 personal")
	}
	vals := url.Values{}
	for k, v := range q {
		if k != "form" && k != "kind" && k != "sheet" {
			vals[k] = v
		}
	}
	vals.Set("form", form)
	eq, err := parseExportQuery(vals, s.now())
	if err != nil {
		return err
	}
	b, err := s.buildExport(eq)
	if err != nil {
		return err
	}
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, sf := range b.sheetFiles() {
		var file bytes.Buffer
		if err := sf.write(&file); err != nil {
			log.Printf("ERROR export zip %s %s: %v", form, sf.sheet, err)
			return errf(http.StatusInternalServerError, "INTERNAL", "엑셀 파일을 만들지 못했습니다")
		}
		fh := &zip.FileHeader{Name: sf.fileName, Method: zip.Deflate, Modified: s.now(), Extra: unicodePathExtra(sf.fileName)}
		// Made by Unix: macOS's bundled unzip runs names of a "made by
		// MS-DOS" entry through the OEM code page even with the UTF-8 flag
		// ("Illegal byte sequence"); for Unix entries it keeps the bytes.
		fh.SetMode(0o644)
		f, err := zw.CreateHeader(fh)
		if err != nil {
			return err
		}
		if _, err := f.Write(file.Bytes()); err != nil {
			return err
		}
	}
	if err := zw.Close(); err != nil {
		return err
	}
	span := eq.From.In(domain.KST).Format("20060102") + "_" + eq.To.In(domain.KST).Format("20060102")
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", contentDisposition(formTitles[form]+"_"+span+".zip", form+"_"+span+".zip"))
	w.Header().Set("Content-Length", strconv.Itoa(buf.Len()))
	w.WriteHeader(http.StatusOK)
	w.Write(buf.Bytes())
	return nil
}

// unicodePathExtra is the Info-ZIP Unicode Path extra field (0x7075):
// version 1, CRC-32 of the header name, the UTF-8 name. Unzip tools that
// ignore the UTF-8 flag (macOS's bundled unzip among them) read the name
// from here.
func unicodePathExtra(name string) []byte {
	n := []byte(name)
	out := make([]byte, 4+1+4+len(n))
	binary.LittleEndian.PutUint16(out[0:], 0x7075)
	binary.LittleEndian.PutUint16(out[2:], uint16(1+4+len(n)))
	out[4] = 1
	binary.LittleEndian.PutUint32(out[5:], crc32.ChecksumIEEE(n))
	copy(out[9:], n)
	return out
}
