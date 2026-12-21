// Package api implements every endpoint of docs/archive/hackathon/planning/api-contract.md §3.
package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/erp"
	"github.com/kyowon1108/breakhackathon/server/internal/geo"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

type Config struct {
	Env       string
	UploadDir string
	WebDir    string
	KakaoKey  string
	// Geo looks up road distance/addresses after a trip is saved; nil = off
	// (tests).
	Geo geo.Provider
}

type Server struct {
	st   *store.Store
	ai   ai.Extractor
	erp  *erp.Client
	cfg  Config
	idem *idemStore
	src  *sources
	// readings runs odometer readings apart from the request (NFR-407).
	readings *readings
	// now is replaceable in tests.
	now func() time.Time
}

// New builds the server; ec may be nil (ERP off → fixtures).
func New(st *store.Store, ex ai.Extractor, ec *erp.Client, cfg Config) *Server {
	if ec == nil {
		ec = erp.New("", "", "")
	}
	return &Server{st: st, ai: ex, erp: ec, cfg: cfg, idem: newIdemStore(),
		src: &sources{m: map[string]erp.Source{}}, readings: newReadings(),
		now: func() time.Time { return time.Now().In(domain.KST) }}
}

// ---------- errors ----------

// apiError is the contract's error body {code, message, field?, count?, conflict?}.
type apiError struct {
	status   int
	Code     string                      `json:"code"`
	Message  string                      `json:"message"`
	Field    string                      `json:"field,omitempty"`
	Count    *int                        `json:"count,omitempty"`
	Conflict *domain.ReservationConflict `json:"conflict,omitempty"`
	// v2 (09-api.md): the open previous trip (PREV_TRIP_OPEN,
	// START_ODO_REQUIRED), the start photo conditions, and the latest trip
	// (TRIP_CHANGED).
	PrevTrip   *domain.OpenTrip `json:"prevTrip,omitempty"`
	Conditions []startCondition `json:"conditions,omitempty"`
	Trip       *domain.Trip     `json:"trip,omitempty"`
}

func (e *apiError) Error() string { return e.Code + ": " + e.Message }

func errf(status int, code, format string, a ...any) *apiError {
	return &apiError{status: status, Code: code, Message: fmt.Sprintf(format, a...)}
}

func badField(field, format string, a ...any) *apiError {
	e := errf(http.StatusBadRequest, "BAD_REQUEST", format, a...)
	e.Field = field
	return e
}

func notFound(what, id string) *apiError {
	return errf(http.StatusNotFound, "NOT_FOUND", "%s %s 없음", what, id)
}

// ---------- plumbing ----------

type handlerFunc func(w http.ResponseWriter, r *http.Request) error

func (s *Server) wrap(f handlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		err := f(w, r)
		if err == nil {
			return
		}
		var ae *apiError
		if !errors.As(err, &ae) {
			log.Printf("ERROR %s %s: %v", r.Method, r.URL.Path, err)
			ae = errf(http.StatusInternalServerError, "INTERNAL", "서버 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요.")
		} else if ae.status >= 500 {
			log.Printf("ERROR %s %s: %v", r.Method, r.URL.Path, err)
		}
		writeJSON(w, ae.status, ae)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		log.Printf("writeJSON: %v", err)
	}
}

func decode(r *http.Request, v any) error {
	body, err := io.ReadAll(io.LimitReader(r.Body, 2<<20))
	if err != nil {
		return badField("", "본문을 읽지 못했습니다")
	}
	if len(strings.TrimSpace(string(body))) == 0 {
		body = []byte("{}")
	}
	if err := json.Unmarshal(body, v); err != nil {
		var te *json.UnmarshalTypeError
		if errors.As(err, &te) {
			return badField(te.Field, "필드 %s 형식이 올바르지 않습니다", te.Field)
		}
		return badField("", "JSON 형식이 올바르지 않습니다")
	}
	return nil
}

