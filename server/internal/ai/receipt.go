package ai

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"strings"
)

// Fuel receipt reading (POST /api/photos side=receipt read=1). The prompt is
// benchmarks/fuel_receipt_prompt.txt from feat/yeonseo/fuel-receipt. The
// model only transcribes item lines; which items are fuel, the sums and the
// arithmetic check are done here in Go, never by the model.

//go:embed prompts/fuel_receipt.txt
var receiptPrompt string

// ReceiptPrompt is the instruction sent with the photo.
func ReceiptPrompt() string { return strings.TrimSpace(receiptPrompt) }

// ReceiptItem is one sold item line as printed.
type ReceiptItem struct {
	Name         string   `json:"name"`
	Liters       *float64 `json:"liters"`
	UnitPriceKrw *int     `json:"unit_price_krw"`
	AmountKrw    *int     `json:"amount_krw"`
}

// Receipt is the model's JSON (schema below). No card/approval numbers.
type Receipt struct {
	IsFuelStationReceipt bool          `json:"is_fuel_station_receipt"`
	IsCancelOnly         bool          `json:"is_cancel_only"`
	Items                []ReceiptItem `json:"items"`
	FinalPaidKrw         *int          `json:"final_paid_krw"`
	FuelLineText         string        `json:"fuel_line_text"`
	SupplyKrw            *int          `json:"supply_krw"`
	VatKrw               *int          `json:"vat_krw"`
	TotalKrw             *int          `json:"total_krw"`
}

// ReceiptExtractor reads a fuel receipt. All providers implement it.
type ReceiptExtractor interface {
	ExtractReceipt(ctx context.Context, img []byte, mediaType string) (Receipt, error)
}

// receiptSchema: nullable via type arrays (in-house LLM, local-llm.md) or
// anyOf (Anthropic structured outputs). additionalProperties false for strict.
func receiptSchema(anyOf bool) map[string]any {
	nullable := func(t string) map[string]any {
		if anyOf {
			return map[string]any{"anyOf": []any{map[string]any{"type": t}, map[string]any{"type": "null"}}}
		}
		return map[string]any{"type": []string{t, "null"}}
	}
	item := map[string]any{
		"type": "object",
		"properties": map[string]any{
			"name":           map[string]any{"type": "string"},
			"liters":         nullable("number"),
			"unit_price_krw": nullable("integer"),
			"amount_krw":     nullable("integer"),
		},
		"required":             []string{"name", "liters", "unit_price_krw", "amount_krw"},
		"additionalProperties": false,
	}
	return map[string]any{
		"type": "object",
		"properties": map[string]any{
			"is_fuel_station_receipt": map[string]any{"type": "boolean"},
			"is_cancel_only":          map[string]any{"type": "boolean"},
			"items":                   map[string]any{"type": "array", "items": item},
			"final_paid_krw":          nullable("integer"),
			"fuel_line_text":          map[string]any{"type": "string"},
			"supply_krw":              nullable("integer"),
			"vat_krw":                 nullable("integer"),
			"total_krw":               nullable("integer"),
		},
		"required":             []string{"is_fuel_station_receipt", "is_cancel_only", "items", "final_paid_krw", "fuel_line_text", "supply_krw", "vat_krw", "total_krw"},
		"additionalProperties": false,
	}
}

// ParseReceipt reads the model's JSON (possibly wrapped in prose/fence).
func ParseReceipt(provider, text string) (Receipt, error) {
	i, j := strings.Index(text, "{"), strings.LastIndex(text, "}")
	if i < 0 || j <= i {
		return Receipt{}, fmt.Errorf("%w: no JSON in receipt answer: %.200q", ErrFailed, text)
	}
	var r Receipt
	if err := json.Unmarshal([]byte(text[i:j+1]), &r); err != nil {
		return Receipt{}, fmt.Errorf("%w: bad receipt JSON: %v: %.200q", ErrFailed, err, text)
	}
	log.Printf("ai[%s]: receipt fuel=%v cancel=%v items=%d final=%v", provider, r.IsFuelStationReceipt, r.IsCancelOnly, len(r.Items), deref(r.FinalPaidKrw))
	return r, nil
}

func deref(p *int) any {
	if p == nil {
		return nil
	}
	return *p
}

// ---------- post-processing (server code, not the model) ----------

// ExcludedItem is a non-fuel line left out of the fuel amount.
type ExcludedItem struct {
	Name   string `json:"name"`
	Amount *int   `json:"amount"`
}

