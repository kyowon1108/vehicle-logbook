package api

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

func (s *Server) listVehicles(w http.ResponseWriter, r *http.Request) error {
	includeDeleted := r.URL.Query().Get("includeDeleted") == "true"
	// Cars ERP marks other than "운행 중" are hidden from the driver picker;
	// the admin screen (includeDeleted / includeInactive) still sees them.
	includeInactive := includeDeleted || r.URL.Query().Get("includeInactive") == "true"
	owner := strings.TrimSpace(r.URL.Query().Get("ownerEmployeeId"))
	kind := strings.TrimSpace(r.URL.Query().Get("kind"))
	out := []domain.Vehicle{}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		vs, err := tx.Vehicles()
		if err != nil {
			return err
		}
		for _, v := range vs {
			if v.DeletedAt != nil && !includeDeleted {
				continue
			}
			if !v.Selectable() && !includeInactive {
				continue
			}
			if owner != "" && (v.OwnerEmployeeID == nil || *v.OwnerEmployeeID != owner) {
				continue
			}
			if kind != "" && v.Kind != kind {
				continue
			}
			view := wd.vehicleView(v)
			out = append(out, view)
		}
		return nil
	})
	if err != nil {
		return err
	}
	setSource(w, s.src.get("vehicles"))
	writeJSON(w, http.StatusOK, out)
	return nil
}

