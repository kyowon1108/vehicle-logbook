// Package store keeps everything in one SQLite file (DATA_DIR/app.db). Each
// entity is a JSON document keyed by id; the data set is small, so filtering
// happens in Go. All access goes through a transaction; writes are
// serialized (one connection + mutex), so check-then-insert (reservation
// overlap, same-person in-use trip) is atomic.
package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	_ "modernc.org/sqlite"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/seed"
)

var tables = []string{"employees", "projects", "vehicles", "trips", "reservations", "photos", "maintenance", "kv", "idem", "routes", "record_requests", "gap_acks"}

type Store struct {
	db *sql.DB
	mu sync.Mutex
}

// Tx is one transaction.
type Tx struct{ tx *sql.Tx }

func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, err
	}
	path := filepath.Join(dataDir, "app.db")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=busy_timeout(10000)&_pragma=journal_mode(WAL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	for _, t := range tables {
		if _, err := db.Exec(fmt.Sprintf(`CREATE TABLE IF NOT EXISTS %s (id TEXT PRIMARY KEY, data TEXT NOT NULL)`, t)); err != nil {
			return nil, err
		}
	}
	return &Store{db: db}, nil
}

func (s *Store) Close() error { return s.db.Close() }

// Do runs fn in one transaction; commit on nil error, rollback otherwise.
// Do must not be nested.
func (s *Store) Do(fn func(tx *Tx) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	if err := fn(&Tx{tx}); err != nil {
		tx.Rollback()
		return err
	}
	return tx.Commit()
}

// ---------- generic helpers ----------

func getAll[T any](t *Tx, table string) ([]T, error) {
	rows, err := t.tx.Query("SELECT data FROM " + table + " ORDER BY id")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []T{}
	for rows.Next() {
		var raw string
		if err := rows.Scan(&raw); err != nil {
			return nil, err
		}
		var v T
		if err := json.Unmarshal([]byte(raw), &v); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func getOne[T any](t *Tx, table, id string) (*T, error) {
	var raw string
	err := t.tx.QueryRow("SELECT data FROM "+table+" WHERE id = ?", id).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var v T
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		return nil, err
	}
	return &v, nil
}

func put(t *Tx, table, id string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_, err = t.tx.Exec("INSERT INTO "+table+"(id, data) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data", id, string(b))
	return err
}

// NextID returns prefix + (max numeric suffix + 1), zero-padded to 2.
func (t *Tx) NextID(table, prefix string) (string, error) {
	rows, err := t.tx.Query("SELECT id FROM "+table+" WHERE id LIKE ?", prefix+"%")
	if err != nil {
		return "", err
	}
	defer rows.Close()
	maxN := 0
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return "", err
		}
		if n, err := strconv.Atoi(strings.TrimPrefix(id, prefix)); err == nil && n > maxN {
			maxN = n
		}
	}
	return fmt.Sprintf("%s%02d", prefix, maxN+1), rows.Err()
}

// ---------- typed accessors ----------

func (t *Tx) Employees() ([]domain.Employee, error) { return getAll[domain.Employee](t, "employees") }
func (t *Tx) Employee(id string) (*domain.Employee, error) {
	return getOne[domain.Employee](t, "employees", id)
}
func (t *Tx) PutEmployee(v *domain.Employee) error { return put(t, "employees", v.ID, v) }
func (t *Tx) Projects() ([]domain.Project, error)  { return getAll[domain.Project](t, "projects") }
func (t *Tx) Project(code string) (*domain.Project, error) {
	return getOne[domain.Project](t, "projects", code)
}
func (t *Tx) PutProject(v *domain.Project) error { return put(t, "projects", v.Code, v) }

func (t *Tx) Vehicles() ([]domain.Vehicle, error) { return getAll[domain.Vehicle](t, "vehicles") }
func (t *Tx) Vehicle(id string) (*domain.Vehicle, error) {
	return getOne[domain.Vehicle](t, "vehicles", id)
}
func (t *Tx) PutVehicle(v *domain.Vehicle) error {
	c := *v
	c.OpenTrip = nil // response-only
	return put(t, "vehicles", c.ID, c)
}