// Handler builds the router.
func (s *Server) Handler() http.Handler {
	m := http.NewServeMux()
	h := func(pattern string, f handlerFunc) { m.HandleFunc(pattern, s.wrap(f)) }

	h("GET /api/health", s.health)

	h("GET /api/employees", s.listEmployees)
	h("GET /api/employees/{employeeId}/routes", s.listRoutes)
	h("POST /api/employees/{employeeId}/routes", s.saveRoute)
	h("DELETE /api/employees/{employeeId}/routes/{routeId}", s.deleteRoute)
	h("GET /api/projects", s.listProjects)
	h("GET /api/expense-categories", s.listExpenseCategories)

	h("GET /api/vehicles", s.listVehicles)
	h("GET /api/vehicles/{id}", s.getVehicle)
	h("GET /api/vehicles/{id}/availability", s.availability)
	h("GET /api/vehicles/{id}/start-check", s.getStartCheck)
	h("POST /api/vehicles", s.createVehicle)
	h("POST /api/vehicles/personal", s.createPersonalVehicle)
	h("PATCH /api/vehicles/{id}/fleet", s.patchFleet)
	h("GET /api/vehicles/{id}/maintenance", s.listMaintenance)
	h("POST /api/vehicles/{id}/maintenance", s.createMaintenance)
	h("DELETE /api/maintenance/{id}", s.deleteMaintenance)
	h("GET /api/maintenance/alerts", s.maintenanceAlerts)
	h("GET /api/stats", s.stats)
	h("POST /api/photos", s.uploadPhoto)
	h("PUT /api/vehicles/{id}", s.updateVehicle)
	h("DELETE /api/vehicles/{id}", s.deleteVehicle)

	h("POST /api/odometer/extract", s.extract)
	h("GET /api/photos/{id}", s.getPhoto)
	h("GET /api/photos/{id}/reading", s.getReading)
	h("POST /api/photos/{id}/reading/cancel", s.cancelReadingHandler)
	h("GET /api/config/reading", s.readingConfig)

	h("POST /api/trips/start", s.idempotent("trip-start", s.startTrip))
	h("POST /api/trips/{id}/end", s.idempotent("trip-end", s.endTrip))
	h("POST /api/trips/{id}/cancel", s.cancelTrip)
	h("POST /api/trips/{id}/supplement", s.supplementTrip)
	h("POST /api/trips", s.idempotent("trip-create", s.createTrip))
	h("GET /api/trips", s.listTrips)
	h("GET /api/trips/export", s.exportTrips)
	h("GET /api/trips/export/preview", s.exportPreviewHandler)
	h("GET /api/trips/organize", s.listOrganize)
	h("POST /api/trips/organize", s.idempotent("trip-organize", s.saveOrganize))
	h("GET /api/trips/{id}", s.getTrip)
	h("PATCH /api/trips/{id}", s.patchTripDriver)

	h("GET /api/geo/reverse", s.geoReverse)

	h("GET /api/admin/trips", s.listAdminTrips)
	h("GET /api/admin/trips/{id}", s.getTrip)
	h("GET /api/admin/trips/{id}/gap", s.getTripGap)
	h("PATCH /api/admin/trips/{id}", s.patchTrip)
	h("POST /api/admin/trips/{id}/close", s.adminCloseTrip)
	h("POST /api/admin/trips/confirm-bulk", s.confirmBulk)
	h("POST /api/admin/trips/{id}/confirm", s.confirmTrip)
	h("POST /api/admin/trips/{id}/unconfirm", s.unconfirmTrip)
	h("GET /api/admin/dispatch", s.adminDispatch)
	h("GET /api/admin/ledger", s.listLedger)
	h("GET /api/admin/ledger/{vehicleId}", s.getVehicleLedger)
	h("POST /api/admin/ledger/{vehicleId}/gaps/ack", s.ackVehicleGap)
	h("GET /api/admin/export", s.exportTrips)
	h("GET /api/admin/export/preview", s.exportPreviewHandler)
	h("GET /api/admin/export/zip", s.exportZip)
	h("GET /api/admin/reservations", s.listAdminReservations)
	h("POST /api/admin/reservations/{id}/cancel", s.adminCancelReservation)
	h("POST /api/admin/reservations/{id}/check-request", s.createReservationCheckRequest)
	h("GET /api/admin/settings", s.getSettings)
	h("PUT /api/admin/settings", s.putSettings)
	h("GET /api/admin/who-drove", s.whoDrove)
	h("GET /api/admin/overview", s.adminOverview)
	h("POST /api/admin/record-requests", s.createRecordRequests)
	h("GET /api/admin/record-requests", s.listAdminRecordRequests)
	h("GET /api/record-requests", s.listDriverRecordRequests)

	h("GET /api/reservations", s.listReservations)
	h("GET /api/reservations/options", s.reservationOptionsHandler)
	h("GET /api/reservations/{id}", s.getReservation)
	h("POST /api/reservations", s.idempotent("reservation-create", s.createReservation))
	h("PATCH /api/reservations/{id}", s.patchReservation)
	h("DELETE /api/reservations/{id}", s.deleteReservation)

	// Unknown /api paths → JSON 404.
	h("/api/", func(w http.ResponseWriter, r *http.Request) error {
		return errf(http.StatusNotFound, "NOT_FOUND", "no route %s %s", r.Method, r.URL.Path)
	})

	m.Handle("/uploads/", http.StripPrefix("/uploads/", http.FileServer(noDirFS{http.Dir(s.cfg.UploadDir)})))
	m.Handle("/", s.spa())
	return logRequests(m)
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) error {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "env": s.cfg.Env, "ai": s.ai.Name(), "erp": s.erpStatus()})
	return nil
}

// ---------- static web (SPA) ----------

func (s *Server) spa() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		clean := filepath.Clean("/" + r.URL.Path)
		p := filepath.Join(s.cfg.WebDir, clean)
		if fi, err := os.Stat(p); err == nil && !fi.IsDir() {
			if strings.HasPrefix(clean, "/assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			http.ServeFile(w, r, p)
			return
		}
		index := filepath.Join(s.cfg.WebDir, "index.html")
		if _, err := os.Stat(index); err != nil {
			http.Error(w, "web app not built", http.StatusNotFound)
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, index)
	})
}

// noDirFS hides directory listings.
type noDirFS struct{ fs http.FileSystem }

func (n noDirFS) Open(name string) (http.File, error) {
	f, err := n.fs.Open(name)
	if err != nil {
		return nil, err
	}
	if fi, err := f.Stat(); err == nil && fi.IsDir() {
		f.Close()
		return nil, os.ErrNotExist
	}
	return f, nil
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(c int) { s.status = c; s.ResponseWriter.WriteHeader(c) }

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: 200}
		next.ServeHTTP(rec, r)
		log.Printf("%s %s %d %s", r.Method, r.URL.RequestURI(), rec.status, time.Since(start).Round(time.Millisecond))
	})
}
