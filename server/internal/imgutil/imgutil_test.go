package imgutil

import (
	"bytes"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"image"
	"image/png"
	"testing"
)

// makePNGHeader builds a valid PNG signature + IHDR chunk with arbitrary width/height
// without allocating pixel data, simulating a decompression-bomb header.
func makePNGHeader(w, h uint32) []byte {
	var b bytes.Buffer
	b.Write([]byte("\x89PNG\r\n\x1a\n"))
	var ihdr bytes.Buffer
	_ = binary.Write(&ihdr, binary.BigEndian, w)
	_ = binary.Write(&ihdr, binary.BigEndian, h)
	ihdr.Write([]byte{8, 2, 0, 0, 0}) // 8-bit RGB

	_ = binary.Write(&b, binary.BigEndian, uint32(ihdr.Len()))
	var typAndData bytes.Buffer
	typAndData.WriteString("IHDR")
	typAndData.Write(ihdr.Bytes())
	b.Write(typAndData.Bytes())
	_ = binary.Write(&b, binary.BigEndian, crc32.ChecksumIEEE(typAndData.Bytes()))
	return b.Bytes()
}

func TestCheckDimensionsPixelCap(t *testing.T) {
	// 10,000 x 10,000 = 100M pixels (> MaxPixels = 40M).
	bomb := makePNGHeader(10_000, 10_000)
	if err := CheckDimensions(bomb, "image/png"); !errors.Is(err, ErrTooManyPixels) {
		t.Fatalf("CheckDimensions on 100MP PNG = %v, want ErrTooManyPixels", err)
	}
	// ForModel also refuses to decode images above MaxPixels.
	out, mt := ForModel(bomb, "image/png")
	if mt != "image/png" || !bytes.Equal(out, bomb) {
		t.Fatalf("ForModel should bypass >MaxPixels image untouched")
	}

	// Normal small PNG passes CheckDimensions.
	var small bytes.Buffer
	if err := png.Encode(&small, image.NewRGBA(image.Rect(0, 0, 32, 24))); err != nil {
		t.Fatal(err)
	}
	if err := CheckDimensions(small.Bytes(), "image/png"); err != nil {
		t.Fatalf("CheckDimensions small PNG: %v", err)
	}

	// Oversized side (> MaxSide = 1600) within MaxPixels downscales to MaxSide JPEG.
	var wide bytes.Buffer
	if err := png.Encode(&wide, image.NewRGBA(image.Rect(0, 0, 2000, 1000))); err != nil {
		t.Fatal(err)
	}
	scaled, scaledMT := ForModel(wide.Bytes(), "image/png")
	if scaledMT != "image/jpeg" {
		t.Fatalf("scaled mediaType = %q, want image/jpeg", scaledMT)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(scaled))
	if err != nil || cfg.Width != MaxSide || cfg.Height != 800 {
		t.Fatalf("scaled config = %+v, err=%v", cfg, err)
	}
}
