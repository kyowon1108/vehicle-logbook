package exif

import (
	"bytes"
	"encoding/binary"
	"testing"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

func makeJPEGApp1(exifBody []byte) []byte {
	var b bytes.Buffer
	b.Write([]byte{0xFF, 0xD8, 0xFF, 0xE1})
	segLen := uint16(2 + 6 + len(exifBody))
	_ = binary.Write(&b, binary.BigEndian, segLen)
	b.WriteString("Exif\x00\x00")
	b.Write(exifBody)
	b.Write([]byte{0xFF, 0xD9})
	return b.Bytes()
}

func TestTakenAtShortAndMalformedTIFF(t *testing.T) {
	cases := [][]byte{
		nil,
		{},
		{0xFF, 0xD8},
		makeJPEGApp1(nil),
		makeJPEGApp1([]byte{0x49}),
		makeJPEGApp1([]byte("II")),
		makeJPEGApp1([]byte("MM\x00*")),
		makeJPEGApp1([]byte("II*\x00\x08\x00\x00")), // 7 bytes (< 8)
		makeJPEGApp1([]byte("ZZ*\x00\x08\x00\x00\x00")),
	}
	for idx, raw := range cases {
		if got, ok := TakenAt(raw); ok || !got.IsZero() {
			t.Fatalf("case %d: expected (zero, false), got (%v, %v)", idx, got, ok)
		}
	}
}

func TestTakenAtValidDateTime(t *testing.T) {
	// Minimal little-endian TIFF with 1 IFD0 entry: tagDateTime (0x0132), ASCII count 20.
	var tiff bytes.Buffer
	tiff.Write([]byte{'I', 'I', 0x2A, 0x00})
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(8)) // IFD0 offset
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(1)) // 1 entry
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(tagDateTime))
	_ = binary.Write(&tiff, binary.LittleEndian, uint16(2))  // ASCII
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(20)) // count
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(26)) // value offset (8 + 2 + 12 + 4)
	_ = binary.Write(&tiff, binary.LittleEndian, uint32(0))  // next IFD
	tiff.WriteString("2026:12:19 09:30:15\x00")

	got, ok := TakenAt(makeJPEGApp1(tiff.Bytes()))
	want := time.Date(2026, 12, 19, 9, 30, 15, 0, domain.KST)
	if !ok || !got.Equal(want) {
		t.Fatalf("TakenAt = (%v, %v), want (%v, true)", got, ok, want)
	}
}
