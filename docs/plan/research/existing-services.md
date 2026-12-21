# 기존 서비스: 국내 운행일지 서비스는 주행거리를 어떻게 얻나

- 국내 서비스가 주행거리를 얻는 방식은 스마트폰 GPS 앱, 차에 다는 관제·OBD 단말, 예약하고 스마트키로 쓰는 카셰어링형, 경비·그룹웨어 안에서 직접 입력하는 방식의 네 갈래입니다 `[추론]`.
- 출발·도착 계기판 사진을 받는 곳은 직접 입력형에만 있었고, 그것도 손으로 넣은 값의 증빙 첨부였습니다 `[타사]`.
- 사진에서 숫자를 자동으로 읽어 칸을 채우는 국내 운행일지 서비스는 이번 조사에서 찾지 못했습니다. 자동 판독은 보험사 마일리지 특약에서만 확인했습니다 `[타사]`.
- 사진 방식의 위험(다른 차 사진, TRIP 혼동, 판독 실패)과 그 대응은 보험 업계에서만 공개적으로 다뤄졌습니다 `[추론]`.

Aside 브라우저 에이전트가 2026-12-20에 공개 글을 읽고 정리한 내용이며, 원문을 사람이 다시 확인하지는 않았습니다.

## 조사 방법과 한계

- 웹 페이지만 읽었습니다. 로그인, 가입, 글쓰기, 파일 다운로드는 하지 않았고, 실패한 조회는 없었습니다.
- 두 곳은 직접 열리지 않아 검색엔진에 남은 본문으로 대신했습니다. 쏘카 FMS는 조사한 날 주소 조회 자체가 실패했고, SK 스마트링크는 인증서 오류가 났습니다.
- 기능과 가격은 각 서비스가 공개한 페이지 기준입니다. 업체가 낸 수치는 독립 검증된 것이 아닙니다.
- 실무자가 말한 불편은 [practitioner-pain.md](practitioner-pain.md)에서 따로 다루므로 여기서는 겹치지 않게 했습니다.
- 서비스 공개 자료와 기사는 `[타사]`, 정리한 사람의 해석은 `[추론]`, 확인하지 못한 것은 `[가정]`으로 적었습니다.

## 주행거리를 얻는 네 가지 방식

1. **스마트폰 GPS 앱**: 카택스, 드라이브로그 `[타사]`. 자동 모드면 운전자 동작이 없고, 수동이면 시작·종료 두 번 누릅니다 `[타사]`. 기록부의 주행 전·후 계기판 칸을 실제 계기판이 아니라 처음 등록한 값에 GPS 거리를 더한 값으로 채우므로, 실제 계기판과 차이가 쌓이면 사진이나 손으로 보정해야 합니다 `[추론]`.
2. **차에 다는 관제·OBD 단말**: U+커넥트, 스마트링크, 롯데렌터카 커넥트프로, 휴비넷 FMS `[타사]`. 운전자 동작이 없는 대신 차량당 월 1만 원대 약정과 설치가 따라옵니다 `[추론]`.
3. **카셰어링형(예약하고 스마트키로 쓰기)**: 쏘카 FMS, 비즈플릿 `[타사]`. 앱으로 예약하고 반납합니다 `[타사]`.
4. **경비·그룹웨어 안에서 직접 입력**: 비즈플레이, 케이어카운팅, 이카운트, 다우오피스, U+웍스, 셀리즈 `[타사]`. 계기판 값을 손으로 넣고, 곳에 따라 사진을 붙입니다. 출발·도착 계기판 사진은 이 갈래에서만 보였고, 증빙 첨부로 쓰입니다 `[타사]`.

