package excel

// One file per sheet: [내려받기] writes the sheet being previewed and
// [전체 받기(zip)] one file per sheet of the form. Each part's rows go to
// WriteLogbook / WritePersonal as they are, so a one-sheet file is written
// by the same code as the whole workbook.

// LogbookSheet is one vehicle sheet of 운행기록부.
type LogbookSheet struct {
	Name           string // the sheet name in the whole workbook (preview's sheet)
	VehicleID      string // "" for the blank sheet of an empty file
	PlateNo, Model string
	Trips          []LogbookTrip // WriteLogbook(Trips) writes this sheet alone
}

// LogbookSheets splits the rows per sheet, in the workbook's order and with
// its sheet names. A car without a row keeps its sheet (a SheetOnly row);
// no car at all → the one blank sheet "운행기록부" with no rows.
func LogbookSheets(trips []LogbookTrip) []LogbookSheet {
	groups, names := logbookGroups(trips)
	if len(groups) == 0 {
		return []LogbookSheet{{Name: names[0]}}
	}
	out := make([]LogbookSheet, len(groups))
	for i, g := range groups {
		rows := g.trips
		if len(rows) == 0 {
			rows = []LogbookTrip{{VehicleID: g.vehicleID, PlateNo: g.plate, Model: g.model, SheetOnly: true}}
		}
		out[i] = LogbookSheet{Name: names[i], VehicleID: g.vehicleID, PlateNo: g.plate, Model: g.model, Trips: rows}
	}
	return out
}

// PersonalSheet is one employee sheet of 개인차량 경비 정산서.
type PersonalSheet struct {
	Name         string // the sheet name in the whole workbook (preview's sheet)
	EmployeeName string // "" for the blank sheet of an empty file
	Department   string
	Trips        []PersonalTrip // WritePersonal(Trips) writes this sheet alone
}

// PersonalSheets splits the rows per employee sheet, in the workbook's
// order and with its sheet names; no trips → the one blank template sheet.
func PersonalSheets(trips []PersonalTrip) []PersonalSheet {
	groups, names := personalGroups(trips)
	if len(groups) == 0 {
		return []PersonalSheet{{Name: names[0]}}
	}
	out := make([]PersonalSheet, len(groups))
	for i, g := range groups {
		out[i] = PersonalSheet{Name: names[i], EmployeeName: g.name, Department: g.dept, Trips: g.trips}
	}
	return out
}
