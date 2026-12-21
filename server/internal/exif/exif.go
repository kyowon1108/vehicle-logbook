// Package exif reads the capture time (DateTimeOriginal) from a JPEG's EXIF
// block. Only what the contract needs; no external dependency.
package exif

import (
	"bytes"
	"encoding/binary"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

const (
	tagExifIFD          = 0x8769
	tagDateTime         = 0x0132
	tagDateTimeOriginal = 0x9003
	tagDateTimeDigit    = 0x9004
)

// TakenAt returns DateTimeOriginal (fallback DateTimeDigitized, DateTime) as
// a KST time. EXIF times carry no zone; they are read as KST wall clock.
func TakenAt(b []byte) (time.Time, bool) {
	tiff := findTIFF(b)
	if len(tiff) < 8 {
		return time.Time{}, false
	}
	var bo binary.ByteOrder
	switch string(tiff[:2]) {
	case "II":
		bo = binary.LittleEndian
	case "MM":
		bo = binary.BigEndian
	default:
		return time.Time{}, false
	}
	ifd0 := bo.Uint32(tiff[4:8])
	tags0 := readIFD(tiff, bo, ifd0)
	var candidates []string
	if off, ok := tags0[tagExifIFD]; ok {
		tagsE := readIFD(tiff, bo, off.value)
		for _, tag := range []uint16{tagDateTimeOriginal, tagDateTimeDigit} {
			if e, ok := tagsE[tag]; ok {
				candidates = append(candidates, e.ascii(tiff, bo))
			}
		}
	}
	if e, ok := tags0[tagDateTime]; ok {
		candidates = append(candidates, e.ascii(tiff, bo))
	}
	for _, s := range candidates {
		if t, err := time.ParseInLocation("2006:01:02 15:04:05", s, domain.KST); err == nil && t.Year() > 1990 {
			return t, true
		}
	}
	return time.Time{}, false
}

// findTIFF returns the TIFF header slice of the APP1 "Exif" segment.
func findTIFF(b []byte) []byte {
	if len(b) < 4 || b[0] != 0xFF || b[1] != 0xD8 {
		return nil
	}
	i := 2
	for i+4 <= len(b) {
		if b[i] != 0xFF {
			return nil
		}
		marker := b[i+1]
		if marker == 0xD9 || marker == 0xDA { // EOI / start of scan
			return nil
		}
		size := int(binary.BigEndian.Uint16(b[i+2 : i+4]))
		if size < 2 || i+2+size > len(b) {
			return nil
		}
		seg := b[i+4 : i+2+size]
		if marker == 0xE1 && bytes.HasPrefix(seg, []byte("Exif\x00\x00")) {
			return seg[6:]
		}
		i += 2 + size
	}
	return nil
}

type entry struct {
	typ   uint16
	count uint32
	value uint32 // value or offset
	raw   [4]byte
}

func (e entry) ascii(tiff []byte, bo binary.ByteOrder) string {
	if e.typ != 2 {
		return ""
	}
	var data []byte
	if e.count <= 4 {
		data = e.raw[:e.count]
	} else {
		end := int(e.value) + int(e.count)
		if int(e.value) < 0 || end > len(tiff) {
			return ""
		}
		data = tiff[e.value:end]
	}
	return string(bytes.TrimRight(data, "\x00 "))
}

func readIFD(tiff []byte, bo binary.ByteOrder, off uint32) map[uint16]entry {
	out := map[uint16]entry{}
	if int(off)+2 > len(tiff) {
		return out
	}
	n := int(bo.Uint16(tiff[off : off+2]))
	p := int(off) + 2
	for k := 0; k < n && p+12 <= len(tiff); k++ {
		var e entry
		tag := bo.Uint16(tiff[p : p+2])
		e.typ = bo.Uint16(tiff[p+2 : p+4])
		e.count = bo.Uint32(tiff[p+4 : p+8])
		copy(e.raw[:], tiff[p+8:p+12])
		e.value = bo.Uint32(tiff[p+8 : p+12])
		out[tag] = e
		p += 12
	}
	return out
}