func (t *Tx) Trips() ([]domain.Trip, error) {
	ts, err := getAll[domain.Trip](t, "trips")
	for i := range ts {
		ts[i].NormPhotos()
	}
	return ts, err
}
func (t *Tx) Trip(id string) (*domain.Trip, error) {
	tr, err := getOne[domain.Trip](t, "trips", id)
	if tr != nil {
		tr.NormPhotos()
	}
	return tr, err
}
func (t *Tx) PutTrip(v *domain.Trip) error {
	c := *v
	c.NeedsSupplement = false   // response-only
	c.SuggestedDestination = "" // response-only
	c.UsualDistanceKm = nil     // response-only
	c.ReasonWord = ""           // response-only
	c.ReasonMore = 0            // response-only
	return put(t, "trips", c.ID, c)
}

func (t *Tx) GapAcks() ([]domain.GapAck, error) {
	return getAll[domain.GapAck](t, "gap_acks")
}
func (t *Tx) GapAck(id string) (*domain.GapAck, error) {
	return getOne[domain.GapAck](t, "gap_acks", id)
}
func (t *Tx) PutGapAck(v *domain.GapAck) error {
	return put(t, "gap_acks", v.ID, v)
}

func (t *Tx) RecordRequests() ([]domain.RecordRequest, error) {
	return getAll[domain.RecordRequest](t, "record_requests")
}
func (t *Tx) RecordRequest(id string) (*domain.RecordRequest, error) {
	return getOne[domain.RecordRequest](t, "record_requests", id)
}
func (t *Tx) PutRecordRequest(v *domain.RecordRequest) error {
	return put(t, "record_requests", v.ID, v)
}

func (t *Tx) Reservations() ([]domain.Reservation, error) {
	return getAll[domain.Reservation](t, "reservations")
}
func (t *Tx) Reservation(id string) (*domain.Reservation, error) {
	return getOne[domain.Reservation](t, "reservations", id)
}
func (t *Tx) PutReservation(v *domain.Reservation) error { return put(t, "reservations", v.ID, v) }

func (t *Tx) Maintenance() ([]domain.MaintenanceRecord, error) {
	return getAll[domain.MaintenanceRecord](t, "maintenance")
}
func (t *Tx) MaintenanceRecord(id string) (*domain.MaintenanceRecord, error) {
	return getOne[domain.MaintenanceRecord](t, "maintenance", id)
}
func (t *Tx) PutMaintenance(v *domain.MaintenanceRecord) error { return put(t, "maintenance", v.ID, v) }
func (t *Tx) DeleteMaintenance(id string) error {
	_, err := t.tx.Exec("DELETE FROM maintenance WHERE id = ?", id)
	return err
}

// Routes returns one person's saved routes (FR-131) in id order.
func (t *Tx) Routes(employeeID string) ([]domain.PersonalRoute, error) {
	all, err := getAll[domain.PersonalRoute](t, "routes")
	if err != nil {
		return nil, err
	}
	out := []domain.PersonalRoute{}
	for _, r := range all {
		if r.EmployeeID == employeeID {
			out = append(out, r)
		}
	}
	return out, nil
}
func (t *Tx) Route(id string) (*domain.PersonalRoute, error) {
	return getOne[domain.PersonalRoute](t, "routes", id)
}
func (t *Tx) PutRoute(v *domain.PersonalRoute) error { return put(t, "routes", v.ID, v) }
func (t *Tx) DeleteRoute(id string) error {
	_, err := t.tx.Exec("DELETE FROM routes WHERE id = ?", id)
	return err
}

// NextRouteID returns RT + a number never handed out before, so a trip's
// routeId never comes to mean another route after a delete.
func (t *Tx) NextRouteID() (string, error) {
	next, err := t.NextID("routes", "RT")
	if err != nil {
		return "", err
	}
	n, _ := strconv.Atoi(strings.TrimPrefix(next, "RT"))
	var seq int
	if raw, err := t.KV("routeSeq"); err != nil {
		return "", err
	} else if raw != nil {
		json.Unmarshal(*raw, &seq)
	}
	if seq+1 > n {
		n = seq + 1
	}
	if err := put(t, "kv", "routeSeq", n); err != nil {
		return "", err
	}
	return fmt.Sprintf("RT%02d", n), nil
}

