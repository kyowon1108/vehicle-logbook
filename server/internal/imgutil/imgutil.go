// Package imgutil sniffs upload types and shrinks large photos before they go
// to a model (local-llm.md: long side ~1,600px). The stored original is never
// changed.
package imgutil

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
	"net/http"
)

const (
	MaxSide   = 1600
	MaxPixels = 40_000_000
)

var (
	ErrTooManyPixels = errors.New("image pixel count exceeds limit")
	ErrInvalidImage  = errors.New("invalid image dimensions")
)

// CheckDimensions verifies that JPEG/PNG uploads have valid dimensions and do
// not exceed MaxPixels (protecting against decompression bombs).
func CheckDimensions(b []byte, mediaType string) error {
	if mediaType != "image/jpeg" && mediaType != "image/png" {
		return nil
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
		return ErrInvalidImage
	}
	if int64(cfg.Width)*int64(cfg.Height) > MaxPixels {
		return ErrTooManyPixels
	}
	return nil
}

// Sniff returns image/jpeg, image/png, image/heic or "" for anything else.
func Sniff(b []byte) string {
	if len(b) >= 12 && string(b[4:8]) == "ftyp" {
		switch string(b[8:12]) {
		case "heic", "heix", "hevc", "hevx", "mif1", "msf1", "heim", "heis":
			return "image/heic"
		}
	}
	switch ct := http.DetectContentType(b); ct {
	case "image/jpeg", "image/png":
		return ct
	}
	return ""
}

// ForModel returns bytes + media type suitable for a vision model: JPEG/PNG
// whose long side is ≤ MaxSide is returned unchanged; larger images are
// box-downscaled and re-encoded as JPEG (quality 85).
func ForModel(b []byte, mediaType string) ([]byte, string) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || int64(cfg.Width)*int64(cfg.Height) > MaxPixels {
		return b, mediaType
	}
	long := max(cfg.Width, cfg.Height)
	if long <= MaxSide && len(b) < 4<<20 {
		return b, mediaType
	}
	src, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return b, mediaType
	}
	scale := float64(MaxSide) / float64(long)
	if scale > 1 {
		scale = 1
	}
	w := max(1, int(float64(cfg.Width)*scale))
	h := max(1, int(float64(cfg.Height)*scale))
	dst := boxResize(src, w, h)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 85}); err != nil {
		return b, mediaType
	}
	return out.Bytes(), "image/jpeg"
}

func boxResize(src image.Image, w, h int) *image.RGBA {
	sb := src.Bounds()
	sw, sh := sb.Dx(), sb.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		y0 := sb.Min.Y + y*sh/h
		y1 := max(y0+1, sb.Min.Y+(y+1)*sh/h)
		for x := 0; x < w; x++ {
			x0 := sb.Min.X + x*sw/w
			x1 := max(x0+1, sb.Min.X+(x+1)*sw/w)
			var r, g, bl, n uint64
			// Sample at most 4x4 points per box to stay fast on big photos.
			stepY := max(1, (y1-y0)/4)
			stepX := max(1, (x1-x0)/4)
			for yy := y0; yy < y1; yy += stepY {
				for xx := x0; xx < x1; xx += stepX {
					cr, cg, cb, _ := src.At(xx, yy).RGBA()
					r += uint64(cr)
					g += uint64(cg)
					bl += uint64(cb)
					n++
				}
			}
			dst.SetRGBA(x, y, color.RGBA{uint8(r / n >> 8), uint8(g / n >> 8), uint8(bl / n >> 8), 255})
		}
	}
	return dst
}
