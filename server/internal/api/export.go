package api

// Excel export (FR-151~155, POL-207, POL-213; docs/plan/09-api.md §14).
//
//	GET /api/trips/export          → the file
//	GET /api/trips/export/preview  → what the file will hold (JSON)
//
// Both take the same query and go through buildExport, so the preview's
// numbers are counted from the very rows the file is written from.

import (
	"bytes"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
	"github.com/kyowon1108/breakhackathon/server/internal/excel"
	"github.com/kyowon1108/breakhackathon/server/internal/rules"
	"github.com/kyowon1108/breakhackathon/server/internal/store"
)

const (
	formLogbook  = "logbook"
	formPersonal = "personal"
	formReview   = "review"
	// previewHeadRows: rows of the first sheet the preview shows.
	previewHeadRows = 5
	// maxFileNameRunes (POL-213): longer names shorten the scope part.
	maxFileNameRunes = 80
)

// exportQuery is the parsed query of both export endpoints.
type exportQuery struct {
	Form          string
	Kind          string // corporate | personal | "" (review: both)
	Sheet         string
	From, To      time.Time
	VehicleIDs    []string
	EmployeeIDs   []string
	Departments   []string
	ConfirmedOnly bool
	// Self: only the singular employeeId was given (FR-154, the driver's own
	// file from 내 기록); the file name is {양식}_{이름}_{시작일}_{끝일}.xlsx.
	Self bool
}

// parseExportQuery reads
// form, kind, from, to, vehicleIds, employeeIds, departments, confirmedOnly
// and the older singular vehicleId, employeeId.
func parseExportQuery(q url.Values, now time.Time) (exportQuery, error) {
	var eq exportQuery
	kind := strings.TrimSpace(q.Get("kind"))
	if kind != "" && kind != "corporate" && kind != "personal" {
		return eq, badField("kind", "kind는 corporate 또는 personal")
	}
	form := strings.TrimSpace(q.Get("form"))
	if form == "" {
		form = formLogbook
		if kind == "personal" {
			form = formPersonal
		}
	}
	switch form {
	case formLogbook, formPersonal, formReview:
	default:
		return eq, badField("form", "form은 logbook, personal, review 중 하나")
	}
	eq.Form, eq.Kind = form, kind
	if kind == "" {
		switch form {
		case formLogbook:
			eq.Kind = "corporate"
		case formPersonal:
			eq.Kind = "personal"
		}
	}

	now = now.In(domain.KST)
	eq.From = time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, domain.KST)
	eq.To = time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, domain.KST).Add(-time.Nanosecond)
	if mRaw := strings.TrimSpace(q.Get("month")); mRaw != "" {
		_, mStart, mEnd, perr := parseMonthParam(mRaw, now)
		if perr != nil {
			return eq, perr
		}
		eq.From, eq.To = mStart, mEnd
	}
	f, t, hasFrom, hasTo, perr := parseDayRange(q.Get("from"), q.Get("to"))
	if perr != nil {
		return eq, perr
	}
	if hasFrom {
		eq.From = f
	}
	if hasTo {
		eq.To = t
	}
	if eq.To.Before(eq.From) {
		return eq, badField("to", "to가 from보다 빠릅니다")
	}
	if err := checkDateSpan(eq.From, eq.To); err != nil {
		return eq, err
	}

	eq.Sheet = strings.TrimSpace(q.Get("sheet"))

	eq.VehicleIDs = idList(q.Get("vehicleIds"), q.Get("vehicleId"))
	eq.EmployeeIDs = idList(q.Get("employeeIds"), q.Get("employeeId"))
	eq.Departments = idList(q.Get("departments"), "")
	switch c := strings.TrimSpace(q.Get("confirmedOnly")); c {
	case "", "false", "0":
	case "true", "1":
		eq.ConfirmedOnly = true
	default:
		return eq, badField("confirmedOnly", "confirmedOnly는 true 또는 false")
	}
	eq.Self = strings.TrimSpace(q.Get("employeeId")) != "" && len(idList(q.Get("employeeIds"), "")) == 0 &&
		len(eq.VehicleIDs) == 0 && len(eq.Departments) == 0 && !eq.ConfirmedOnly
	return eq, nil
}

// idList splits a comma-separated list, adds the singular value, trims,
// drops empties and repeats, and keeps the order.
func idList(list, single string) []string {
	var out []string
	seen := map[string]bool{}
	for _, p := range append(strings.Split(list, ","), single) {
		if p = strings.TrimSpace(p); p != "" && !seen[p] {
			seen[p] = true
			out = append(out, p)
		}
	}
	return out
}

func toSet(xs []string) map[string]bool {
	if len(xs) == 0 {
		return nil
	}
	m := map[string]bool{}
	for _, x := range xs {
		m[x] = true
	}
	return m
}