func (t *Tx) Photo(id string) (*domain.Photo, error) { return getOne[domain.Photo](t, "photos", id) }
func (t *Tx) PutPhoto(v *domain.Photo) error         { return put(t, "photos", v.ID, v) }

// Settings returns the stored settings with v2 fields defaulted (DR-309).
func (t *Tx) Settings() (domain.AdminSettings, error) {
	v, err := getOne[domain.AdminSettings](t, "kv", "settings")
	if err != nil || v == nil {
		return domain.DefaultSettings, err
	}
	return v.WithDefaults(), nil
}
func (t *Tx) PutSettings(v domain.AdminSettings) error {
	return put(t, "kv", "settings", v.WithDefaults())
}

// KV reads one flag/value stored under id (nil when absent).
func (t *Tx) KV(id string) (*json.RawMessage, error) { return getOne[json.RawMessage](t, "kv", id) }

// PutKV stores v under id.
func (t *Tx) PutKV(id string, v any) error { return put(t, "kv", id, v) }

// IdemRecord is a saved response for a repeated request id (NFR-405).
type IdemRecord struct {
	Status      int    `json:"status"`
	ContentType string `json:"contentType"`
	Body        []byte `json:"body"`
	AtUnix      int64  `json:"atUnix"`
}

// Idem returns the record for key, or nil.
func (t *Tx) Idem(key string) (*IdemRecord, error) { return getOne[IdemRecord](t, "idem", key) }

// PutIdem stores a record and drops records older than before (unix s).
func (t *Tx) PutIdem(key string, rec IdemRecord, before int64) error {
	if _, err := t.tx.Exec("DELETE FROM idem WHERE json_extract(data, '$.atUnix') < ?", before); err != nil {
		return err
	}
	return put(t, "idem", key, rec)
}

// ---------- seeding ----------

// SeedIfEmpty loads fixtures on first start (or always when reset is true).
// Fixture checks are kept as authored; only new writes are re-judged.
// SeedFleetIfMissing upgrades a database seeded before §8: fleet fields of
// fixture vehicles that have none, and the fixture maintenance records when
// the table is empty. Runs once (kv 'fleetSeeded').
func (s *Store) SeedFleetIfMissing() error {
	return s.Do(func(t *Tx) error {
		var n int
		if err := t.tx.QueryRow(`SELECT COUNT(*) FROM kv WHERE id = 'fleetSeeded'`).Scan(&n); err != nil || n > 0 {
			return err
		}
		d, err := seed.Load()
		if err != nil {
			return err
		}
		for _, fv := range d.Vehicles {
			v, err := t.Vehicle(fv.ID)
			if err != nil {
				return err
			}
			if v == nil || v.RegisteredAt != nil || fv.RegisteredAt == nil {
				continue
			}
			v.RegisteredAt, v.InspectionDueAt, v.InsuranceDueAt = fv.RegisteredAt, fv.InspectionDueAt, fv.InsuranceDueAt
			v.Ownership, v.HarshUse, v.Turbo = fv.Ownership, fv.HarshUse, fv.Turbo
			if err := t.PutVehicle(v); err != nil {
				return err
			}
		}
		if err := t.tx.QueryRow(`SELECT COUNT(*) FROM maintenance`).Scan(&n); err != nil {
			return err
		}
		if n == 0 {
			for i := range d.Maintenance {
				m := d.Maintenance[i]
				if err := t.PutMaintenance(&m); err != nil {
					return err
				}
			}
		}
		return put(t, "kv", "fleetSeeded", true)
	})
}

// Clear deletes every row (RESET_DATA for the worksite demo data).
func (s *Store) Clear() error {
	return s.Do(func(t *Tx) error {
		for _, tb := range tables {
			if _, err := t.tx.Exec("DELETE FROM " + tb); err != nil {
				return err
			}
		}
		return nil
	})
}

