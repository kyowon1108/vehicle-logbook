// Package seed embeds fixtures/*.json (copied in at build time; the
// Dockerfile refreshes the copy from the repo's fixtures/ directory).
package seed

import (
	"embed"
	"encoding/json"
	"fmt"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

//go:embed fixtures/*.json
var files embed.FS

type Data struct {
	Employees    []domain.Employee
	Projects     []domain.Project
	Vehicles     []domain.Vehicle
	Trips        []domain.Trip
	Reservations []domain.Reservation
	Maintenance  []domain.MaintenanceRecord
}

func Load() (Data, error) {
	var d Data
	for name, dst := range map[string]any{
		"employees.json":    &d.Employees,
		"projects.json":     &d.Projects,
		"vehicles.json":     &d.Vehicles,
		"trips.json":        &d.Trips,
		"reservations.json": &d.Reservations,
		"maintenance.json":  &d.Maintenance,
	} {
		b, err := files.ReadFile("fixtures/" + name)
		if err != nil {
			return d, fmt.Errorf("seed %s: %w", name, err)
		}
		if err := json.Unmarshal(b, dst); err != nil {
			return d, fmt.Errorf("seed %s: %w", name, err)
		}
	}
	return d, nil
}

// ExpenseCategory mirrors the ERP shape of fixtures/expenseCategories.json.
type ExpenseCategory struct {
	Account     string   `json:"account"`
	SubAccounts []string `json:"sub_accounts"`
}

// ExpenseCategories is the offline list for GET /api/expense-categories.
func ExpenseCategories() []ExpenseCategory {
	var out []ExpenseCategory
	if b, err := files.ReadFile("fixtures/expenseCategories.json"); err == nil {
		json.Unmarshal(b, &out)
	}
	return out
}