// ReceiptFlags marks fields the driver should look at: "unreadable" (no
// value) or "check" (the numbers on the line do not add up).
type ReceiptFlags struct {
	Liters string `json:"liters,omitempty"`
	Amount string `json:"amount,omitempty"`
}

// ReceiptRead is what the arrival screen gets (api-contract 8-4).
type ReceiptRead struct {
	IsFuelReceipt bool           `json:"isFuelReceipt"`
	CancelOnly    bool           `json:"cancelOnly"`
	FuelLiters    *float64       `json:"fuelLiters"`
	FuelAmount    *int           `json:"fuelAmount"`
	UnitPrice     *int           `json:"unitPrice"`
	FinalPaid     *int           `json:"finalPaid"`
	Excluded      []ExcludedItem `json:"excluded"`
	Flags         ReceiptFlags   `json:"flags"`
}

var fuelNames = []string{"휘발유", "경유", "lpg", "등유", "고급휘발유", "전기", "충전", "가솔린", "디젤", "gasoline", "diesel", "부탄"}

// IsFuelItem: 휘발유·경유·LPG·등유·고급휘발유·전기 충전 (and common
// spellings). 요소수·세차·상품 are not fuel.
func IsFuelItem(name string) bool {
	n := strings.ToLower(strings.ReplaceAll(name, " ", ""))
	if strings.Contains(n, "요소") || strings.Contains(n, "세차") {
		return false
	}
	for _, f := range fuelNames {
		if strings.Contains(n, f) {
			return true
		}
	}
	return false
}

// Summarize turns the transcription into fuel liters/amount, excluded items
// and flags. Card and approval numbers are never part of Receipt.
func Summarize(r Receipt) ReceiptRead {
	out := ReceiptRead{IsFuelReceipt: r.IsFuelStationReceipt, CancelOnly: r.IsCancelOnly, FinalPaid: r.FinalPaidKrw, Excluded: []ExcludedItem{}}
	if !r.IsFuelStationReceipt || r.IsCancelOnly {
		out.FinalPaid = nil
		return out
	}
	var liters float64
	var amount int
	nFuel, litersMissing, amountMissing, mismatch := 0, false, false, false
	for _, it := range r.Items {
		if !IsFuelItem(it.Name) {
			out.Excluded = append(out.Excluded, ExcludedItem{Name: strings.TrimSpace(it.Name), Amount: it.AmountKrw})
			continue
		}
		nFuel++
		if it.Liters == nil {
			litersMissing = true
		} else {
			liters += *it.Liters
		}
		if it.AmountKrw == nil {
			amountMissing = true
		} else {
			amount += *it.AmountKrw
		}
		if out.UnitPrice == nil && it.UnitPriceKrw != nil {
			out.UnitPrice = domainPtr(*it.UnitPriceKrw)
		}
		if it.Liters != nil && it.UnitPriceKrw != nil && it.AmountKrw != nil {
			calc := *it.Liters * float64(*it.UnitPriceKrw)
			diff := math.Abs(calc - float64(*it.AmountKrw))
			if diff > 500 || (*it.AmountKrw > 0 && diff/float64(*it.AmountKrw) > 0.02) {
				mismatch = true
			}
		}
	}
	if nFuel == 0 || litersMissing {
		out.Flags.Liters = "unreadable"
	} else {
		l := math.Round(liters*1000) / 1000
		out.FuelLiters = &l
	}
	if nFuel == 0 || amountMissing {
		out.Flags.Amount = "unreadable"
	} else {
		out.FuelAmount = domainPtr(amount)
		if mismatch {
			out.Flags.Amount = "check"
		}
	}
	return out
}

func domainPtr[T any](v T) *T { return &v }

// mockReceipt: plausible fixed answer so fake/dev without keys works.
func mockReceipt() Receipt {
	l := 40.12
	return Receipt{
		IsFuelStationReceipt: true,
		Items: []ReceiptItem{
			{Name: "휘발유", Liters: &l, UnitPriceKrw: domainPtr(1629), AmountKrw: domainPtr(65350)},
			{Name: "세차", AmountKrw: domainPtr(5000)},
		},
		FinalPaidKrw: domainPtr(70350),
		FuelLineText: "휘발유 40.12L 1,629 65,350",
		SupplyKrw:    domainPtr(63955),
		VatKrw:       domainPtr(6395),
		TotalKrw:     domainPtr(70350),
	}
}