// exportBuild is one export: the trips that go into the file (file order)
// and everything the file and the preview need.
type exportBuild struct {
	q                 exportQuery
	trips             []domain.Trip
	scopeTrips        []domain.Trip
	allViewed         []domain.Trip
	corporateVehicles []domain.Vehicle
	reservations      []domain.Reservation
	now               time.Time
	gapAcks           map[string]domain.GapAck
	excluded          int // in the range but not in this file (company forms: unfinished or without values)
	logbook           []excel.LogbookTrip
	personal          []excel.PersonalTrip
	review            excel.Review
	rate              int
	fileName          string
	asciiName         string
}

// buildExport selects the trips (POL-207) and converts them for the form.
// Selection: start time in [from, to] (a trip of several days belongs to
// the day it started), not cancelled, kind, vehicles, people, departments
// (a trip's own department), confirmed only when asked. Company forms then
// leave out trips that have not arrived or lack the start or end value;
// the review file keeps them.
func (s *Server) buildExport(q exportQuery) (*exportBuild, error) {
	b := &exportBuild{q: q}
	now := s.now()
	vehicles, employees, departments := toSet(q.VehicleIDs), toSet(q.EmployeeIDs), toSet(q.Departments)
	cancelled := 0
	var labels scopeLabels
	projects := map[string]string{}
	err := s.st.Do(func(tx *store.Tx) error {
		wd, err := s.loadWorld(tx)
		if err != nil {
			return err
		}
		b.rate = wd.settings.WithDefaults().FuelRatePerKm
		b.gapAcks = wd.gapAcks
		b.corporateVehicles = wd.corporateVehiclesSorted()
		b.reservations = wd.reservations
		b.now = now
		ps, err := tx.Projects()
		if err != nil {
			return err
		}
		for _, p := range ps {
			projects[p.Code] = p.Name
		}
		labels = scopeLabelsOf(q, wd)
		b.allViewed = make([]domain.Trip, len(wd.trips))
		for i, raw := range wd.trips {
			tr := wd.tripView(raw, now)
			if tr.Department == "" {
				if e, ok := wd.employees[tr.EmployeeID]; ok {
					tr.Department = e.Department
				}
			}
			if tr.EmployeeName == "" {
				if e, ok := wd.employees[tr.EmployeeID]; ok {
					tr.EmployeeName = e.Name
				}
			}
			b.allViewed[i] = tr
		}
		for _, tr := range b.allViewed {
			at := domain.MustTime(tr.StartedAt)
			if at.Before(q.From) || at.After(q.To) {
				continue
			}
			if vehicles != nil && !vehicles[tr.VehicleID] {
				continue
			}
			if employees != nil && !employees[tr.EmployeeID] {
				continue
			}
			if departments != nil && !departments[tr.Department] {
				continue
			}
			if q.Kind != "" && tr.Kind != q.Kind {
				continue
			}
			if tr.Cancelled() {
				b.scopeTrips = append(b.scopeTrips, tr)
				cancelled++
				continue
			}
			if q.ConfirmedOnly && tr.ReviewStatus != "confirmed" {
				continue
			}
			b.scopeTrips = append(b.scopeTrips, tr)
			if q.Form != formReview && !companyReady(q.Form, tr) {
				b.excluded++
				continue
			}
			b.trips = append(b.trips, tr)
			if q.Form == formReview {
				b.review.Trips = append(b.review.Trips, reviewTrip(tr, wd, projects))
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	sort.SliceStable(b.trips, func(i, j int) bool {
		return domain.MustTime(b.trips[i].StartedAt).Before(domain.MustTime(b.trips[j].StartedAt))
	})
	switch q.Form {
	case formLogbook:
		b.logbook = append(logbookRows(b.trips), logbookSheetOnly(q, b.corporateVehicles, b.scopeTrips, b.trips)...)
	case formPersonal:
		b.personal = personalRows(b.trips, projects)
	case formReview:
		b.review.Scope = excel.ReviewScope{From: q.From, To: q.To, Kind: q.Kind, Vehicles: labels.vehicles,
			People: labels.people, Departments: labels.departments, ConfirmedOnly: q.ConfirmedOnly,
			CreatedAt: now, RatePerKm: b.rate, Cancelled: cancelled}
	}
	b.fileName, b.asciiName = exportFileName(q, labels)
	return b, nil
}

// companyReady: a company form takes a trip only when it has arrived and
// has both odometer values (POL-207). On the personal form a trip entered
// as a route distance (POL-206) has no odometer and needs only the distance.
func companyReady(form string, t domain.Trip) bool {
	if t.EndedAt == nil {
		return false
	}
	if form == formPersonal && t.IsRoute() {
		return t.DistanceKm != nil
	}
	return t.StartOdo != nil && t.EndOdo != nil
}

func nonNegDistPtr(t domain.Trip) *int {
	if t.Cancelled() || t.Open() {
		return nil
	}
	if t.DistanceKm != nil {
		d := *t.DistanceKm
		if d < 0 {
			d = 0
		}
		return &d
	}
	if !t.IsRoute() && t.StartOdo != nil && t.EndOdo != nil {
		d := *t.EndOdo - *t.StartOdo
		if d < 0 {
			d = 0
		}
		return &d
	}
	return nil
}

func logbookRows(trips []domain.Trip) []excel.LogbookTrip {
	rows := make([]excel.LogbookTrip, 0, len(trips))
	for _, tr := range trips {
		row := excel.LogbookTrip{
			VehicleID: tr.VehicleID, PlateNo: tr.PlateNo, Model: tr.Model,
			Department: tr.Department, EmployeeName: tr.EmployeeName,
			StartedAt: domain.MustTime(tr.StartedAt), StartOdo: *tr.StartOdo, EndOdo: tr.EndOdo,
			DistanceKm: nonNegDistPtr(tr), Origin: tr.Origin, Destination: logbookDestination(tr),
		}
		if tr.EndedAt != nil {
			e := domain.MustTime(*tr.EndedAt)
			row.EndedAt = &e
		}
		// One row per trip (FR-124): every fuel entry, one per line.
		fuels := tr.FuelList()
		if len(fuels) == 1 {
			row.FuelLiters, row.FuelAmount, row.FuelCard = fuels[0].Liters, fuels[0].Amount, fuels[0].Card
		} else {
			for _, f := range fuels {
				row.Fuels = append(row.Fuels, excel.LogbookFuel{Liters: f.Liters, Amount: f.Amount, Card: f.Card})
			}
		}
		rows = append(rows, row)
	}
	return rows
}

// logbookSheetOnly gives a sheet without rows to every corporate car that
// has no row on the form, so the file, the zip and the preview list the
// same cars: a car driven in the period whose trips all stay off the form
// (running, values missing), and a car not driven at all (서비스 주인 결정:
// 운행 없는 차도 제목·양식만 있는 빈 시트). Cars not driven are every
// corporate car not deleted (vehicle filter kept); a person or department
// filter, or the personal kind, leaves them out — the file is then about
// those people's trips.
func logbookSheetOnly(q exportQuery, corporate []domain.Vehicle, scope, ready []domain.Trip) []excel.LogbookTrip {
	has := map[string]bool{}
	for _, t := range ready {
		has[t.VehicleID] = true
	}
	var out []excel.LogbookTrip
	for _, t := range scope {
		if t.Cancelled() || has[t.VehicleID] || (t.Kind != "" && t.Kind != "corporate") {
			continue
		}
		has[t.VehicleID] = true
		out = append(out, excel.LogbookTrip{VehicleID: t.VehicleID, PlateNo: t.PlateNo, Model: t.Model, SheetOnly: true})
	}
	if len(q.EmployeeIDs) > 0 || len(q.Departments) > 0 || (q.Kind != "" && q.Kind != "corporate") {
		return out
	}
	vehicles := toSet(q.VehicleIDs)
	for _, v := range corporate {
		if has[v.ID] || (vehicles != nil && !vehicles[v.ID]) {
			continue
		}
		has[v.ID] = true
		out = append(out, excel.LogbookTrip{VehicleID: v.ID, PlateNo: v.PlateNo, Model: v.Model, SheetOnly: true})
	}
	return out
}

func personalRows(trips []domain.Trip, projects map[string]string) []excel.PersonalTrip {
	rows := make([]excel.PersonalTrip, 0, len(trips))
	for _, tr := range trips {
		rows = append(rows, excel.PersonalTrip{
			EmployeeID: tr.EmployeeID, EmployeeName: tr.EmployeeName, Department: tr.Department,
			StartedAt: domain.MustTime(tr.StartedAt), AccountTitle: templateAccount(firstNonEmpty(tr.ExpenseAccount, tr.AccountTitle)), TripType: tr.TripType,
			ClientName: tr.ClientName, Origin: tr.Origin, Waypoint: tr.Waypoint, Destination: tr.Destination,
			DistanceKm: nonNegDistPtr(tr), TollCost: tr.TollCost, ParkingCost: tr.ParkingCost,
			DailyAllowance: tr.DailyAllowance, HolidayPay: tr.HolidayPay, EtcCost: tr.EtcCost,
			ProjectName: firstNonEmpty(tr.ProjectName, projects[tr.ProjectCode]), Memo: firstNonEmpty(firstNonEmpty(tr.Memo, tr.Purpose), tr.DocNo),
		})
	}
	return rows
}

// reviewTrip turns a trip view into one 목록 row of the review file.
func reviewTrip(t domain.Trip, wd *world, projects map[string]string) excel.ReviewTrip {
	var routeKm *float64
	if t.IsRoute() {
		routeKm = t.RouteKm
	}
	r := excel.ReviewTrip{
		ID: t.ID, Kind: t.Kind, VehicleID: t.VehicleID, PlateNo: t.PlateNo, Model: t.Model,
		EmployeeID: t.EmployeeID, EmployeeName: t.EmployeeName, Department: t.Department,
		ProjectName: firstNonEmpty(t.ProjectName, projects[t.ProjectCode]),
		StartedAt:   domain.MustTime(t.StartedAt),
		DistanceKm:  nonNegDistPtr(t), Level: t.Level, Confirmed: t.ReviewStatus == "confirmed",
		StartOdo: t.StartOdo, StartSource: t.StartSource(), StartOdoCarried: t.StartOdoCarried,
		EndOdo: t.EndOdo, EndSource: t.EndSource(),
		Origin: t.Origin, Stops: t.StopList(), Destination: t.Destination, Commute: t.Usage == "commute",
		Purpose: firstNonEmpty(t.Purpose, t.Memo),
		RouteKm: routeKm, StartPhoto: hasPhoto(t.StartPhotoHash, t.StartPhotoURL),
		OrganizeStatus: t.OrganizeStatus,
		TollCost:       t.TollCost, ParkingCost: t.ParkingCost, DailyAllowance: t.DailyAllowance,
		HolidayPay: t.HolidayPay, EtcCost: t.EtcCost,
	}
	if r.Level == "" {
		r.Level = rules.LevelOf(t.Checks)
	}
	if t.Route != nil {
		r.RoundTrip = domain.Ptr(t.Route.RoundTrip) // AO 편도·왕복 (POL-206)
	}
	if t.EndedAt != nil {
		e := domain.MustTime(*t.EndedAt)
		r.EndedAt = &e
		r.Days = domain.Ptr(rules.TripDays(t))
		r.EndPhoto = domain.Ptr(hasPhoto(t.EndPhotoHash, t.EndPhotoURL))
	}
	// 기록 없는 구간: 5km 초과 양수 구간만 집계(ODO_GAP 기준과 일치).
	if t.StartOdo != nil && t.StartSource() != domain.SourceRoute {
		if p := rules.PreviousTrip(t, wd.trips); p != nil && p.EndOdo != nil {
			if diff := *t.StartOdo - *p.EndOdo; diff > rules.GapMinKm {
				r.GapKm = domain.Ptr(diff)
			}
		}
	}
	for _, c := range t.Checks {
		if c.Level == rules.LevelInfo {
			continue
		}
		r.Reasons = append(r.Reasons, c.Reason)
	}
	for _, f := range t.FuelList() {
		r.Fuels = append(r.Fuels, excel.LogbookFuel{Liters: f.Liters, Amount: f.Amount, Card: f.Card})
	}
	if t.OdoAi.Start != nil {
		r.AiStart = t.OdoAi.Start.Value
	}
	if t.OdoAi.End != nil {
		r.AiEnd = t.OdoAi.End.Value
	}
	// 고쳤는지 needs a read value and the saved value beside it on the
	// same side; with nothing to compare the cell stays blank.
	if (r.AiStart != nil && t.StartOdo != nil) || (r.AiEnd != nil && t.EndOdo != nil) {
		r.Edited = domain.Ptr(t.UserEdited)
	}
	if t.ConfirmedBy != nil && *t.ConfirmedBy != "" {
		r.ConfirmedBy = *t.ConfirmedBy
		if e, ok := wd.employees[*t.ConfirmedBy]; ok {
			r.ConfirmedBy = e.Name
		}
	}
	if t.ConfirmedAt != nil {
		if at, ok := domain.ParseTime(*t.ConfirmedAt); ok {
			r.ConfirmedAt = &at
		}
	}
	if t.ClosedBy != nil {
		r.ClosedBySource = t.EndSource()
		r.ClosedByName = t.ClosedBy.EmployeeName
		if r.ClosedByName == "" {
			if e, ok := wd.employees[t.ClosedBy.EmployeeID]; ok {
				r.ClosedByName = e.Name
			}
		}
		r.ClosedReason = t.ClosedBy.Reason
		for _, c := range t.Checks {
			r.ClosingCancelled = r.ClosingCancelled || c.Code == "CLOSING_TRIP_CANCELLED"
		}
	}
	if t.Kind != "personal" {
		r.StartPolicy, r.ConditionalHours, r.StartPhotoReasons = t.Policy(), t.ConditionalHours, t.StartPhotoConditions
	}
	return r
}

func hasPhoto(hash, url *string) bool {
	return (hash != nil && *hash != "") || (url != nil && *url != "")
}

// ---------- file name (POL-213) ----------

// scopeLabels are the chosen vehicles, departments and people as people
// read them (plate number, department name, employee name).
type scopeLabels struct {
	vehicles, departments, people []string
	self                          string // the employee's name for the FR-154 file
}

func scopeLabelsOf(q exportQuery, wd *world) scopeLabels {
	var l scopeLabels
	for _, id := range q.VehicleIDs {
		name := id
		if v, ok := wd.vehicles[id]; ok && v.PlateNo != "" {
			name = v.PlateNo
		}
		l.vehicles = append(l.vehicles, name)
	}
	l.departments = append(l.departments, q.Departments...)
	for _, id := range q.EmployeeIDs {
		l.people = append(l.people, employeeName(id, wd))
	}
	if q.Self && len(q.EmployeeIDs) == 1 {
		l.self = employeeName(q.EmployeeIDs[0], wd)
	}
	return l
}

// employeeName: the master's name, else the name kept on a trip, else the id.
func employeeName(id string, wd *world) string {
	if e, ok := wd.employees[id]; ok && e.Name != "" {
		return e.Name
	}
	for _, t := range wd.trips {
		if t.EmployeeID == id && t.EmployeeName != "" {
			return t.EmployeeName
		}
	}
	return id
}

var formTitles = map[string]string{formLogbook: "운행기록부", formPersonal: "개인차량정산서", formReview: "검토목록"}

var badFileChars = strings.NewReplacer(`\`, "-", "/", "-", ":", "-", "*", "-", "?", "-", `"`, "-", "<", "-", ">", "-", "|", "-",
	"\n", " ", "\r", " ", "\t", " ")

// exportFileName returns the Korean file name of POL-213 and the ASCII
// fallback: {양식}_{시작일}_{끝일}[_{범위}][_확인완료만].xlsx, the scope being
// the chosen vehicles, departments, people in that order (one → its name,
// several → 차량{N}대 / 부서{N}곳 / {N}명); "범위지정" when the name would pass
// 80 characters. The driver's own file (FR-154): {양식}_{이름}_{시작일}_{끝일}.xlsx.
func exportFileName(q exportQuery, l scopeLabels) (string, string) {
	title := formTitles[q.Form]
	span := q.From.In(domain.KST).Format("20060102") + "_" + q.To.In(domain.KST).Format("20060102")
	ascii := q.Form + "_" + span
	if q.ConfirmedOnly {
		ascii += "_confirmed"
	}
	ascii += ".xlsx"
	if q.Self && l.self != "" {
		return badFileChars.Replace(title + "_" + l.self + "_" + span + ".xlsx"), ascii
	}
	var scope []string
	pick := func(names []string, many string) {
		switch len(names) {
		case 0:
		case 1:
			scope = append(scope, names[0])
		default:
			scope = append(scope, fmt.Sprintf(many, len(names)))
		}
	}
	pick(l.vehicles, "차량%d대")
	pick(l.departments, "부서%d곳")
	pick(l.people, "%d명")
	tail := ""
	if q.ConfirmedOnly {
		tail = "_확인완료만"
	}
	name := title + "_" + span
	if len(scope) > 0 {
		full := badFileChars.Replace(name + "_" + strings.Join(scope, "_") + tail + ".xlsx")
		if utf8.RuneCountInString(full) <= maxFileNameRunes {
			return full, ascii
		}
		return badFileChars.Replace(name + "_범위지정" + tail + ".xlsx"), ascii
	}
	return badFileChars.Replace(name + tail + ".xlsx"), ascii
}

// contentDisposition: attachment with the ASCII fallback and the UTF-8 name
// (RFC 6266 / RFC 5987: every byte outside attr-char is %-encoded).
func contentDisposition(korean, ascii string) string {
	var b strings.Builder
	for _, c := range []byte(korean) {
		if c < 0x80 && (c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || strings.IndexByte("!#$&+-.^_`|~", c) >= 0) {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, ascii, b.String())
}

// ---------- writing and previewing ----------

func (b *exportBuild) write(w io.Writer) error {
	switch b.q.Form {
	case formLogbook:
		return excel.WriteLogbook(w, b.logbook, b.q.From, b.q.To)
	case formPersonal:
		return excel.WritePersonal(w, b.personal, b.rate, b.q.From, b.q.To)
	}
	return excel.WriteReview(w, b.review)
}

// sheetFile is one sheet of a company form written as a file of its own:
// [내려받기] with a sheet and each file of [전체 받기(zip)].
type sheetFile struct {
	sheet     string // the sheet name in the whole workbook (preview's sheet)
	fileName  string // 운행기록부_{차종}_{차량번호}_{기간}.xlsx, 개인차량정산서_{이름}_{기간}.xlsx
	asciiName string
	write     func(io.Writer) error
}

// sheetFiles lists the form's sheets in workbook order, each written by
// WriteLogbook / WritePersonal from that sheet's rows only. The review
// list has no per-sheet files (nil).
func (b *exportBuild) sheetFiles() []sheetFile {
	span := b.q.From.In(domain.KST).Format("20060102") + "_" + b.q.To.In(domain.KST).Format("20060102")
	var out []sheetFile
	add := func(sheet string, label []string, write func(io.Writer) error) {
		parts := []string{formTitles[b.q.Form]}
		for _, l := range label {
			if l = strings.TrimSpace(l); l != "" {
				parts = append(parts, l)
			}
		}
		parts = append(parts, span)
		out = append(out, sheetFile{
			sheet:     sheet,
			fileName:  badFileChars.Replace(strings.Join(parts, "_") + ".xlsx"),
			asciiName: fmt.Sprintf("%s_%s_%d.xlsx", b.q.Form, span, len(out)+1),
			write:     write,
		})
	}
	switch b.q.Form {
	case formLogbook:
		for _, sh := range excel.LogbookSheets(b.logbook) {
			rows := sh.Trips
			add(sh.Name, []string{sh.Model, sh.PlateNo}, func(w io.Writer) error {
				return excel.WriteLogbook(w, rows, b.q.From, b.q.To)
			})
		}
	case formPersonal:
		for _, sh := range excel.PersonalSheets(b.personal) {
			rows := sh.Trips
			add(sh.Name, []string{sh.EmployeeName}, func(w io.Writer) error {
				return excel.WritePersonal(w, rows, b.rate, b.q.From, b.q.To)
			})
		}
	}
	// Two sheets can give the same file name (two cars of one plate): number them.
	seen := map[string]int{}
	for i := range out {
		n := out[i].fileName
		seen[n]++
		if k := seen[n]; k > 1 {
			out[i].fileName = strings.TrimSuffix(n, ".xlsx") + fmt.Sprintf("(%d).xlsx", k)
		}
	}
	return out
}

// sheetFile returns the file of the named sheet (nil when the form has no
// such sheet).
func (b *exportBuild) sheetFile(name string) *sheetFile {
	for _, f := range b.sheetFiles() {
		if f.sheet == name {
			return &f
		}
	}
	return nil
}

type exportWarning struct {
	Code  string `json:"code"` // waiting | no_destination | gap
	Count int    `json:"count"`
	Kind  string `json:"kind"` // corporate | personal
}

// exportPreview is the body of GET /api/trips/export/preview and
// GET /api/admin/export/preview (§14.3, 17-final-scope.md §2.4).
type exportPreview struct {
	Basis            string               `json:"basis"`
	Form             string               `json:"form"`
	From             string               `json:"from"`
	To               string               `json:"to"`
	Count            int                  `json:"count"`
	TotalKm          int                  `json:"totalKm"`
	Unconfirmed      int                  `json:"unconfirmed"`
	EmptyDestination int                  `json:"emptyDestination"`
	MultiDay         int                  `json:"multiDay"`
	Excluded         int                  `json:"excluded"`
	Trips            overviewTrips        `json:"trips"`
	Review           overviewReview       `json:"review"`
	Gaps             overviewGaps         `json:"gaps"`
	FileName         string               `json:"fileName"`
	Sheets           []excel.SheetSummary `json:"sheets"`
	Head             excel.Head           `json:"head"`
	Table            excel.PreviewTable   `json:"table"`
	// Grid is the selected sheet read back from the written file, with its
	// formatting, for the on-screen sheet.
	Grid     *excel.Grid     `json:"grid,omitempty"`
	Warnings []exportWarning `json:"warnings"`
}

func (b *exportBuild) preview() exportPreview {
	fromStr := b.q.From.In(domain.KST).Format("2006-01-02")
	toStr := b.q.To.In(domain.KST).Format("2006-01-02")
	sum := summarizePeriodTrips(b.scopeTrips, b.allViewed, b.reservations, b.now)
	p := exportPreview{
		Basis:       countingBasis,
		Form:        b.q.Form,
		From:        fromStr,
		To:          toStr,
		Count:       len(b.trips),
		Unconfirmed: sum.Review.Waiting,
		Excluded:    b.excluded,
		Trips:       sum.Trips,
		Review:      sum.Review,
		Gaps:        sum.Gaps,
		FileName:    b.fileName,
		Warnings:    []exportWarning{},
	}
	for _, t := range b.trips {
		p.TotalKm += tripDistanceKm(t)
		if t.EndedAt == nil {
			continue
		}
		if strings.TrimSpace(t.Destination) == "" {
			p.EmptyDestination++
		}
		if domain.MustTime(t.StartedAt).In(domain.KST).Format("2006-01-02") != domain.MustTime(*t.EndedAt).In(domain.KST).Format("2006-01-02") {
			p.MultiDay++
		}
	}
	allGaps := gapKms(b.allViewed)
	kinds := []string{b.q.Kind}
	if b.q.Kind == "" {
		kinds = []string{"corporate", "personal"}
	}
	for _, k := range kinds {
		var sub []domain.Trip
		emptyDest := 0
		unackedGaps := 0
		for _, t := range b.scopeTrips {
			tk := t.Kind
			if tk == "" {
				tk = "corporate"
			}
			if tk != k {
				continue
			}
			sub = append(sub, t)
			if t.Cancelled() {
				continue
			}
			if !t.Open() && strings.TrimSpace(t.Destination) == "" {
				emptyDest++
			}
			if _, ok := allGaps[t.ID]; ok {
				acked := false
				if prev := rules.PreviousTrip(t, b.allViewed); prev != nil {
					_, acked = b.gapAcks[gapAckKey(t.VehicleID, prev.ID, t.ID)]
				}
				if !acked {
					unackedGaps++
				}
			}
		}
		subSum := summarizePeriodTrips(sub, b.allViewed, b.reservations, b.now)
		if subSum.Review.Waiting > 0 {
			p.Warnings = append(p.Warnings, exportWarning{
				Code:  "waiting",
				Count: subSum.Review.Waiting,
				Kind:  k,
			})
		}
		if emptyDest > 0 {
			p.Warnings = append(p.Warnings, exportWarning{
				Code:  "no_destination",
				Count: emptyDest,
				Kind:  k,
			})
		}
		if unackedGaps > 0 {
			p.Warnings = append(p.Warnings, exportWarning{
				Code:  "gap",
				Count: unackedGaps,
				Kind:  k,
			})
		}
	}

	var pv excel.Preview
	var tb excel.PreviewTable
	switch b.q.Form {
	case formLogbook:
		type vehSheetStat struct {
			plate, model string
			total        int
			waiting      int
			inUse        int
			late         int
			gaps         int
			missing      int
		}
		statByVeh := map[string]*vehSheetStat{}
		getStat := func(vid, plate, model string) *vehSheetStat {
			st, ok := statByVeh[vid]
			if !ok {
				st = &vehSheetStat{plate: plate, model: model}
				statByVeh[vid] = st
			}
			if st.plate == "" && plate != "" {
				st.plate = plate
			}
			if st.model == "" && model != "" {
				st.model = model
			}
			return st
		}
		for _, cv := range b.corporateVehicles {
			getStat(cv.ID, cv.PlateNo, cv.Model)
		}
		for _, t := range b.scopeTrips {
			if t.Cancelled() {
				continue
			}
			tk := t.Kind
			if tk == "" {
				tk = "corporate"
			}
			if tk != "corporate" {
				continue
			}
			st := getStat(t.VehicleID, t.PlateNo, t.Model)
			st.total++
			if isWaitingTrip(t) {
				st.waiting++
			}
			if iu, lt := classifyOpenTrip(t, b.reservations, b.now); iu || lt {
				if lt {
					st.late++
				} else {
					st.inUse++
				}
			} else if strings.TrimSpace(t.Destination) == "" || (!t.IsRoute() && (t.StartOdo == nil || t.EndOdo == nil)) {
				st.missing++
			}
			if _, ok := allGaps[t.ID]; ok {
				acked := false
				if prev := rules.PreviousTrip(t, b.allViewed); prev != nil {
					_, acked = b.gapAcks[gapAckKey(t.VehicleID, prev.ID, t.ID)]
				}
				if !acked {
					st.gaps++
				}
			}
		}
		fillSheetStat := func(sh *excel.SheetSummary, vid string) {
			st := getStat(vid, "", "")
			var state string
			switch {
			case st.late > 0:
				state = "late"
			case st.inUse > 0:
				state = "in_use"
			case st.waiting > 0 || st.gaps > 0 || st.missing > 0:
				state = "todo"
			case st.total == 0 && sh.Rows == 0:
				state = "empty"
			default:
				state = "done"
			}
			w, iu, lt, gp, ms := st.waiting, st.inUse, st.late, st.gaps, st.missing
			sh.VehicleID = &vid
			sh.Waiting = &w
			sh.State = &state
			sh.InUse = &iu
			sh.Late = &lt
			sh.Gaps = &gp
			sh.Missing = &ms
		}

		// The sheet list is the file's (excel.PreviewLogbook and WriteLogbook
		// share logbookGroups): one sheet per corporate car not deleted, driven
		// or not (rows = its trips that go on the form, maybe 0; see
		// logbookSheetOnly), and the single blank sheet when there is none.
		pv = excel.PreviewLogbook(b.logbook, previewHeadRows)
		for i := range pv.Sheets {
			sh := &pv.Sheets[i]
			if sh.VehicleID != nil && *sh.VehicleID != "" {
				fillSheetStat(sh, *sh.VehicleID)
				continue
			}
			vid, w, iu, lt, gp, ms := "", 0, 0, 0, 0, 0
			state := "empty"
			sh.VehicleID = &vid
			sh.Waiting = &w
			sh.State = &state
			sh.InUse = &iu
			sh.Late = &lt
			sh.Gaps = &gp
			sh.Missing = &ms
		}
		tb = excel.TableLogbook(b.logbook, b.q.Sheet, excel.PreviewTableMaxRows)
		targetSheet := b.q.Sheet
		if targetSheet == "" && len(b.logbook) == 0 && len(pv.Sheets) > 0 {
			targetSheet = pv.Sheets[0].Name
		}
		if targetSheet != "" && tb.Sheet != targetSheet {
			for _, sh := range pv.Sheets {
				if sh.Name == targetSheet && sh.Rows == 0 {
					totals := make([]string, len(tb.Columns))
					if len(totals) > 0 {
						totals[0] = "합계"
					}
					if len(totals) > 8 {
						totals[8] = "0"
					}
					tb = excel.PreviewTable{
						Sheet:     sh.Name,
						TotalRows: 0,
						Truncated: false,
						Columns:   tb.Columns,
						Rows:      [][]string{},
						Totals:    totals,
					}
					break
				}
			}
		}
	case formPersonal:
		pv = excel.PreviewPersonal(b.personal, b.rate, previewHeadRows)
		tb = excel.TablePersonal(b.personal, b.rate, b.q.Sheet, excel.PreviewTableMaxRows)
	default:
		pv = excel.PreviewReview(b.review, previewHeadRows)
		tb = excel.TableReview(b.review, b.q.Sheet, excel.PreviewTableMaxRows)
	}
	p.Sheets, p.Head, p.Table = pv.Sheets, pv.Head, tb
	var grid excel.Grid
	var gerr error
	switch b.q.Form {
	case formLogbook:
		plate, model := tb.Sheet, ""
		for _, sh := range pv.Sheets {
			if sh.Name == tb.Sheet {
				plate, model = strings.TrimSpace(strings.SplitN(sh.Name, " (", 2)[0]), sh.Note
			}
		}
		grid, gerr = excel.GridLogbook(b.logbook, tb.Sheet, plate, model, logbookGridRows)
		p.Grid = &grid
	case formPersonal:
		grid, gerr = excel.GridPersonal(b.personal, b.rate, tb.Sheet, 0)
		p.Grid = &grid
	default:
		grid, gerr = excel.GridReview(b.review, tb.Sheet)
		p.Grid = &grid
	}
	if gerr != nil {
		log.Printf("ERROR export grid: %v", gerr)
		p.Grid = nil
	}
	return p
}

// logbookGridRows: the 운행기록부 form has 27 ruled data rows (5–31).
const logbookGridRows = 27

// exportTrips: GET /api/trips/export (§14.2).
func (s *Server) exportTrips(w http.ResponseWriter, r *http.Request) error {
	q, err := parseExportQuery(r.URL.Query(), s.now())
	if err != nil {
		return err
	}
	b, err := s.buildExport(q)
	if err != nil {
		return err
	}
	// With a sheet, a company form's file holds that sheet alone (the one
	// being previewed); without, the whole workbook.
	write, name, ascii := b.write, b.fileName, b.asciiName
	if q.Sheet != "" && q.Form != formReview {
		f := b.sheetFile(q.Sheet)
		if f == nil {
			return badField("sheet", "그 기간에 없는 시트입니다")
		}
		write, name, ascii = f.write, f.fileName, f.asciiName
	}
	var buf bytes.Buffer
	if err := write(&buf); err != nil {
		log.Printf("ERROR export write: %v", err)
		return errf(http.StatusInternalServerError, "INTERNAL", "엑셀 파일을 만들지 못했습니다")
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", contentDisposition(name, ascii))
	w.Header().Set("Content-Length", fmt.Sprint(buf.Len()))
	w.WriteHeader(http.StatusOK)
	w.Write(buf.Bytes()) // headers are sent; a write error can only be a gone client
	return nil
}

// exportPreviewHandler: GET /api/trips/export/preview (§14.3).
func (s *Server) exportPreviewHandler(w http.ResponseWriter, r *http.Request) error {
	q, err := parseExportQuery(r.URL.Query(), s.now())
	if err != nil {
		return err
	}
	b, err := s.buildExport(q)
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, b.preview())
	return nil
}

// accountPrefix: ERP accounts start with (제)/(판)/(경) (제조원가·판관비·
// 경상연구개발비); the personal form's dropdown has the bare name.
var accountPrefix = regexp.MustCompile(`^\s*[(（](제|판|경)[)）]\s*`)

func templateAccount(s string) string {
	return accountPrefix.ReplaceAllString(strings.TrimSpace(s), "")
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// logbookDestination is the 목적지 cell (FR-124): the places stopped at,
// then the destination, one per line; a commute is marked.
func logbookDestination(tr domain.Trip) string {
	places := append([]string{}, tr.StopList()...)
	if d := strings.TrimSpace(tr.Destination); d != "" {
		places = append(places, d)
	}
	dest := strings.Join(places, "\n")
	if tr.Usage == "commute" {
		if dest == "" {
			return "출퇴근"
		}
		return dest + " (출퇴근)"
	}
	return dest
}
