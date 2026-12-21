package api

// §8 (13:45 추가): personal-car registration, receipt photos, fleet info,
// maintenance records and alerts.

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/ai"
	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/exif"
	"github.com/kyowon1108/breakhackathon/server/internal/fleet"
	"github.com/kyowon1108/breakhackathon/server/internal/imgutil"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

// plateRe: 12가3456, 123가4567, 서울12가3456 (spaces removed first).
var plateRe = regexp.MustCompile(`^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)?\d{2,3}[가-힣]\d{4}$`)

func ValidPlate(p string) bool { return plateRe.MatchString(normPlate(p)) }

type personalVehicleInput struct {
	EmployeeID string `json:"employeeId"`
	PlateNo    string `json:"plateNo"`
	Model      string `json:"model"`
}

// POST /api/vehicles/personal
func (s *Server) createPersonalVehicle(w http.ResponseWriter, r *http.Request) error {
	var in personalVehicleInput
	if err := decode(r, &in); err != nil {
		return err
	}
	in.EmployeeID = strings.TrimSpace(in.EmployeeID)
	plate := normPlate(in.PlateNo)
	model := strings.TrimSpace(in.Model)
	if in.EmployeeID == "" {
		return badField("employeeId", "employeeId 필요")
	}
	s.ensureEmployee(r.Context(), in.EmployeeID)
	if !plateRe.MatchString(plate) {
		return errf(http.StatusBadRequest, "PLATE_INVALID", "차량번호 형식이 맞지 않습니다. 예: 12가3456, 123가4567").withField("plateNo")
	}
	if model == "" {
		return badField("model", "차종이 필요합니다")
	}
	var out domain.Vehicle
	err := s.st.Do(func(tx *store.Tx) error {
		e, err := tx.Employee(in.EmployeeID)
		if err != nil {
			return err
		}
		if e == nil {
			return badField("employeeId", "사원 %s 없음", in.EmployeeID)
		}
		vs, err := tx.Vehicles()
		if err != nil {
			return err
		}
		for _, o := range vs {
			if o.DeletedAt == nil && normPlate(o.PlateNo) == plate {
				return errf(http.StatusConflict, "PLATE_EXISTS", "이미 등록된 차량번호입니다(%s)", plate).withField("plateNo")
			}
		}
		id, err := tx.NextID("vehicles", "V")
		if err != nil {
			return err
		}
		owner := in.EmployeeID
		v := domain.Vehicle{ID: id, PlateNo: plate, Model: model, Kind: "personal", Category: "승용",
			Status: "available", OwnerEmployeeID: &owner, Ownership: "owned"}
		if err := tx.PutVehicle(&v); err != nil {
			return err
		}
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		out = wd.vehicleView(v)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (e *apiError) withField(f string) *apiError { e.Field = f; return e }

// POST /api/photos — multipart photo (+ side, default receipt); no AI call.
func (s *Server) uploadPhoto(w http.ResponseWriter, r *http.Request) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxPhotoBytes+1<<20)
	if err := r.ParseMultipartForm(maxPhotoBytes + 1<<20); err != nil {
		return errf(http.StatusRequestEntityTooLarge, "PHOTO_TOO_LARGE", "사진은 10MB 이하")
	}
	fhs := r.MultipartForm.File["photo"]
	if len(fhs) == 0 {
		return badField("photo", "photo 파일이 필요합니다")
	}
	b, ct, err := readPart(fhs[0])
	if err != nil {
		return err
	}
	side := strings.TrimSpace(r.FormValue("side"))
	if side == "" {
		side = "receipt"
	}
	sum := sha256.Sum256(b)
	id := newPhotoID()
	rel := filepath.Join("photos", id+extFor(ct))
	abs := filepath.Join(s.cfg.UploadDir, rel)
	if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(abs, b, 0o644); err != nil {
		return err
	}
	// Same as /api/photos/extract: EXIF in the file wins; else the client's
	// pre-resize reading (the fallback upload must not lose takenAt).
	var takenAt *string
	if t, ok := exif.TakenAt(b); ok {
		takenAt = domain.Ptr(domain.FormatTime(t))
	} else if c := strings.TrimSpace(r.FormValue("takenAt")); c != "" {
		takenAt = domain.NormTime(&c)
	}
	ph := domain.Photo{ID: id, Hash: hex.EncodeToString(sum[:]), Path: rel, ContentType: ct, TakenAt: takenAt,
		VehicleID: strings.TrimSpace(r.FormValue("vehicleId")), Side: side, CreatedAt: domain.FormatTime(s.now())}
	if err := s.st.Do(func(tx *store.Tx) error { return tx.PutPhoto(&ph) }); err != nil {
		return err
	}
	out := map[string]any{"photoId": id, "url": *photoURL(id), "takenAt": takenAt}
	if side == "receipt" && r.FormValue("read") == "1" {
		rd, rerr := s.readReceipt(r.Context(), b, ct)
		if rerr != nil {
			out["receiptError"] = rerr
		} else {
			out["receipt"] = rd
			if rd != nil && (rd.FuelLiters != nil || rd.FuelAmount != nil) {
				if rd.FuelLiters != nil {
					ph.ReceiptAiLiters = domain.Ptr(*rd.FuelLiters)
				}
				if rd.FuelAmount != nil {
					ph.ReceiptAiAmount = domain.Ptr(*rd.FuelAmount)
				}
				if err := s.st.Do(func(tx *store.Tx) error { return tx.PutPhoto(&ph) }); err != nil {
					return err
				}
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

// readReceipt runs the fuel-receipt model and the Go post-processing. The
// photo is already stored; failures come back as receiptError (200).
func (s *Server) readReceipt(ctx context.Context, b []byte, ct string) (*ai.ReceiptRead, *domain.ExtractError) {
	fail := &domain.ExtractError{Code: "AI_FAILED", Message: "읽지 못했습니다. 직접 입력해 주세요."}
	rx, ok := s.ai.(ai.ReceiptExtractor)
	if !ok || ct == "image/heic" {
		return nil, fail
	}
	img, mt := imgutil.ForModel(b, ct)
	rec, err := rx.ExtractReceipt(ctx, img, mt)
	if err != nil {
		log.Printf("ai[%s] receipt: %v", s.ai.Name(), err)
		if errors.Is(err, ai.ErrTimeout) {
			return nil, &domain.ExtractError{Code: "AI_TIMEOUT", Message: "인식 시간이 초과되었습니다. 직접 입력해 주세요."}
		}
		return nil, fail
	}
	rd := ai.Summarize(rec)
	return &rd, nil
}

// PATCH /api/vehicles/{id}/fleet — partial; null clears a date.
func (s *Server) patchFleet(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var raw map[string]json.RawMessage
	if err := decode(r, &raw); err != nil {
		return err
	}
	var out domain.Vehicle
	err := s.st.Do(func(tx *store.Tx) error {
		v, err := tx.Vehicle(id)
		if err != nil {
			return err
		}
		if v == nil || v.DeletedAt != nil {
			return notFound("차량", id)
		}
		date := func(field string, dst **string) error {
			m, ok := raw[field]
			if !ok {
				return nil
			}
			var s *string
			if err := json.Unmarshal(m, &s); err != nil {
				return badField(field, "%s는 YYYY-MM-DD 문자열", field)
			}
			if s == nil || strings.TrimSpace(*s) == "" {
				*dst = nil
				return nil
			}
			d := strings.TrimSpace(*s)
			if len(d) > 10 {
				d = d[:10]
			}
			if _, err := time.Parse("2006-01-02", d); err != nil {
				return badField(field, "%s는 YYYY-MM-DD", field)
			}
			*dst = &d
			return nil
		}
		for _, f := range []struct {
			name string
			dst  **string
		}{{"registeredAt", &v.RegisteredAt}, {"inspectionDueAt", &v.InspectionDueAt}, {"insuranceDueAt", &v.InsuranceDueAt}} {
			if err := date(f.name, f.dst); err != nil {
				return err
			}
		}
		if m, ok := raw["ownership"]; ok {
			var o string
			if err := json.Unmarshal(m, &o); err != nil || (o != "owned" && o != "lease" && o != "rent") {
				return badField("ownership", "ownership은 owned·lease·rent")
			}
			v.Ownership = o
		}
		boolField := func(field string) (*bool, error) {
			m, ok := raw[field]
			if !ok {
				return nil, nil
			}
			var b bool
			if err := json.Unmarshal(m, &b); err != nil {
				return nil, badField(field, "%s는 true/false", field)
			}
			return &b, nil
		}
		if b, err := boolField("harshUse"); err != nil {
			return err
		} else if b != nil {
			v.HarshUse = b
		}
		if b, err := boolField("turbo"); err != nil {
			return err
		} else if b != nil {
			v.Turbo = *b
		}
		if err := tx.PutVehicle(v); err != nil {
			return err
		}
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		out = wd.vehicleView(*v)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

func sortRecords(rs []domain.MaintenanceRecord) {
	sort.SliceStable(rs, func(i, j int) bool {
		if rs[i].Date != rs[j].Date {
			return rs[i].Date > rs[j].Date
		}
		return domain.IDLess(rs[j].ID, rs[i].ID)
	})
}

func recordsOf(all []domain.MaintenanceRecord, vehicleID string) []domain.MaintenanceRecord {
	out := []domain.MaintenanceRecord{}
	for _, m := range all {
		if m.VehicleID == vehicleID {
			out = append(out, m)
		}
	}
	sortRecords(out)
	return out
}

// fillRecordOdo gives records saved without an odometer the vehicle's
// odometer on that date: the latest arrival ODO of a trip that ended on or
// before the record day. When no trip ended on or before that date, the
// record keeps odo null so fleet judges it by time only (never polluting a
// past maintenance entry with today's LastOdo). recs is a copy.
func fillRecordOdo(recs []domain.MaintenanceRecord, trips []domain.Trip, v domain.Vehicle) []domain.MaintenanceRecord {
	for k := range recs {
		if recs[k].Odo != nil {
			continue
		}
		dayEnd, ok := parseDayOrTime(recs[k].Date, true)
		var best *int
		var bestAt time.Time
		if ok {
			for _, t := range trips {
				if t.VehicleID != v.ID || t.Cancelled() || t.EndOdo == nil || t.EndedAt == nil {
					continue
				}
				at, ok := domain.ParseTime(*t.EndedAt)
				if !ok || at.After(dayEnd) {
					continue
				}
				if best == nil || at.After(bestAt) {
					best, bestAt = domain.Ptr(*t.EndOdo), at
				}
			}
		}
		recs[k].Odo = best
	}
	return recs
}

// GET /api/vehicles/{id}/maintenance (newest first)
func (s *Server) listMaintenance(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var out []domain.MaintenanceRecord
	err := s.st.Do(func(tx *store.Tx) error {
		v, err := tx.Vehicle(id)
		if err != nil {
			return err
		}
		if v == nil {
			return notFound("차량", id)
		}
		all, err := tx.Maintenance()
		if err != nil {
			return err
		}
		out = recordsOf(all, id)
		return nil
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, out)
	return nil
}

type maintenanceInput struct {
	Date       string  `json:"date"`
	Odo        *int    `json:"odo"`
	Item       string  `json:"item"`
	Cost       int     `json:"cost"`
	Vendor     string  `json:"vendor"`
	Memo       string  `json:"memo"`
	EmployeeID *string `json:"employeeId"`
	// NextDueAt: 정기검사·보험 갱신의 다음 만료일. Empty = date + 2년(검사,
	// 승합·화물 차령 4년 초과 1년) or + 1년(보험).
	NextDueAt *string `json:"nextDueAt"`
}

// dueField is the vehicle date a record item moves (nil for other items).
func dueField(v *domain.Vehicle, item string) **string {
	switch item {
	case fleet.ItemInspection:
		return &v.InspectionDueAt
	case fleet.ItemInsurance:
		return &v.InsuranceDueAt
	}
	return nil
}

// POST /api/vehicles/{id}/maintenance
func (s *Server) createMaintenance(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in maintenanceInput
	if err := decode(r, &in); err != nil {
		return err
	}
	now := s.now()
	in.Item = strings.TrimSpace(in.Item)
	if !fleet.ValidItem(in.Item) {
		return badField("item", "item은 %s 중 하나", strings.Join(fleet.Items, "·"))
	}
	d := strings.TrimSpace(in.Date)
	if d == "" {
		d = now.Format("2006-01-02")
	}
	if len(d) > 10 {
		d = d[:10]
	}
	if _, err := time.Parse("2006-01-02", d); err != nil {
		return badField("date", "date는 YYYY-MM-DD")
	}
	if in.Odo != nil && *in.Odo < 0 {
		return badField("odo", "누적거리는 0 이상")
	}
	if in.Cost < 0 {
		return badField("cost", "비용은 0 이상")
	}
	next := ""
	if nonEmpty(in.NextDueAt) && in.Item != fleet.ItemInspection && in.Item != fleet.ItemInsurance {
		return badField("nextDueAt", "다음 만료일은 정기검사·보험 갱신에만 적습니다")
	}
	if nonEmpty(in.NextDueAt) {
		next = strings.TrimSpace(*in.NextDueAt)
		if len(next) > 10 {
			next = next[:10]
		}
		if _, err := time.Parse("2006-01-02", next); err != nil {
			return badField("nextDueAt", "다음 만료일은 YYYY-MM-DD")
		}
		if next <= d {
			return badField("nextDueAt", "다음 만료일은 검사일보다 뒤여야 합니다")
		}
	}
	var out domain.MaintenanceRecord
	err := s.st.Do(func(tx *store.Tx) error {
		v, err := tx.Vehicle(id)
		if err != nil {
			return err
		}
		if v == nil || v.DeletedAt != nil {
			return notFound("차량", id)
		}
		if fleet.IsEV(v.Model) && in.Item == fleet.ItemEngineOil {
			return badField("item", "전기차에는 엔진오일·필터 항목을 등록할 수 없습니다")
		}
		if next == "" {
			if day, err := time.ParseInLocation("2006-01-02", d, domain.KST); err == nil {
				if nd, ok := fleet.NextDue(*v, in.Item, day); ok {
					next = nd.Format("2006-01-02")
				}
			}
		}
		var by *string
		if nonEmpty(in.EmployeeID) {
			e := strings.TrimSpace(*in.EmployeeID)
			by = &e
		}
		mid, err := tx.NextID("maintenance", "M")
		if err != nil {
			return err
		}
		out = domain.MaintenanceRecord{ID: mid, VehicleID: id, Date: d, Odo: in.Odo, Item: in.Item, Cost: in.Cost,
			Vendor: strings.TrimSpace(in.Vendor), Memo: strings.TrimSpace(in.Memo), CreatedBy: by, CreatedAt: domain.FormatTime(now)}
		if f := dueField(v, in.Item); f != nil {
			out.NextDueAt, out.PrevDueAt = &next, *f
			nd := next
			*f = &nd
			if err := tx.PutVehicle(v); err != nil {
				return err
			}
		}
		return tx.PutMaintenance(&out)
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, out)
	return nil
}

// DELETE /api/maintenance/{id} → 204
func (s *Server) deleteMaintenance(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	err := s.st.Do(func(tx *store.Tx) error {
		m, err := tx.MaintenanceRecord(id)
		if err != nil {
			return err
		}
		if m == nil {
			return notFound("정비 기록", id)
		}
		// Put the vehicle's expiry back when this record set it and nobody
		// changed it since.
		if m.NextDueAt != nil {
			v, err := tx.Vehicle(m.VehicleID)
			if err != nil {
				return err
			}
			if v != nil {
				if f := dueField(v, m.Item); f != nil && *f != nil && **f == *m.NextDueAt {
					*f = m.PrevDueAt
					if err := tx.PutVehicle(v); err != nil {
						return err
					}
				}
			}
		}
		return tx.DeleteMaintenance(id)
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// GET /api/maintenance/alerts?vehicleId=
func (s *Server) maintenanceAlerts(w http.ResponseWriter, r *http.Request) error {
	only := strings.TrimSpace(r.URL.Query().Get("vehicleId"))
	now := s.now()
	out := []fleet.Alert{}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		all, err := tx.Maintenance()
		if err != nil {
			return err
		}
		ids := make([]string, 0, len(wd.vehicles))
		for id := range wd.vehicles {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		for _, id := range ids {
			if only != "" && id != only {
				continue
			}
			v := wd.vehicleView(wd.vehicles[id])
			recs := fillRecordOdo(recordsOf(all, id), wd.trips, v)
			alerts := fleet.Alerts(v, recs, now)
			if pace, ok := fleet.DailyKm(id, wd.trips, now); ok {
				fleet.EstimateDueDates(alerts, pace, now) // FR-174
			}
			out = append(out, alerts...)
		}
		return nil
	})
	if err != nil {
		return err
	}
	fleet.Sort(out)
	w.Header().Set("X-Legal-Alert-Count", itoa(fleet.BadgeCount(out)))
	writeJSON(w, http.StatusOK, out)
	return nil
}