func (s *Server) getVehicle(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var out domain.Vehicle
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		v, ok := wd.vehicles[id]
		if !ok {
			return notFound("차량", id)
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

type vehicleInput struct {
	PlateNo         *string `json:"plateNo"`
	Model           *string `json:"model"`
	Kind            *string `json:"kind"`
	Category        *string `json:"category"`
	LastOdo         *int    `json:"lastOdo"`
	Status          *string `json:"status"`
	OwnerEmployeeID *string `json:"ownerEmployeeId"`
	// MaintenanceUntil (YYYY-MM-DD) is kept only while status is maintenance.
	// Omitted (null) keeps the stored value; "" clears it.
	MaintenanceUntil *string `json:"maintenanceUntil"`
}

// normCategory accepts the ERP vehicle_type values the web sends (승용·SUV·
// 승합·화물), the older 경차, and English aliases. Empty → 승용.
func normCategory(c string) (string, bool) {
	switch strings.ToLower(strings.ReplaceAll(c, " ", "")) {
	case "", "승용", "sedan", "car", "passenger":
		return "승용", true
	case "suv":
		return "SUV", true
	case "승합", "van":
		return "승합", true
	case "화물", "truck", "cargo":
		return "화물", true
	case "경차", "compact", "light":
		return "경차", true
	}
	return "", false
}

func normPlate(p string) string { return strings.ReplaceAll(strings.TrimSpace(p), " ", "") }

// applyVehicleInput validates in and writes it onto v.
func applyVehicleInput(tx *store.Tx, v *domain.Vehicle, in vehicleInput) error {
	str := func(p *string) string {
		if p == nil {
			return ""
		}
		return strings.TrimSpace(*p)
	}
	plate := normPlate(str(in.PlateNo))
	if plate == "" {
		return errf(http.StatusBadRequest, "PLATE_INVALID", "차량번호가 필요합니다").withField("plateNo")
	}
	if !plateRe.MatchString(plate) {
		return errf(http.StatusBadRequest, "PLATE_INVALID", "차량번호 형식이 맞지 않습니다. 예: 12가3456, 123가4567").withField("plateNo")
	}
	model := str(in.Model)
	if model == "" {
		return badField("model", "차종이 필요합니다")
	}
	kind := str(in.Kind)
	if kind != "corporate" && kind != "personal" {
		return badField("kind", "kind는 corporate 또는 personal")
	}
	cat, ok := normCategory(str(in.Category))
	if !ok {
		return badField("category", "category는 승용·SUV·승합·화물·경차")
	}
	status := str(in.Status)
	if status == "" || status == "in_use" {
		status = "available"
	}
	if status != "available" && status != "maintenance" {
		return badField("status", "status는 available·maintenance·in_use 중 하나입니다")
	}
	if in.LastOdo != nil && *in.LastOdo < 0 {
		return badField("lastOdo", "누적거리는 0 이상")
	}
	until := v.MaintenanceUntil
	if in.MaintenanceUntil != nil {
		until = nil
		if d := strings.TrimSpace(*in.MaintenanceUntil); d != "" {
			if _, err := time.ParseInLocation("2006-01-02", d, domain.KST); err != nil {
				return badField("maintenanceUntil", "정비 끝 날짜는 YYYY-MM-DD 형식으로 입력해 주세요")
			}
			until = &d
		}
	}
	if status != "maintenance" {
		until = nil
	}
	var owner *string
	if o := str(in.OwnerEmployeeID); o != "" {
		e, err := tx.Employee(o)
		if err != nil {
			return err
		}
		if e == nil {
			return badField("ownerEmployeeId", "사원 %s 없음", o)
		}
		owner = &o
	}
	if kind == "corporate" {
		owner = nil
	}
	vs, err := tx.Vehicles()
	if err != nil {
		return err
	}
	for _, o := range vs {
		if o.ID != v.ID && o.DeletedAt == nil && normPlate(o.PlateNo) == plate {
			return errf(http.StatusConflict, "PLATE_EXISTS", "이미 등록된 차량번호(%s)입니다.", plate).withField("plateNo")
		}
	}
	v.PlateNo, v.Model, v.Kind, v.Category, v.Status, v.OwnerEmployeeID = plate, model, kind, cat, status, owner
	v.MaintenanceUntil = until
	// Cars ERP does not know keep the chosen type as vehicleType too (fleet
	// uses it for the 승합·화물 inspection cycle; ERP sync overwrites it).
	if v.ErpNo == nil {
		v.VehicleType = cat
	}
	if in.LastOdo != nil || v.LastOdo == nil {
		v.LastOdo = in.LastOdo
	}
	return nil
}

func (s *Server) createVehicle(w http.ResponseWriter, r *http.Request) error {
	var in vehicleInput
	if err := decode(r, &in); err != nil {
		return err
	}
	s.ensureEmployee(r.Context(), deref(in.OwnerEmployeeID))
	var out domain.Vehicle
	err := s.st.Do(func(tx *store.Tx) error {
		id, err := tx.NextID("vehicles", "V")
		if err != nil {
			return err
		}
		v := domain.Vehicle{ID: id}
		if err := applyVehicleInput(tx, &v, in); err != nil {
			return err
		}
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
	writeJSON(w, http.StatusCreated, out)
	return nil
}

func (s *Server) updateVehicle(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	var in vehicleInput
	if err := decode(r, &in); err != nil {
		return err
	}
	s.ensureEmployee(r.Context(), deref(in.OwnerEmployeeID))
	var out domain.Vehicle
	err := s.st.Do(func(tx *store.Tx) error {
		v, err := tx.Vehicle(id)
		if err != nil {
			return err
		}
		if v == nil || v.DeletedAt != nil {
			return notFound("차량", id)
		}
		if err := applyVehicleInput(tx, v, in); err != nil {
			return err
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

func (s *Server) deleteVehicle(w http.ResponseWriter, r *http.Request) error {
	id := r.PathValue("id")
	now := s.now()
	err := s.st.Do(func(tx *store.Tx) error {
		v, err := tx.Vehicle(id)
		if err != nil {
			return err
		}
		if v == nil || v.DeletedAt != nil {
			return notFound("차량", id)
		}
		trips, err := tx.Trips()
		if err != nil {
			return err
		}
		for _, tr := range trips {
			if tr.VehicleID == id && !tr.Cancelled() && tr.Open() {
				return errf(http.StatusConflict, "VEHICLE_IN_USE", "운행 중인 차량은 삭제할 수 없습니다")
			}
		}
		rs, err := tx.Reservations()
		if err != nil {
			return err
		}
		n := 0
		for _, res := range rs {
			if res.VehicleID == id && res.Blocking() && domain.MustTime(res.EndAt).After(now) {
				n++
			}
		}
		if n > 0 {
			e := errf(http.StatusConflict, "VEHICLE_HAS_RESERVATIONS", "앞으로 예약 %d건", n)
			e.Count = &n
			return e
		}
		ts := domain.FormatTime(now)
		v.DeletedAt = &ts
		return tx.PutVehicle(v)
	})
	if err != nil {
		return err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// settingsView is AdminSettings plus the read-only ERP state line.
type settingsView struct {
	domain.AdminSettings
	ERP erpStatus `json:"erp"`
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) error {
	var out domain.AdminSettings
	err := s.st.Do(func(tx *store.Tx) error {
		var err error
		out, err = tx.Settings()
		return err
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, settingsView{out, s.erpStatus()})
	return nil
}

// settingRange is FR-114's range for a number setting; the message is V2-52.
func settingRange(field, label string, v, lo, hi int) error {
	if v < lo || v > hi {
		return badField(field, "%s은(는) %s~%s 사이로 입력해 주세요.", label, commaInt(lo), commaInt(hi))
	}
	return nil
}

func commaInt(n int) string {
	s := strconv.Itoa(n)
	for i := len(s) - 3; i > 0; i -= 3 {
		s = s[:i] + "," + s[i:]
	}
	return s
}

// PUT /api/admin/settings — only the fields sent change. A new start photo
// policy applies to trips started after it (POL-208).
func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		FuelRatePerKm    *int    `json:"fuelRatePerKm"`
		LongTripKm       *int    `json:"longTripKm"`
		LongTripDailyKm  *int    `json:"longTripDailyKm"`
		StartPhotoPolicy *string `json:"startPhotoPolicy"`
		ConditionalHours *int    `json:"conditionalHours"`
		OrganizeDays     *int    `json:"organizeDays"`
	}
	if err := decode(r, &in); err != nil {
		return err
	}
	var out domain.AdminSettings
	err := s.st.Do(func(tx *store.Tx) error {
		cur, err := tx.Settings()
		if err != nil {
			return err
		}
		if in.FuelRatePerKm != nil {
			if err := settingRange("fuelRatePerKm", "km당 유류비 단가", *in.FuelRatePerKm, 1, 10000); err != nil {
				return err
			}
			cur.FuelRatePerKm = *in.FuelRatePerKm
		}
		// longTripKm is the older name of the daily distance; either sets both.
		for _, f := range []struct {
			name string
			v    *int
		}{{"longTripKm", in.LongTripKm}, {"longTripDailyKm", in.LongTripDailyKm}} {
			if f.v == nil {
				continue
			}
			if err := settingRange(f.name, "장거리 하루 기준", *f.v, 100, 2000); err != nil {
				return err
			}
			cur.LongTripDailyKm, cur.LongTripKm = *f.v, *f.v
		}
		if in.StartPhotoPolicy != nil {
			switch p := strings.TrimSpace(*in.StartPhotoPolicy); p {
			case domain.PolicyAlways, domain.PolicyConditional, domain.PolicyMinimal:
				cur.StartPhotoPolicy = p
			default:
				return badField("startPhotoPolicy", "출발 사진 정책은 always, conditional, minimal 중 하나")
			}
		}
		if in.ConditionalHours != nil {
			if err := settingRange("conditionalHours", "출발 사진 조건 시간", *in.ConditionalHours, 1, 72); err != nil {
				return err
			}
			cur.ConditionalHours = *in.ConditionalHours
		}
		if in.OrganizeDays != nil {
			if err := settingRange("organizeDays", "정리 기한", *in.OrganizeDays, 1, 30); err != nil {
				return err
			}
			cur.OrganizeDays = *in.OrganizeDays
		}
		out = cur.WithDefaults()
		return tx.PutSettings(out)
	})
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, settingsView{out, s.erpStatus()})
	return nil
}
