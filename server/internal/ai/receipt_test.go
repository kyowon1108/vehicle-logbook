package ai

import (
	"strings"
	"testing"
)

func f64(v float64) *float64 { return &v }
func i(v int) *int           { return &v }

func TestSummarizeExcludesCarWash(t *testing.T) {
	r := Summarize(mockReceipt())
	if r.FuelLiters == nil || *r.FuelLiters != 40.12 {
		t.Fatalf("liters = %v", r.FuelLiters)
	}
	if r.FuelAmount == nil || *r.FuelAmount != 65350 {
		t.Fatalf("amount = %v", r.FuelAmount)
	}
	if len(r.Excluded) != 1 || r.Excluded[0].Name != "세차" || *r.Excluded[0].Amount != 5000 {
		t.Fatalf("excluded = %+v", r.Excluded)
	}
	if r.FinalPaid == nil || *r.FinalPaid != 70350 {
		t.Fatalf("finalPaid = %v", r.FinalPaid)
	}
	if r.Flags.Liters != "" || r.Flags.Amount != "" {
		t.Fatalf("flags = %+v", r.Flags)
	}
}

func TestSummarizeCancelOnlyAndNotReceipt(t *testing.T) {
	c := mockReceipt()
	c.IsCancelOnly = true
	if r := Summarize(c); !r.CancelOnly || r.FuelAmount != nil || r.FuelLiters != nil || r.FinalPaid != nil {
		t.Fatalf("cancel-only = %+v", r)
	}
	if r := Summarize(Receipt{IsFuelStationReceipt: false}); r.IsFuelReceipt || r.FuelAmount != nil {
		t.Fatalf("not receipt = %+v", r)
	}
}

func TestSummarizeMismatchAndUnreadable(t *testing.T) {
	// 30L × 1,700 = 51,000 but printed 55,000 → amount "check".
	r := Summarize(Receipt{IsFuelStationReceipt: true, Items: []ReceiptItem{
		{Name: "경유", Liters: f64(30), UnitPriceKrw: i(1700), AmountKrw: i(55000)},
	}})
	if r.Flags.Amount != "check" || r.FuelAmount == nil || *r.FuelAmount != 55000 {
		t.Fatalf("mismatch = %+v", r)
	}
	// Liters not printed → liters "unreadable", amount still filled.
	r = Summarize(Receipt{IsFuelStationReceipt: true, Items: []ReceiptItem{
		{Name: "휘발유", AmountKrw: i(50000)}, {Name: "요소수", AmountKrw: i(9000)},
	}})
	if r.Flags.Liters != "unreadable" || r.FuelLiters != nil || *r.FuelAmount != 50000 || len(r.Excluded) != 1 {
		t.Fatalf("unreadable = %+v", r)
	}
}

func TestReceiptPromptAndSchema(t *testing.T) {
	if !strings.Contains(ReceiptPrompt(), "is_fuel_station_receipt") {
		t.Fatal("prompt not embedded")
	}
	if _, err := ParseReceipt("t", "```json\n{\"is_fuel_station_receipt\":true,\"is_cancel_only\":false,\"items\":[],\"final_paid_krw\":null,\"fuel_line_text\":\"\",\"supply_krw\":null,\"vat_krw\":null,\"total_krw\":null}\n```"); err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"휘발유", "경유", "LPG", "고급휘발유", "전기 충전"} {
		if !IsFuelItem(n) {
			t.Errorf("%s should be fuel", n)
		}
	}
	for _, n := range []string{"세차", "요소수", "커피"} {
		if IsFuelItem(n) {
			t.Errorf("%s should not be fuel", n)
		}
	}
}
