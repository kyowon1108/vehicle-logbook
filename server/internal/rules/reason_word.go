package rules

import (
	"fmt"
	"time"

	"github.com/kyowon1108/breakhackathon/server/internal/domain"
)

// ReasonSummary returns the display word for the heaviest non-info judgement
// check on t and the count of remaining non-info checks (0 or more). When t is
// cancelled or only has info/no checks, it returns "", 0.
func ReasonSummary(t domain.Trip, others []domain.Trip, now time.Time) (string, int) {
	if t.Cancelled() || len(t.Checks) == 0 {
		return "", 0
	}
	var flagged []domain.TripCheck
	for _, c := range t.Checks {
		if c.Level == LevelMismatch || c.Level == LevelCheck {
			flagged = append(flagged, c)
		}
	}
	if len(flagged) == 0 {
		return "", 0
	}
	word := reasonWordOf(flagged[0], t, others, now)
	return word, len(flagged) - 1
}

func reasonWordOf(c domain.TripCheck, t domain.Trip, others []domain.Trip, now time.Time) string {
	switch c.Code {
	case "ODO_REVERSED", "ODO_BACKWARD", "ODO_ORDER":
		return "누적거리 역전"
	case "ODO_GAP":
		if prev := PreviousTrip(t, active(others, t.ID)); prev != nil && prev.EndOdo != nil && t.StartOdo != nil && *t.StartOdo > *prev.EndOdo {
			return fmt.Sprintf("기록 없는 구간 %skm", km(*t.StartOdo-*prev.EndOdo))
		}
		return "기록 없는 구간"
	case "TIME_OVERLAP":
		return "시간 겹침"
	case "TIME_REVERSED":
		return "일시 역전"
	case "DUPLICATE_PHOTO":
		return "사진 중복"
	case "DUPLICATE_TRIP":
		return "중복 운행"
	case "START_PHOTO_MISSING", "MANUAL_ODO":
		return "직접 입력"
	case "AI_EDITED":
		return "값 수정"
	case "OPEN_TOO_LONG":
		return "도착 기록 없음"
	case "ORGANIZE_OVERDUE":
		if t.EndedAt != nil {
			if end, ok := domain.ParseTime(*t.EndedAt); ok {
				if days := int(nowOr(now).Sub(end) / (24 * time.Hour)); days > 0 {
					return fmt.Sprintf("정리 안 됨 %d일", days)
				}
			}
		}
		return "정리 안 됨"
	case "USUAL_FAR":
		usual := t.UsualDistanceKm
		if usual == nil {
			usual = UsualDistance(t, others)
		}
		if usual != nil && *usual > 0 {
			// 숫자 두 개로 (17-final-scope 3.3): "평소 180km, 이번 414km"
			if dist := tripDistance(t); dist != nil {
				return fmt.Sprintf("평소 %skm, 이번 %skm", km(*usual), km(*dist))
			}
			return fmt.Sprintf("평소 %skm", km(*usual))
		}
		return "평소 거리 초과"
	case "LONG_TRIP":
		dist := tripDistance(t)
		if dist != nil && *dist > 0 && zeroMinutes(t) {
			return fmt.Sprintf("0분에 %skm", km(*dist))
		}
		if dist != nil && *dist > 0 {
			return fmt.Sprintf("장거리 %skm", km(*dist))
		}
		return "장거리"
	case "CLOSED_BY_NEXT":
		return "다음 값으로 마무리"
	case "CLOSED_BY_ADMIN":
		return "담당자 마무리"
	case "CLOSE_FAILED":
		return "마무리 실패"
	case "CLOSING_TRIP_CANCELLED":
		return "마무리 운행 취소"
	case "END_DISPUTED":
		return "도착값 이의"
	case "ODO_MISSING":
		if t.StartOdo == nil && t.EndedAt != nil && t.EndOdo == nil {
			return "누적거리 없음"
		}
		if t.StartOdo == nil {
			return "출발값 없음"
		}
		return "도착 기록 없음"
	case "LOW_CONFIDENCE":
		return "판독 불확실"
	case "ZERO_DISTANCE":
		return "주행거리 0km"
	case "EXIF_MISMATCH":
		return "촬영 시각 불일치"
	case "EXIF_MISSING":
		return "촬영 시각 없음"
	case "ROUTE_FAR":
		return "경로 거리 차이"
	}
	return c.Code
}

func tripDistance(t domain.Trip) *int {
	dist := t.DistanceKm
	if dist == nil && !t.IsRoute() && t.StartOdo != nil && t.EndOdo != nil {
		d := *t.EndOdo - *t.StartOdo
		dist = &d
	}
	return dist
}

// zeroMinutes: the trip arrived less than a minute after it started.
func zeroMinutes(t domain.Trip) bool {
	if t.EndedAt == nil {
		return false
	}
	s, ok1 := domain.ParseTime(t.StartedAt)
	e, ok2 := domain.ParseTime(*t.EndedAt)
	return ok1 && ok2 && !e.Before(s) && e.Sub(s) < time.Minute
}