- GPS 앱의 보정 문제는 업체들도 다룹니다. 카택스 블로그는 분기마다 계기판 사진을 찍으라고 권하고([blog.cartax.biz](https://blog.cartax.biz)), TripLog는 사진으로 누적값을 보정하며([TripLog 도움말](https://help.triplog.net/en/articles/5547056-vehicles)), 드라이브로그는 계기판 누적거리를 직접 맞추는 기능을 둡니다([6](https://play.google.com/store/apps/details?id=com.drivelog2.drivelog)) `[타사]`.
- 카택스는 개인차량에는 장치를 달기 어렵다는 점(프라이버시)을 들어 앱 방식을 내세웁니다 `[타사]`. 출처: [카택스 유류비 안내](https://info.cartax.biz/gasbill)
- 하이패스·주유카드 연동은 스마트링크만 홈페이지에 밝혀 두었습니다. 이 단말이 주유·하이패스 정보를 대개 10초 단위로 모아 5분마다 보낸다는 업계 기사도 있습니다 `[타사]`. 출처: [오토일렉트로닉스 기사](https://www.autoelectronics.co.kr/article/articleView.asp?idx=5173)
- 주유카드 내역으로 주행거리를 계산하는 서비스는 찾지 못했습니다. 카드는 비용 대조에만 쓰입니다 `[타사]`.
- 제네시스 개발자 사이트에 카택스와 커넥티드카 누적주행거리를 연동한다는 안내가 있지만, 순차적으로 출시할 예정이라고만 적혀 있습니다 `[타사]`. 실제로 출시됐는지는 확인하지 못했습니다 `[가정]`. 출처: [제네시스 개발자 사이트](https://developers.genesis.com/web/v1/genesis/cartax)

## 서비스별 비교 표

표의 내용은 각 서비스의 공개 페이지에서 본 것입니다 `[타사]`. 정리한 사람이 추정한 칸에만 `[추론]`을 붙였습니다. "내세우는 불편"은 홈페이지 문구를 요지만 옮겼습니다. 출처 번호는 아래 [출처 목록](#출처-목록)과 같습니다.

| 서비스(갈래) | 주행거리 얻는 방법 | 운행 1회당 운전자 동작 | 홈페이지가 내세우는 불편(요지) | 관리자 기능 | 가격 | 출처 |
| --- | --- | --- | --- | --- | --- | --- |
| 카택스 비즈(GPS 앱) | 폰 GPS. 자동 시작은 차량 블루투스, 충전, USB 비콘 중 선택. 누적거리는 처음 등록한 계기판 값에 GPS 거리를 더해 계산 | 자동 모드면 0회(처음 한 번 설정). 수동이면 시작·종료 2탭 | 운전만 하면 기록은 앱이 한다. 기록이 빠지는 건 사람 탓이 아니라 자동 기록이 없어서다. 매달 3시간 걸리던 결산을 3분으로 | 국세청 엑셀(무료 등급 포함), 유류비 정산(km 단가, 유종별, 연비+평균유가, 정체구간 추가금), 정비 알림, 예약·실시간 관제(프리미엄), 푸시 메시지(플러스 이상). 미작성 알림은 확인 못 함 | 무료(차량 100대, 1인 하루 5건, 2개월 보관). 플러스 차량당 월 5,000원, 프리미엄 월 9,000원(VAT 별도). 비콘 1개 26,800원(1회) | [1](https://cartax.biz/features/mileagelog) [2](https://cartax.biz/price?_rsc=WJ1tBn3aRTpwxQOY) [3](https://info.cartax.biz/faq/autorecord) [4](https://info.cartax.biz/userguide/charge) [5](https://info.cartax.biz/faq/beacon) |
| 드라이브로그(GPS 앱) | 폰 GPS(보정). 블루투스, 비콘, 충전, 활동 감지로 자동 시작. 계기판 누적거리를 직접 맞추는 기능 있음 | 자동이면 0회. 수동이면 2탭 | 운행기록부를 이제 손으로 적지 않아도 된다 | 별지 제65호 엑셀, 근무시간 기준 목적 자동 분류, 관리자 앱. 좌표는 서버로 보내지 않음 | 개인 무료. 법인은 선착순 1년 무료 이벤트 중, 정가는 확인 못 함 | [6](https://play.google.com/store/apps/details?id=com.drivelog2.drivelog) |
| U+커넥트(LG U+, 단말) | 차량에 IoT 단말 장착. 협력사 페이지 기준 OBD 기반, CAN 통신 | 0회(단말이 자동 기록). 목적 구분은 운행 뒤 일지를 고쳐서 처리 | 차량 관리비를 줄이고 업무를 빠르게. 운행하면 국세청 양식 일지가 자동으로 생김 | 국세청 일지 자동 생성(5년 보관), 통합 비용 관리, 부품 교체 시기 알림, 배차(렌터카 특화) | 기본형 월 13,200원(약정에 따라 11,000원까지), 고급형 18,700원. 단말·설치비 0원(외제차 별도) | [7](https://connect-car.kr/) [8](https://www.lguplus.com/biz/all/telecom/wireless/uplus-vehicle/B000000046) [9](https://mylgvoip.com/%EC%B0%A8%EB%9F%89%EA%B4%80%EC%A0%9C) |
| 스마트링크(SK렌터카, 단말) | 전용 단말 + OBD II(주행거리, 연료소모량, 시동 On/Off). 주유·하이패스 이용 정보도 수집 | 관제는 0회. 카셰어링으로 쓰면 앱 예약, 도어 제어, 반납 | 클릭 한 번에 국세청 양식 기록 자동 작성. 주유·하이패스 정보로 일괄 정산. 운전자 개인정보 보호 | 국세청 양식, 주유·하이패스 정산 대행, 예약·도어 제어, 과태료 조회, 안전운전 점수, 방문 정비 | 확인 못 함 | [10](https://www.sksmartlink.com/) [11](https://play.google.com/store/apps/details?id=com.skr.smartlink) [12](https://www.autoelectronics.co.kr/article/articleView.asp?idx=5173) [13](https://www.shinailbo.co.kr/news/articleView.html?idxno=5058511) |
| 롯데렌터카 커넥트프로(단말) | SMART 등급부터 위치·관제 단말. LTE로 도어 제어. OBD 여부와 FREE 등급의 거리 출처는 확인 못 함 | 관제는 0회. 공유차로 쓰면 예약·반납 | 운행일지 작성과 정산이 간편하다. 차 키를 관리할 필요가 없어졌다 | 국세청 양식 원클릭 출력, 예약배차, 과태료 확인, 전기차 충전 요청 SMS | FREE 무료. SMART 월 12,000원(36개월)·11,000원(48개월). 도어 제어 등급 17,000·15,000원(VAT 포함, 롯데 법인고객 대상, 등급명은 페이지 표기가 깨져 확인 못 함) | [14](https://business.lotterental.com/mic/lottrental/fmsServiceInfo.do) |
| 쏘카 FMS(카셰어링형) | 스마트키·관제 시스템 | 쏘카 앱으로 예약, 반납 | 쏘카의 차량 관리 자동화 경험. 스마트키로 불필요한 운영 업무를 줄임 | 예약·운행 내역 다운로드, 실시간 동선, 안전점수, 부서별 차량 설정. 국세청 양식은 확인 못 함 | 확인 못 함 | [15](https://fms.socar.kr/)(검색 캐시) |
| 휴비넷 FMS(단말) | 차량 OBD와 관제 서버 사이에 정보 송신 | 0회 | 총무팀이 서류로 하던 일을 모두 전산화 | 예약, 관제, 지출, 스마트키, 그룹웨어 통합 | 확인 못 함 | [16](http://www.huvenet.co.kr/business/fms.php) |
| 비즈플릿(카셰어링형) | 관제(FMS) 기본 포함. 단말일 것으로 추정 `[추론]` | 예약 기반. 세부 단계는 확인 못 함 | 업무용 차량을 효율적으로 공유하고 비용을 줄임 | 운행기록부 자동 생성, 예약 통계 | 확인 못 함 | [17](https://bizfleet.kr/) |
| 비즈플레이 업무차량 비용관리(경비) | 수기. 차를 고르면 마지막 주행거리가 주행 전 계기판 값으로 자동 입력. 주행 후 계기판 사진 첨부 가능 | 차량 선택, 주행 후 거리 입력, (선택) 사진, 저장, 그리고 결재 | 운행일지를 등록하러 사무실에 올라가는 일, 월말에 기억나지 않는 기록을 한꺼번에 쓰는 일 | 배차 신청, 국세청 기록부 다운로드, 법인·개인카드 내역 자동 수집 보고서 | 확인 못 함 | [18](https://docs.bizplay.co.kr/uses_case/carexp_mgmt/undefined-1-1) [19](https://play.google.com/store/apps/details?id=com.biple.driving.daily) [20](https://www.newswire.co.kr/newsRead.php?no=887449) |
| 케이어카운팅(경비) | 수기 + 출발·도착 계기판 사진 첨부 | 작성, 사진 2장, 결재 요청. 정확한 단계 수는 확인 못 함 | 잊었다가 한꺼번에 쓰기 힘들다. 증빙이 안 돼 유류비 처리를 못 받았다 | 모바일 결재·승인, 유류비 정산 연동. 국세청 양식은 확인 못 함 | 확인 못 함 | [21](https://k-accounting.tistory.com/28) |
| 이카운트(ERP·그룹웨어) | 출발지·도착지는 GPS로 자동, 계기판 전후 값은 직접 입력, 사진 첨부 가능 | 계기판 값 2번 입력, 목적 선택, (선택) 사진 | 국세청 신고용 운행일지를 간편하게 | 국세청 양식 엑셀, 누적거리로 정비 주기 파악 | 확인 못 함 | [22](https://www.ecount.com/kr/ecount/product/groupware_vehicle-operating-log?p=T2) |
| 다우오피스(그룹웨어) | 수기 입력 또는 엑셀 업로드, 카택스 연동으로 불러오기 | 운행일시·목적·출발지·도착지·운행거리·비고 입력, 저장, 결재 | 다우오피스에서 손으로 쓰던 기록을 카택스에서 가져올 수 있다 | 국세청 서식 엑셀, 전자결재, 모바일에 미결재 건수 배지, 유류비 청구 | 확인 못 함(연동은 무료, 카택스 요금 별도) | [23](https://helpdesk.daouoffice.co.kr/hc/ko/articles/42283284977177) [24](https://daouoffice.com/cartaxbiz.jsp) [25](https://helpdesk.daouoffice.co.kr/hc/ko/articles/44979354836633) |
| U+웍스(그룹웨어) | 수기(출발·도착 계기판 km), 일괄 업로드 | 사용일자, 출발지·도착지, 계기판 전후, 목적 입력 | 매일 쓰기 번거로우면 한 번에 올리라 | 운행일지 다운로드, 정비 알림(기준 주기의 80%·100%에 이르면 SMS·이메일·쪽지) | 확인 못 함 | [26](https://www.uplusworks.co.kr/업무관리/차량운행일지) |
| 셀리즈(자산관리) | 수기. 차 키에 붙인 QR을 스캔하면 시작 계기판 값이 미리 채워짐 | QR 스캔, 4개 항목 확인(대부분 기본값), 운행 시작. 종료 단계는 글에 없어 확인 못 함 | 기록이 빠지는 건 사람이 게을러서가 아니라 기록하는 순간과 도구가 떨어져 있어서다 | 운행이력 탭, 국세청 양식 엑셀, 수리·보험 이력, 대리 등록 시 등록자 구분 | 확인 못 함 | [27](https://www.sellease.io/ko/post/corporate-vehicle-qr-driving-log-update) |
| 차곡차곡(소형 앱) | 수기(전후 계기판). 안드로이드는 블루투스 자동 기록 선택 가능 | 일시·장소·계기판·목적 입력 | 탈 때마다 손으로 적고, 월말에 양식을 맞추고, 기름값·통행료는 따로 챙겨야 한다 | 엑셀, 시간 겹침 알림, 변경 이력. 관리자는 직원 기록을 고칠 수 없음 | 차량당 연 55,000원(VAT 별도), 30일 무료 | [28](https://chagokchagok.pages.dev/) |

업체가 직접 낸 수치도 있습니다. 둘 다 업체 측 발표(홍보 성격)라 독립 검증된 수치가 아니고, 원 메모에 이 두 수치의 출처 주소가 따로 적혀 있지 않습니다.

- SK렌터카 조사에서 차량 관리 담당자의 75.4%가 운행일지를 모으고 영수증과 대조하는 데 매월 3시간 이상을 쓰고, 차량의 공적·사적 사용을 명확히 구분해 검증한다는 응답은 22.6%였다고 합니다 `[타사]`.
- 스마트링크는 약 3,000개 기업·기관의 차량 12만여 대에서 쓰이고, 고객사가 유류비 20%, 관리시간 50%를 줄였다고 밝혔습니다 `[타사]`.

## 계기판 사진을 쓰는 곳과 그 방식

| 사례 | 방식 | 성격 | 출처 |
| --- | --- | --- | --- |
| 케이어카운팅 | 출발·도착 때 주행거리 사진을 찍어 첨부하고 관리자가 승인 | 수기 입력의 증빙 첨부. 자동 판독 여부는 적혀 있지 않음 | [21](https://k-accounting.tistory.com/28) |
| 비즈플레이 | 주행 전·후 계기판 이미지를 첨부할 수 있음. 시작값은 직전 기록에서 자동 입력 | 증빙 첨부 | [18](https://docs.bizplay.co.kr/uses_case/carexp_mgmt/undefined-1-1) |
| 이카운트 | 주행 전·후 계기판 거리를 입력하고 사진도 첨부할 수 있음 | 증빙 첨부 | [22](https://www.ecount.com/kr/ecount/product/groupware_vehicle-operating-log?p=T2) |
| TripLog(미국) | 카메라로 계기판을 찍으면 OCR로 주행거리를 입력. 매 운행이 아니라 GPS 누적값을 보정할 때 씀 | 보정용 OCR | [TripLog 도움말](https://help.triplog.net/en/articles/5547056-vehicles) |
| 보험사 마일리지 특약 | 가입·만기 때 번호판 1장과 계기판 1장. 현대해상은 ODO만 인정하고 리셋된 트립 사진은 받지 않음 | 1년에 두 번만 찍음. 자동 판독 있음 | [현대해상 다이렉트](https://mcar.hi.co.kr) |

표의 내용은 모두 각 출처에서 본 것입니다 `[타사]`.

## 사진 방식의 장단점: 누가 무엇을 말했나

표의 장단점은 각 출처가 말한 내용입니다 `[타사]`. `[추론]`이 붙은 칸은 정리한 사람의 해석입니다.

| 누가 | 장점으로 말한 것 | 단점·위험으로 말한 것 | 출처 |
| --- | --- | --- | --- |
| 서식몰 블로그 | 시동 전 계기판 사진에는 날짜와 시각이 남으므로, 주 1회 몰아서 옮겨 적어도 숫자가 맞는다 | 사진만으로는 기록부가 되지 않고 옮겨 적어야 한다는 전제가 깔려 있음 `[추론]` | [iemall.co.kr](https://iemall.co.kr) |
| 카택스 공식 블로그 | 분기마다 모든 차량의 계기판 사진을 찍어 연말 누적 오류를 막으라고 권함 | GPS 누적값이 실제 계기판과 어긋날 수 있다는 걸 업체 스스로 인정한 셈 `[추론]` | [blog.cartax.biz](https://blog.cartax.biz)(차량운행일지 관리 전략 10가지) |
| 자동차보험 정보 블로그 | 계기판 사진은 한눈에 알아보기 쉽다 | 촬영일과 차량 식별이 함께 확인돼야 하고, 다른 차 사진과 섞이거나 숫자 일부가 안 보이면 증빙력이 약해진다 | [koreacarins.com](https://koreacarins.com) |
| 뷰어스 기사(2020) | 대안인 플러그형 장치는 개인정보 때문에 꺼릴 수 있다 | 중고차 사이트에서 다른 차의 계기판 사진을 구할 수 있고, 1~2만 원에 계기판을 조작해 준다는 얘기도 있다 | [뷰어스](https://theviewers.co.kr/View.aspx?No=679662) |
| DB손해보험 품질분임조(2022) | AI OCR로 인식률 95.8%, 기존보다 31.3%p 개선 | 사진을 알아보기 힘들거나 OCR이 못 읽으면 다시 요청해 재입력해야 했고, 디지털 계기판이 늘면서 오인식이 늘었다 | [dbblog.co.kr](https://dbblog.co.kr/2411) |
| 틱택코리아(보험 OCR 데이터 구축) | 2만5천 장을 라벨링해 정확도를 높였다 | PoC 1차 정확도는 약 60%였고, 속도·연비·시간 숫자도 함께 인식됐다 | [tictagkr.com](https://tictagkr.com)(AI 자동차 보험 프로젝트) |
| 소비자가만드는신문(2019) | 없음 | TRIP 모드로 찍어 보냈다가 몇 달 뒤 다시 찍으라는 안내를 받은 사례 | [consumernews.co.kr](https://consumernews.co.kr)(기사 번호 idxno=530560) |
| 현대해상 할인표 | 없음 | 연 1,000km 이하 기준 사진 방식 45.2%, 커넥티드 방식 45.9%로, 차량 데이터 쪽 할인율이 구간마다 조금 높다 | [현대해상 다이렉트](https://mcar.hi.co.kr) |
| Driving Log KR(앱 소개) | GPS 추적 없이 계기판 거리만 입력하므로 배터리 소모와 개인정보 걱정이 없다(사진이 아니라 숫자 입력 방식) | 없음 | 원 메모에 주소 없음 |

- 출발·도착 사진 방식은 국내에서 수기 입력에 증빙을 붙이는 용도로만 쓰이고 있습니다. 위조 위험(다른 차 사진, TRIP 혼동)과 판독 실패 대응은 보험 업계에서만 공개적으로 다뤄졌습니다. 보험 쪽의 대응은 번호판 사진을 함께 받기, ODO만 인정하기, 자동 판독 뒤 사람이 확인하기였습니다 `[추론]`.

## 확인하지 못한 것

- 사진에서 숫자를 자동으로 읽는 국내 운행일지 서비스는 찾지 못했습니다. 없다고 단정할 근거는 아닙니다 `[가정]`.
- 법인차 운행일지 맥락에서 실무자가 직접 사진 방식의 장단점을 말한 글은 찾지 못했습니다 `[가정]`.
- 미작성 알림은 다우오피스의 미결재 배지와 카택스 푸시 메시지 말고는 공개 페이지에서 확인하지 못했습니다 `[가정]`.
- 가격은 스마트링크, 쏘카 FMS, 비즈플레이, 케이어카운팅, 이카운트, 다우오피스, U+웍스, 셀리즈, 휴비넷, 비즈플릿 모두 확인하지 못했습니다.
- 카플랫 비즈는 2020년 출시 보도만 있고, 지금 홈페이지에는 신규업체 이용 신청 링크만 보여 운영 방식을 확인하지 못했습니다. 원 메모에 주소는 없습니다.

## 출처 목록

1. [카택스 운행기록 기능](https://cartax.biz/features/mileagelog)
2. [카택스 가격](https://cartax.biz/price?_rsc=WJ1tBn3aRTpwxQOY)
3. [카택스 FAQ: 자동 기록](https://info.cartax.biz/faq/autorecord)
4. [카택스 이용 안내: charge](https://info.cartax.biz/userguide/charge)
5. [카택스 FAQ: 비콘](https://info.cartax.biz/faq/beacon)
6. [드라이브로그(Google Play)](https://play.google.com/store/apps/details?id=com.drivelog2.drivelog)
7. [U+커넥트](https://connect-car.kr/)
8. [LG U+ 기업 차량 상품](https://www.lguplus.com/biz/all/telecom/wireless/uplus-vehicle/B000000046)
9. [mylgvoip 차량관제](https://mylgvoip.com/%EC%B0%A8%EB%9F%89%EA%B4%80%EC%A0%9C)
10. [SK 스마트링크](https://www.sksmartlink.com/)(검색 캐시)
11. [스마트링크 앱(Google Play)](https://play.google.com/store/apps/details?id=com.skr.smartlink)
12. [오토일렉트로닉스 기사](https://www.autoelectronics.co.kr/article/articleView.asp?idx=5173)
13. [신아일보 기사](https://www.shinailbo.co.kr/news/articleView.html?idxno=5058511)
14. [롯데렌터카 커넥트프로](https://business.lotterental.com/mic/lottrental/fmsServiceInfo.do)
15. [쏘카 FMS](https://fms.socar.kr/)(검색 캐시, 조사한 날 접속 불가)
16. [휴비넷 FMS](http://www.huvenet.co.kr/business/fms.php)
17. [비즈플릿](https://bizfleet.kr/)
18. [비즈플레이 문서](https://docs.bizplay.co.kr/uses_case/carexp_mgmt/undefined-1-1)
19. [com.biple.driving.daily(Google Play)](https://play.google.com/store/apps/details?id=com.biple.driving.daily)
20. [뉴스와이어](https://www.newswire.co.kr/newsRead.php?no=887449)
21. [케이어카운팅 블로그](https://k-accounting.tistory.com/28)
22. [이카운트 차량운행일지](https://www.ecount.com/kr/ecount/product/groupware_vehicle-operating-log?p=T2)
23. [다우오피스 도움말 42283284977177](https://helpdesk.daouoffice.co.kr/hc/ko/articles/42283284977177)
24. [다우오피스 카택스 연동](https://daouoffice.com/cartaxbiz.jsp)
25. [다우오피스 도움말 44979354836633](https://helpdesk.daouoffice.co.kr/hc/ko/articles/44979354836633)
26. [U+웍스 차량운행일지](https://www.uplusworks.co.kr/업무관리/차량운행일지)
27. [셀리즈 글](https://www.sellease.io/ko/post/corporate-vehicle-qr-driving-log-update)
28. [차곡차곡](https://chagokchagok.pages.dev/)
29. [제네시스 개발자 사이트: 카택스](https://developers.genesis.com/web/v1/genesis/cartax)
30. [카택스 유류비 안내](https://info.cartax.biz/gasbill)

사진 방식 관련 출처(원 메모에는 도메인 위주로만 적혀 있어 그대로 옮겼습니다):

- [iemall.co.kr](https://iemall.co.kr)(서식몰 블로그)
- [blog.cartax.biz](https://blog.cartax.biz)(차량운행일지 관리 전략 10가지)
- [koreacarins.com](https://koreacarins.com)
- [theviewers.co.kr/View.aspx?No=679662](https://theviewers.co.kr/View.aspx?No=679662)
- [dbblog.co.kr/2411](https://dbblog.co.kr/2411)
- [tictagkr.com](https://tictagkr.com)(AI 자동차 보험 프로젝트)
- [consumernews.co.kr](https://consumernews.co.kr)(기사 번호 idxno=530560)
- [mcar.hi.co.kr](https://mcar.hi.co.kr)(현대해상 다이렉트)
- [help.triplog.net/en/articles/5547056-vehicles](https://help.triplog.net/en/articles/5547056-vehicles)
