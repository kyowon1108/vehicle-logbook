# v2 관리자 화면 목업

[docs/plan/06-screens.md](../../docs/plan/06-screens.md)의 관리자 화면(SCR-A01, A02, A03, A07, A08)을 상태별로 그린 정적 HTML입니다. 바탕은 실제 화면의 스타일(`web/src/styles/` tokens·base·components·admin·list)이고, v2에서 새로 생긴 자리만 [screen.css](screen.css)에 더했습니다. 데이터는 모두 가짜입니다.

그리기: 저장소 루트에서 `./mockups/_kit/render.sh both mockups/admin/<파일>.html` (상세는 `DH=1700`, 품질은 `DH=1300`, 엑셀 파일 모양은 `DH=2250`, 모바일은 `MH=1700~2400`).

엑셀(A03)과 판독 품질(A07)이 이 묶음의 중심입니다. 둘 다 2026-12-01~12-20의 같은 가짜 기록(운행 42건, 5,400km)에서 숫자를 뽑아, 목록·상세·엑셀·품질 화면의 숫자가 서로 이어집니다.

| 파일 | 화면 | 상태 | 쓴 문구 |
| --- | --- | --- | --- |
| [01-trips.html](01-trips.html) | SCR-A01 운행 목록 | 새 판정 이유가 섞인 목록, 며칠짜리 운행 일시, 정리 전, 운행 중 | VAL-01, V2-07, VAL-05, V2-06, V2-24, V2-10, V2-09, V2-37 |
| [02-trip-detail-sources.html](02-trip-detail-sources.html) | SCR-A02 운행 상세 ① | 끝난 운행. 출발값 출처 이어받음, 도착값 출처 사진, 들른 곳과 주유 목록 | V2-41, ROUTE_01 |
| [02b-trip-detail-closed-next.html](02b-trip-detail-closed-next.html) | SCR-A02 ② | 다음 운행 출발값으로 닫힘. 닫은 사람·일시, 앞 사용자의 이의 | V2-06, V2-38, V2-19, V2-41 |
| [02c-trip-detail-close-open.html](02c-trip-detail-close-open.html) | SCR-A02 ③ | 열린 운행을 담당자가 닫는 중. 사유가 비어 "운행 닫기"가 꺼짐 | V2-10, FLD-01, V2-41 |
| [02d-trip-detail-close-confirm.html](02d-trip-detail-close-confirm.html) | SCR-A02 ③ | 운행 닫기 확인 창 | V2-18 |
| [02e-trip-detail-gap-split.html](02e-trip-detail-gap-split.html) | SCR-A02 ④ | 출발 사진 값이 이어받은 값과 달라 앞 구간이 기록 없는 구간으로 떼어짐. 도착값 출처 직접 입력 | VAL-05, GAP-01, V2-40, V2-41 |
| [03-export.html](03-export.html) | SCR-A03 엑셀 받기 ① | 기본. 운행기록부, 지난달, 미리 보기(건수·총 주행거리·첫 다섯 줄·파일 이름) | V2-16, V2-46 |
| [03b-export-review.html](03b-export-review.html) | SCR-A03 ② | 검토용 목록. 시트 네 장과 목록 시트의 칸 순서 | V2-47, V2-16, EXP-01 |
| [03c-export-mixed.html](03c-export-mixed.html) | SCR-A03 ③ | 확인 안 된 건, 며칠짜리 운행, 끝나지 않은 운행, 도착지 빈 운행이 섞임 | V2-47, V2-45, V2-16, V2-46, EXP-01 |
| [03d-export-empty.html](03d-export-empty.html) | SCR-A03 ④ | 조건에 맞는 기록 없음. "엑셀 받기" 꺼짐 | EMP-02 |
| [03e-export-error.html](03e-export-error.html) | SCR-A03 ⑤ | 파일 만들기 실패. 오류 띠 + 다시 시도 | ERR-03 (+ ③의 안내) |
| [03f-export-file.html](03f-export-file.html) | SCR-A03 결과물 | 검토용 목록 파일을 열었을 때: 목록 시트(A~Q, AO~AV), 칸 48개 순서, 차량별 시트 | 05-functions 1.1절, POL-213 |
| [07-quality.html](07-quality.html) | SCR-A07 판독 품질 ① | 기본. 숫자 넷(건수 함께), 건당 기록 시간, 종류별, 최근 호출 | — |
| [07b-quality-eval.html](07b-quality-eval.html) | SCR-A07 ② | 평가 호출. 정답표 비교, 모델과 지시문 판별 묶음 | 정답표 없는 칸은 비움 |
| [07c-quality-call.html](07c-quality-call.html) | SCR-A07 ③ | 최근 호출 한 건을 엶(사진, 읽은 값, 최종 값, 걸린 시간) | — |
| [07d-quality-few.html](07d-quality-few.html) | SCR-A07 ④ | 건수가 열 건보다 적어 비율 대신 건수 | V2-50 |
| [07e-quality-empty.html](07e-quality-empty.html) | SCR-A07 ⑤ | 빈 상태 | V2-17 |
| [07f-quality-unlinked.html](07f-quality-unlinked.html) | SCR-A07 예외 | 운행에 연결되지 않은 사진뿐 | V2-49, V2-50 |
| [08-settings.html](08-settings.html) | SCR-A08 설정 | 기본(조건부, 12시간, 600km, 3일). 바꾼 값이 없어 저장 꺼짐 | V2-20 |
| [08b-settings-always.html](08b-settings-always.html) | SCR-A08 | "항상"으로 바꿈 | V2-54, V2-53 |
| [08c-settings-minimum.html](08c-settings-minimum.html) | SCR-A08 | "최소"로 바꿈 | V2-55, V2-53 |
| [08d-settings-range-error.html](08d-settings-range-error.html) | SCR-A08 | 조건부 시간이 범위 밖 | V2-52 |
| [08e-settings-saved.html](08e-settings-saved.html) | SCR-A08 | 저장함 | V2-51 |

## 정해서 그린 것

- 관리자 틀은 옛 목업(`mockups/hackathon-admin/`)의 위 메뉴 대신 실제 화면의 왼쪽 메뉴(ui-conventions 10.3)를 따랐고, 메뉴에 "품질"을 통계와 설정 사이에 넣었습니다.
- 출발 사진 정책의 걸린 조건(V2-41)은 "직전 도착 뒤 12시간 지남", "다른 사람의 예약에 기록 없음"처럼 기준으로 적었습니다. 걸린 조건이 없으면 "걸린 조건 없음"입니다.
- 엑셀 받기 창은 넓은 모달(왼쪽 범위, 오른쪽 미리 보기)이고, 확인하지 않은 운행 수(EXP-01)는 아래 버튼 줄 왼쪽에 둡니다.
- 차량별 시트의 합계 줄은 목록 시트와 같게 머리줄 위(1행)에 두었습니다.
- 판독 품질의 숫자는 서버 집계(`server/internal/api/aicalls.go`의 AiQuality)에 있는 값만 썼습니다. 판독 시간 분포는 서버가 주지 않아 막대를 그리지 않았습니다.
- 설정은 저장 버튼 하나로 모든 항목을 함께 저장합니다(유류 단가만 바꾸면 DONE-07).