func (s *Store) SeedIfEmpty(reset bool) (bool, error) {
	seeded := false
	err := s.Do(func(t *Tx) error {
		if reset {
			for _, tb := range tables {
				if _, err := t.tx.Exec("DELETE FROM " + tb); err != nil {
					return err
				}
			}
		} else {
			var n int
			if err := t.tx.QueryRow(`SELECT COUNT(*) FROM kv WHERE id = 'seeded'`).Scan(&n); err != nil {
				return err
			}
			if n > 0 {
				return nil
			}
		}
		d, err := seed.Load()
		if err != nil {
			return err
		}
		vehicles := map[string]domain.Vehicle{}
		for i := range d.Employees {
			if err := put(t, "employees", d.Employees[i].ID, d.Employees[i]); err != nil {
				return err
			}
		}
		for i := range d.Projects {
			if err := put(t, "projects", d.Projects[i].Code, d.Projects[i]); err != nil {
				return err
			}
		}
		for i := range d.Vehicles {
			v := d.Vehicles[i]
			if v.Category == "" {
				v.Category = "승용"
			}
			if v.Status != "maintenance" {
				v.Status = "available"
			}
			if v.Ownership == "" {
				v.Ownership = "owned"
			}
			v.DeletedAt = domain.NormTime(v.DeletedAt)
			vehicles[v.ID] = v
			if err := t.PutVehicle(&v); err != nil {
				return err
			}
		}
		tripRes := map[string]string{}
		for i := range d.Reservations {
			r := d.Reservations[i]
			if r.Usage == "" {
				r.Usage = "general"
			}
			r.StartAt = normStr(r.StartAt)
			r.EndAt = normStr(r.EndAt)
			r.UpdatedAt = normStr(r.UpdatedAt)
			if r.TripID != nil {
				tripRes[*r.TripID] = r.ID
			}
			if err := t.PutReservation(&r); err != nil {
				return err
			}
		}
		for i := range d.Trips {
			tr := d.Trips[i]
			v := vehicles[tr.VehicleID]
			tr.Kind, tr.PlateNo, tr.Model = v.Kind, v.PlateNo, v.Model
			tr.StartedAt = normStr(tr.StartedAt)
			tr.EndedAt = domain.NormTime(tr.EndedAt)
			tr.ConfirmedAt = domain.NormTime(tr.ConfirmedAt)
			tr.StartPhotoTakenAt = domain.NormTime(tr.StartPhotoTakenAt) // "미확인" → null
			tr.EndPhotoTakenAt = domain.NormTime(tr.EndPhotoTakenAt)
			tr.NormPhotos() // fixture "" photo url/hash → null
			if tr.Status == "" {
				tr.Status = domain.TripCompleted
				if tr.EndedAt == nil {
					tr.Status = domain.TripInUse
				}
			}
			if tr.Usage == "" {
				tr.Usage = "general"
			}
			if tr.Checks == nil {
				tr.Checks = []domain.TripCheck{}
			}
			if tr.Level == "" {
				tr.Level = "ok"
			}
			if tr.ReviewStatus == "" {
				tr.ReviewStatus = "unconfirmed"
			}
			if tr.ReservationID == nil {
				if rid, ok := tripRes[tr.ID]; ok {
					tr.ReservationID = &rid
				}
			}
			if err := t.PutTrip(&tr); err != nil {
				return err
			}
		}
		for i := range d.Maintenance {
			m := d.Maintenance[i]
			if m.CreatedAt == "" {
				m.CreatedAt = m.Date + "T09:00:00+09:00"
			}
			if err := t.PutMaintenance(&m); err != nil {
				return err
			}
		}
		if err := t.PutSettings(domain.DefaultSettings); err != nil {
			return err
		}
		seeded = true
		return put(t, "kv", "seeded", map[string]string{"at": domain.FormatTime(time.Now())})
	})
	return seeded, err
}

func normStr(s string) string {
	if t, ok := domain.ParseTime(s); ok {
		return domain.FormatTime(t)
	}
	return s
}
