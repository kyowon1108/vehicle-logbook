#!/usr/bin/env python3
"""화면 확인·dev 시드용 가상 데이터(관리자·직원 목업 mockups/work-site*와 같은 상황)를 만든다.

저장소 루트에서:  python3 tools/worksite/gen.py
쓰는 파일:
  fixtures/worksite.json                      (dev 서버 시드. Dockerfile·deploy-build가 서버에 내장)
  server/internal/seed/fixtures/worksite.json (로컬 go test·go build용 사본)
  web/src/api/worksiteData.ts                 (웹 가짜 데이터 모드 사본)

날짜는 오늘 = baseDate(2026-12-21 월), 지금 = 10:27로 적는다. 서버·웹은 읽을 때 실제 오늘·지금에 맞춰 모든
날짜·시각을 민다(seed/worksite.go, web/src/api/worksiteSeed.ts). 사람·차량은 모두 가상이다. ERP가 켜진
서버는 시작할 때 이 가상 인물·차량을 ERP의 실제 직원·차량에 배정한다(저장소에는 실제 이름을 적지 않는다).
계기판 사진은 읽을 때 만드는 가짜 그림(ODO 숫자 SVG)이다.

check()가 같은 사람이 같은 시각에 두 차를 타지 않는지, 차별 누적 주행거리가 이어지는지 본다.
"""
import json
from datetime import datetime, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASE = '2026-12-21'

# id, 이름, 부서, ERP 배정 때 찾을 부서 낱말(앞에서부터)
EMPLOYEES = [
    ('E01', '한서진', '영업1팀', ['영업']),
    ('E02', '김지호', '연구소', ['연구', '개발']),
    ('E03', '이수아', '기술지원팀', ['기술']),
    ('E04', '최도윤', '품질팀', ['품질']),
    ('E05', '정하은', '영업2팀', ['영업']),
    ('E06', '박민재', 'P&C팀', ['P&C', '경영지원', '인사', '총무']),
    ('E07', '윤가람', 'P&C팀', ['P&C', '경영지원', '인사', '총무']),
]
EMP = {e[0]: e for e in EMPLOYEES}

PROJECTS = [
    ('P01', '오창 검사라인 구축'),
    ('P02', '평택 현장 대응'),
    ('P03', '판교 기술 협의'),
    ('P04', '공통 업무'),
    ('P05', '수원 센터 정기 점검'),
]

# id, 차번호, 차종, 구분, 소유, 등록일, 정기검사, 의무보험, 상태, 정비 끝
# (카니발 두 대의 검사·보험일은 목업보다 한 달 뒤: 30일 안이면 '임박'으로 세어 차량·정비 숫자가 목업과 달라짐)
VEHICLES = [
    ('V01', '12가3456', 'K5', '승용', 'owned', '2022-03-15', '2026-11-12', '2027-03-02', 'available', None),
    ('V02', '34나5678', '카니발', '승합', 'lease', '2023-02-01', '2027-02-20', '2027-04-18', 'available', None),
    ('V03', '56다7890', '아이오닉 5', '승용', 'rent', '2024-05-20', '2028-05-14', '2027-05-14', 'available', None),
    ('V04', '78라9012', '쏘나타', '승용', 'owned', '2025-06-10', '2027-06-11', '2026-12-30', 'available', None),
    ('V07', '07허1207', '아반떼', '승용', 'owned', '2024-07-01', '2028-07-01', '2027-07-01', 'available', None),
    ('V08', '08허1208', '쏘나타', '승용', 'owned', '2023-02-03', '2027-02-03', '2027-08-30', 'available', None),
    ('V09', '09허1209', '카니발', '승합', 'lease', '2024-01-10', '2028-01-10', '2027-02-10', 'available', None),
    ('V10', '10허1210', '스타리아', '승합', 'owned', '2024-03-22', '2028-03-22', '2027-03-22', 'available', None),
    ('V11', '11허1211', '그랜저', '승용', 'owned', '2025-10-05', '2029-10-05', '2027-10-05', 'maintenance', '2026-12-22'),
    ('V12', '12허1212', '레이', '경차', 'owned', '2023-09-09', '2027-09-09', '2027-09-09', 'available', None),
]
PERSONAL = [('V05', '23러4567', '투싼', 'SUV', 'E03', 34348)]

TRIPS = []


def T(tid, vid, eid, st, en, so, eo, dest, purpose, **o):
    """운행 한 건. st·en = 'MM-DD HH:MM'(en None = 아직 도착 안 함).
    o: fuel=[(시각,L,원,카드)], proj, start='photo'|'carried'|'manual', end='photo'|'manual', startAi=사진에서 읽은 값,
       rsv=예약 id, confirmed=False(담당자 확인 전), toll, parking, returnDate='MM-DD'"""
    TRIPS.append(dict(id=tid, vid=vid, eid=eid, st=st, en=en, so=so, eo=eo, dest=dest, purpose=purpose, o=o))


# V01 K5 12가3456 — 정기검사 만료(목업은 12.15. 만료 뒤 31일이 지나야 '만료'로 막히므로 11.12). 12.17~18 창원(평소 234km보다 180km 더)
T('T101', 'V01', 'E02', '12-01 09:00', '12-01 11:30', 59814, 59860, '수원 센터', '정기 점검', proj='P05')
T('T102', 'V01', 'E05', '12-02 07:30', '12-02 18:00', 59860, 60094, '창원 공장', '설비 점검', fuel=[('12-02 16:20', 35.0, 60200, 'corporate')])
T('T103', 'V01', 'E01', '12-04 07:30', '12-04 18:30', 60094, 60328, '창원 공장', '고객 방문')
T('T104', 'V01', 'E04', '12-07 09:00', '12-07 13:00', 60328, 60420, '오창 공장', '품질 점검', proj='P01')
T('T105', 'V01', 'E02', '12-08 07:00', '12-08 18:00', 60420, 60654, '창원 공장', '시험 지원', fuel=[('12-08 15:40', 36.2, 62300, 'corporate')])
T('T106', 'V01', 'E04', '12-10 13:00', '12-10 17:00', 60654, 60746, '오창 공장', '품질 점검', proj='P01')
T('T107', 'V01', 'E05', '12-11 08:00', '12-11 14:00', 60746, 60928, '대전 지사', '고객 미팅')
T('T108', 'V01', 'E01', '12-14 07:30', '12-14 17:30', 60928, 61220, '전주 고객사', '고객 방문', fuel=[('12-14 12:10', 29.0, 48400, 'corporate')])
# 목업은 12.17 08:10 ~ 12.18 17:40이지만, 평소 거리 판정은 하루짜리 운행만 보므로 하루 안으로
T('T109', 'V01', 'E01', '12-17 07:10', '12-17 19:40', 61220, 61634, '창원 공장', '설비 납품', confirmed=False,
  fuel=[('12-17 15:30', 41.0, 70400, 'corporate')])

# V02 카니발 34나5678 — 차량별 장부(목업 a2b): 기록 없는 구간 43km, 12.18 출발값 14km 적음
T('T201', 'V02', 'E05', '11-24 10:00', '11-24 12:00', 39774, 39820, '수원 센터', '정기 점검', proj='P05')
T('T202', 'V02', 'E01', '12-02 09:10', '12-02 11:40', 39820, 39866, '수원 센터', '고객 방문', proj='P05')
T('T203', 'V02', 'E02', '12-04 13:00', '12-04 17:30', 39866, 39958, '오창 공장', '시험 지원', proj='P01')
T('T204', 'V02', 'E05', '12-09 08:30', '12-09 10:00', 39958, 39990, '용인 시청', '서류 제출')
T('T205', 'V02', 'E02', '12-15 10:00', '12-15 12:10', 40033, 40064, '판교 고객사', '기술 협의', proj='P03',
  fuel=[('12-15 11:40', 30.1, 51200, 'corporate')])
T('T206', 'V02', 'E04', '12-18 12:00', '12-18 13:30', 40050, 40064, '수원 센터', '고객 방문', proj='P05', confirmed=False,
  startAi=40060, fuel=[('12-18 13:05', 32.4, 55000, 'corporate')])
T('T207', 'V02', 'E01', '12-21 08:00', '12-21 09:30', 40064, 40110, '수원 센터', '고객 방문', proj='P05', rsv='R201', confirmed=False)

# V03 아이오닉 5 56다7890 — 최도윤 12.19 11:00~15:00 예약, 아직 반납 안 함
T('T301', 'V03', 'E02', '12-03 10:00', '12-03 12:00', 23090, 23136, '수원 센터', '정기 점검', proj='P05')
T('T302', 'V03', 'E01', '12-09 13:00', '12-09 15:00', 23136, 23182, '수원 센터', '고객 방문')
T('T303', 'V03', 'E05', '12-14 13:00', '12-14 16:00', 23182, 23310, '평택 고객사', '고객 미팅', proj='P02')
T('T304', 'V03', 'E04', '12-19 11:00', None, 23310, None, '오창 공장', '품질 점검', proj='P01', rsv='R301', start='carried',
  confirmed=False, returnDate='12-19')

# V04 쏘나타 78라9012 — 의무보험 12.30 만료 임박. 12.20 앞 운행과 34km 차이
T('T401', 'V04', 'E04', '12-01 13:00', '12-01 15:00', 51646, 51692, '수원 센터', '정기 점검', proj='P05')
T('T402', 'V04', 'E05', '12-03 08:00', '12-03 17:00', 51692, 51876, '대전 지사', '고객 미팅', fuel=[('12-03 15:10', 38.0, 65000, 'corporate')])
T('T403', 'V04', 'E02', '12-07 14:00', '12-07 17:00', 51876, 51968, '오창 공장', '시험 지원', proj='P01')
T('T404', 'V04', 'E04', '12-09 07:00', '12-09 19:00', 51968, 52202, '창원 공장', '품질 점검', fuel=[('12-09 13:20', 34.5, 59000, 'corporate')])
T('T405', 'V04', 'E02', '12-14 09:00', '12-14 11:00', 52202, 52248, '수원 센터', '정기 점검', proj='P05')
T('T406', 'V04', 'E05', '12-16 08:00', '12-16 12:00', 52248, 52421, '평택 고객사', '고객 미팅', proj='P02')
T('T407', 'V04', 'E01', '12-20 13:10', '12-20 18:40', 52455, 52640, '평택 고객사', '고객 방문', proj='P02', confirmed=False)
T('T408', 'V04', 'E02', '12-21 08:30', '12-21 10:00', 52640, 52686, '수원 센터', '정기 점검', proj='P05', rsv='R401', confirmed=False)

# V07 아반떼 07허1207 — 12.08 이수아 도착지 미입력, 12.16 김지호 숫자 직접 입력
T('T701', 'V07', 'E04', '12-02 13:00', '12-02 15:00', 9619, 9665, '수원 센터', '정기 점검', proj='P05')
T('T702', 'V07', 'E05', '12-04 09:00', '12-04 11:00', 9665, 9711, '수원 센터', '고객 방문', fuel=[('12-04 10:40', 18.4, 31500, 'corporate')])
T('T703', 'V07', 'E01', '12-07 10:00', '12-07 11:30', 9711, 9763, '판교 연구소', '기술 협의', proj='P03')
T('T704', 'V07', 'E03', '12-08 09:00', '12-08 11:40', 9763, 9821, '', '협력사 방문', confirmed=False)
T('T705', 'V07', 'E02', '12-16 14:00', '12-16 15:10', 9821, 9859, '판교 연구소', '시험 지원', proj='P03', end='manual', confirmed=False)

# V08 쏘나타 08허1208 — 12.15 이수아 부산(하루 700km 넘음, 개인카드 주유, 방문 목적 미입력)
T('T801', 'V08', 'E05', '12-01 08:00', '12-01 10:00', 29467, 29513, '수원 센터', '고객 방문')
T('T802', 'V08', 'E01', '12-03 13:00', '12-03 16:00', 29513, 29605, '오창 공장', '고객 방문', proj='P01')
T('T803', 'V08', 'E05', '12-07 08:00', '12-07 18:00', 29605, 29789, '대전 지사', '고객 미팅', fuel=[('12-07 12:30', 40.0, 68000, 'corporate')])
T('T804', 'V08', 'E02', '12-09 13:00', '12-09 15:00', 29789, 29835, '수원 센터', '정기 점검', proj='P05')
T('T805', 'V08', 'E01', '12-10 08:00', '12-10 18:00', 29835, 30069, '창원 공장', '고객 방문', fuel=[('12-10 14:10', 32.8, 56100, 'corporate')])
T('T806', 'V08', 'E04', '12-11 09:00', '12-11 11:00', 30069, 30122, '판교 연구소', '품질 협의', proj='P03')
T('T807', 'V08', 'E03', '12-15 07:30', '12-15 19:50', 30122, 30881, '부산 고객사', '', rsv='R801', confirmed=False,
  fuel=[('12-15 12:20', 45.2, 78100, 'personal')])
T('T808', 'V08', 'E06', '12-21 08:00', '12-21 09:30', 30881, 30927, '수원 센터', '부품 수령', rsv='R802', confirmed=False)

# V09 카니발 09허1209 — 12.10 앞 운행과 9km 차이, 12.20부터 이수아 오창 출장(12.22 18:00 반납 예정)
T('T901', 'V09', 'E04', '12-03 07:30', '12-03 18:30', 15297, 15531, '창원 공장', '품질 점검')
T('T902', 'V09', 'E05', '12-10 10:00', '12-10 11:30', 15540, 15583, '용인 시청', '서류 제출', confirmed=False)
T('T903', 'V09', 'E03', '12-20 08:00', None, 15583, None, '오창 공장', '오창 출장', proj='P01', rsv='R901', start='carried',
  confirmed=False, returnDate='12-22')

# V10 스타리아 10허1210 — 김지호 12.20 13:00~18:00 예약, 반납 안 함
T('T1001', 'V10', 'E04', '12-04 09:00', '12-04 17:00', 12290, 12382, '오창 공장', '품질 점검', proj='P01',
  fuel=[('12-04 14:00', 21.0, 35900, 'corporate')])
T('T1002', 'V10', 'E01', '12-11 13:00', '12-11 17:00', 12382, 12470, '오창 공장', '고객 방문', proj='P01')
T('T1003', 'V10', 'E02', '12-20 13:00', None, 12470, None, '오창 공장', '장비 운반', proj='P01', rsv='R1001', start='carried',
  confirmed=False, returnDate='12-20')

# V11 그랜저 11허1211 — 12.12 사고 뒤 정비 중(12.22까지)
T('T1101', 'V11', 'E05', '12-12 09:00', '12-12 11:00', 7159, 7205, '수원 센터', '고객 방문')

# V12 레이 12허1212 — 12.20 정하은 출발 사진 없음, 오늘 박민재 미출발
T('T1201', 'V12', 'E01', '12-01 09:00', '12-01 10:00', 18010, 18032, '용인 시청', '서류 제출')
T('T1202', 'V12', 'E06', '12-01 14:00', '12-01 15:00', 18032, 18054, '용인 시청', '서류 제출')
T('T1203', 'V12', 'E02', '12-02 10:00', '12-02 11:00', 18054, 18068, '용인 구청', '서류 제출')
T('T1204', 'V12', 'E04', '12-02 15:30', '12-02 16:30', 18068, 18080, '용인 시청', '서류 제출')
T('T1205', 'V12', 'E03', '12-03 14:00', '12-03 16:00', 18080, 18102, '용인 시청', '서류 제출', rsv='R1201')
T('T1206', 'V12', 'E05', '12-20 09:00', '12-20 11:20', 18102, 18131, '수원 등기소', '서류 제출', start='manual', confirmed=False)
# 목업은 정하은 09:00~10:00, 박민재 10:00~11:00. 지금(10:27±15분)에 늘 '미출발'(시작 30분 뒤)이 되게 30분 앞당김
T('T1207', 'V12', 'E05', '12-21 08:30', '12-21 09:30', 18131, 18153, '용인 시청', '서류 제출', rsv='R1202', confirmed=False)

# 개인차량 V05 투싼 23러4567 (이수아) — 목업 m7b/w1b
T('T501', 'V05', 'E03', '12-04 09:00', '12-04 12:00', 34210, 34252, '수원 등기소', '서류 제출', parking=2000, confirmed=False)
T('T502', 'V05', 'E03', '12-11 13:00', '12-11 17:30', 34252, 34348, '평택 고객사', '고객 미팅', toll=4600, parking=3000,
  confirmed=False)

# 예약: (id, 차, 사람, 시작, 끝, 목적지, 방문 목적, 상태, 운행 id, 취소 사유)
RESERVATIONS = [
    ('R201', 'V02', 'E01', '12-21 08:00', '12-21 09:40', '수원 센터', '고객 방문', 'returned', 'T207', None),
    ('R202', 'V02', 'E05', '12-21 14:00', '12-21 16:00', '평택 고객사', '고객 미팅', 'active', None, None),
    ('R301', 'V03', 'E04', '12-19 11:00', '12-19 15:00', '오창 공장', '품질 점검', 'in_use', 'T304', None),
    ('R302', 'V03', 'E01', '12-21 11:00', '12-21 12:30', '판교 고객사', '기술 협의', 'active', None, None),
    ('R303', 'V03', 'E03', '12-23 09:00', '12-23 12:00', '판교 고객사', '장비 시연', 'active', None, None),
    ('R401', 'V04', 'E02', '12-21 08:30', '12-21 10:00', '수원 센터', '정기 점검', 'returned', 'T408', None),
    ('R402', 'V04', 'E03', '12-28 13:00', '12-28 17:00', '평택 고객사', '고객 미팅', 'active', None, None),
    ('R701', 'V07', 'E02', '12-21 13:30', '12-21 15:30', '판교 연구소', '시험 지원', 'active', None, None),
    ('R801', 'V08', 'E03', '12-15 07:30', '12-15 19:30', '부산 고객사', '고객 방문', 'returned', 'T807', None),
    ('R802', 'V08', 'E06', '12-21 08:00', '12-21 09:30', '수원 센터', '부품 수령', 'returned', 'T808', None),
    # 목업은 15:00~18:00이지만 정하은의 카니발 14:00~16:00과 겹치지 않게 16:00부터
    ('R803', 'V08', 'E05', '12-21 16:00', '12-21 18:00', '오창 공장', '고객 방문', 'active', None, None),
    ('R901', 'V09', 'E03', '12-20 08:00', '12-22 18:00', '오창 공장', '오창 출장', 'in_use', 'T903', None),
    ('R1001', 'V10', 'E02', '12-20 13:00', '12-20 18:00', '오창 공장', '장비 운반', 'in_use', 'T1003', None),
    ('R1101', 'V11', 'E03', '12-14 14:00', '12-14 15:00', '수원 센터', '부품 수령', 'cancelled', None, '일정 변경'),
    ('R1201', 'V12', 'E03', '12-03 14:00', '12-03 16:00', '용인 시청', '서류 제출', 'returned', 'T1205', None),
    ('R1202', 'V12', 'E05', '12-21 08:30', '12-21 09:30', '용인 시청', '서류 제출', 'returned', 'T1207', None),
    ('R1203', 'V12', 'E06', '12-21 09:30', '12-21 10:30', '수원 등기소', '서류 제출', 'active', None, None),
    ('R1204', 'V12', 'E01', '12-21 16:00', '12-21 17:00', '용인 시청', '서류 제출', 'active', None, None),
    ('R1205', 'V12', 'E02', '12-22 13:00', '12-22 14:00', '용인 시청', '서류 제출', 'cancelled', None, '일정 변경'),
]

# 정비 이력(목업 a5b + K5 상세). 항목은 서버 fleet.Items 이름(타이어·와이퍼는 '기타' + 메모). K5의 2025.12.10 정기검사 기록은 넣지 않는다(검사 기록이 있으면 다음 검사일을 거기서 계산해 '만료'가 사라짐)
MAINTENANCE = [
    ('M01', 'V11', '2026-12-12', 7205, '수리', 1240000, '현대 블루핸즈 용인점', '사고 · 앞 범퍼'),
    ('M02', 'V02', '2026-11-28', 39410, '기타', 680000, '타이어뱅크 수원점', '타이어 4개 교체'),
    ('M03', 'V04', '2026-11-03', 50210, '엔진오일·필터', 92000, '', ''),
    ('M04', 'V12', '2026-10-21', 16420, '정기검사', 38000, '교통안전공단 용인', ''),
    ('M05', 'V10', '2026-09-30', 10120, '엔진오일·필터', 98000, '', ''),
    ('M06', 'V01', '2026-08-14', 52454, '엔진오일·필터', 89000, '', ''),
    ('M07', 'V03', '2026-07-07', 20110, '기타', 720000, '', '타이어 4개 교체'),
    ('M08', 'V01', '2026-04-02', 47800, '기타', 32000, '', '와이퍼'),
]

# 담당자 기록 요청(직원 홈 "담당자 요청"): 이수아 12.15 부산 운행(T807) — 도착 계기판 사진이 흐림.
# 항목 문구(label)는 운행 데이터로 만든다(request_label). 서버는 시드를 넣을 때와 목록을 줄 때 ERP 차종으로 다시 만든다.
RECORD_REQUESTS = [
    dict(id='RR01', employeeId='E03', tripIds=['T807'], kind='mismatch',
         note='도착 계기판 사진이 흐려 숫자를 확인하기 어렵습니다. 사진을 다시 올려 주세요.', createdAt='12-16 09:20'),
]

# 서버 record_requests.go requestKindTodoText와 같은 할 일 문구(직원 화면에 판정 낱말을 쓰지 않는다)
REQUEST_TODO = {
    'arrival_missing': '반납해 주세요',
    'destination_empty': '도착지를 적어 주세요',
    'supplement': '도착지와 시각을 채워 주세요',
    'organize_overdue': '운행 기록을 정리해 주세요',
    'mismatch': '계기판 숫자를 확인해 주세요',
}


def request_label(trip, kind):
    """'MM.DD 차종 할 일' — 운행의 날짜·차종으로(서버 requestItemLabel과 같은 모양)"""
    md = trip['startedAt'][5:10].replace('-', '.')
    todo = REQUEST_TODO[kind]
    if kind == 'mismatch' and (trip['startOdo'] is None or trip['endOdo'] is None):
        todo = '계기판 숫자를 채워 주세요'
    return f"{md} {trip['model']} {todo}"


def ts(md):
    """'MM-DD HH:MM' → 2026-MM-DDTHH:MM:00+09:00 (11월도 2026년)"""
    d, hm = md.split(' ')
    return f'2026-{d}T{hm}:00+09:00'


def day(md):
    return f'2026-{md.split(" ")[0]}'


def ai(v):
    return {'value': v, 'confidence': 'high', 'displayRead': 'ODO', 'rawText': f'ODO {v} km'}


VEH = {v[0]: v for v in VEHICLES}
PVEH = {v[0]: v for v in PERSONAL}


def trip_json(t):
    o = t['o']
    eid = t['eid']
    name, dept = EMP[eid][1], EMP[eid][2]
    personal = t['vid'] in PVEH
    start_src = o.get('start', 'photo')
    end_src = o.get('end', 'photo') if t['en'] else ''
    start_photo = start_src == 'photo'
    end_photo = t['en'] is not None and end_src == 'photo'
    fuels = [{'at': ts(at), 'liters': l, 'amount': amt, 'card': card, 'receiptUrl': None, 'receiptPhotoId': None}
             for at, l, amt, card in o.get('fuel', [])]
    fuel_sum = None
    if fuels:
        fuel_sum = {'liters': round(sum(f['liters'] for f in fuels), 1), 'amount': sum(f['amount'] for f in fuels),
                    'card': fuels[0]['card'], 'receiptUrl': None}
    end_iso = ts(t['en']) if t['en'] else None
    confirmed = o.get('confirmed', True) and t['en'] is not None and not personal
    confirmed_at = None
    if confirmed:
        nd = datetime.fromisoformat(end_iso) + timedelta(days=1)
        confirmed_at = nd.strftime('%Y-%m-%dT09:30:00+09:00')
    start_ai = o.get('startAi', t['so']) if start_photo else None
    edits = []
    if start_photo and start_ai != t['so']:
        edits.append({'at': end_iso or ts(t['st']), 'employeeId': eid, 'role': 'driver', 'fields': ['startOdo']})
    proj = o.get('proj', '')
    rd = o.get('returnDate')
    manual_reason = ''
    if start_src == 'manual':
        manual_reason = '사진 없이 출발'
    elif end_src == 'manual':
        manual_reason = '계기판 사진이 흐림'
    return {
        'id': t['id'], 'vehicleId': t['vid'], 'kind': 'personal' if personal else 'corporate',
        'plateNo': (PVEH.get(t['vid']) or VEH[t['vid']])[1], 'model': (PVEH.get(t['vid']) or VEH[t['vid']])[2],
        'employeeId': eid, 'employeeName': name, 'department': dept,
        'projectCode': proj, 'projectName': dict(PROJECTS).get(proj, ''),
        'origin': '용인 본사', 'destination': t['dest'], 'purpose': t['purpose'],
        'startedAt': ts(t['st']), 'endedAt': end_iso,
        'startPhotoUrl': None, 'endPhotoUrl': None,
        'startPhotoTakenAt': ts(t['st']) if start_photo else None,
        'endPhotoTakenAt': end_iso if end_photo else None,
        'startPhotoHash': f'seed-{t["id"]}-start' if start_photo else None,
        'endPhotoHash': f'seed-{t["id"]}-end' if end_photo else None,
        'startOdo': t['so'], 'endOdo': t['eo'],
        'distanceKm': (t['eo'] - t['so']) if t['eo'] is not None else None,
        'odoAi': {'start': ai(start_ai) if start_photo else None, 'end': ai(t['eo']) if end_photo else None},
        'userEdited': bool(edits) or end_src == 'manual',
        'manualReason': manual_reason,
        'usage': 'general',
        'fuel': fuel_sum, 'fuels': fuels,
        'tollCost': o.get('toll', 0), 'parkingCost': o.get('parking', 0),
        'checks': [], 'level': 'ok',
        'reviewStatus': 'confirmed' if confirmed else 'unconfirmed',
        'confirmedBy': 'E06' if confirmed else None,
        'confirmedAt': confirmed_at,
        'reservationId': o.get('rsv'),
        'status': 'completed' if t['en'] else 'in_use',
        'startOdoSource': start_src, 'endOdoSource': end_src,
        'startReading': 'done' if start_photo else '', 'endReading': 'done' if end_photo else '',
        'stops': [], 'returnDate': f'2026-{rd}' if rd else day(t['en'] or t['st']),
        'returnDateHistory': [], 'edits': edits,
        'organizedAt': end_iso if (t['en'] and t['dest'] and t['purpose']) else None,
        'startPhotoPolicy': 'always', 'startPhotoConditions': [], 'conditionalHours': 12,
    }


def build():
    trips = [trip_json(t) for t in TRIPS]
    vehicles = []
    for vid, plate, model, cat, own, reg, insp, ins, status, until in VEHICLES:
        last = max((t for t in TRIPS if t['vid'] == vid), key=lambda t: t['st'])
        vehicles.append({'id': vid, 'plateNo': plate, 'model': model, 'kind': 'corporate', 'category': cat,
                         'vehicleType': cat, 'status': status, 'maintenanceUntil': until, 'ownerEmployeeId': None,
                         'lastOdo': last['eo'] if last['eo'] is not None else last['so'], 'lastDestination': None,
                         'deletedAt': None, 'registeredAt': reg, 'ownership': own, 'inspectionDueAt': insp,
                         'insuranceDueAt': ins, 'harshUse': vid != 'V01', 'turbo': False})  # K5: 엔진오일 10,000km 기준(목업 820km 남음)
    for vid, plate, model, cat, owner, odo in PERSONAL:
        vehicles.append({'id': vid, 'plateNo': plate, 'model': model, 'kind': 'personal', 'category': cat,
                         'vehicleType': cat, 'status': 'available', 'maintenanceUntil': None, 'ownerEmployeeId': owner,
                         'lastOdo': odo, 'lastDestination': None, 'deletedAt': None, 'ownership': 'owned'})
    reservations = []
    for rid, vid, eid, st, en, dest, purpose, status, tid, why in RESERVATIONS:
        reservations.append({'id': rid, 'vehicleId': vid, 'employeeId': eid, 'employeeName': EMP[eid][1],
                             'department': EMP[eid][2], 'plateNo': VEH[vid][1], 'model': VEH[vid][2],
                             'startAt': ts(st), 'endAt': ts(en), 'destination': dest, 'purpose': purpose,
                             'usage': 'general', 'projectCode': '', 'projectName': '', 'status': status, 'tripId': tid,
                             'cancelReason': why,
                             'updatedAt': ts(st) if status != 'active' else '2026-12-18T10:00:00+09:00'})
    maintenance = [{'id': mid, 'vehicleId': vid, 'date': d, 'odo': odo, 'item': item, 'cost': cost, 'vendor': vendor,
                    'memo': memo, 'createdBy': 'E06', 'createdAt': f'{d}T09:00:00+09:00'}
                   for mid, vid, d, odo, item, cost, vendor, memo in MAINTENANCE]
    trip_by = {t['id']: t for t in trips}
    requests = []
    for r in RECORD_REQUESTS:
        eid = r['employeeId']
        requests.append({'id': r['id'], 'employeeId': eid, 'employeeName': EMP[eid][1], 'department': EMP[eid][2],
                         'tripIds': r['tripIds'],
                         'items': [{'tripId': tid, 'kind': r['kind'], 'label': request_label(trip_by[tid], r['kind']),
                                    'resolved': False,
                                    'wasCheck': True, 'editCount': len(trip_by[tid]['edits'])} for tid in r['tripIds']],
                         'note': r['note'], 'createdAt': ts(r['createdAt']), 'resolvedAt': None})
    return {
        'baseDate': BASE,
        'baseNow': f'{BASE}T10:27:00+09:00',
        'employees': [{'id': i, 'name': n, 'department': d, 'match': m} for i, n, d, m in EMPLOYEES],
        'projects': [{'code': c, 'name': n} for c, n in PROJECTS],
        'vehicles': vehicles,
        'trips': trips,
        'reservations': reservations,
        'maintenance': maintenance,
        'recordRequests': requests,
    }


def check(data):
    """같은 사람이 같은 시각에 두 차를 타지 않는지, 차별 누적 주행거리가 이어지는지.
    반납하지 않은 운행은 반납 예정 시각(예약 끝, 없으면 돌아오는 날 18:00)까지 탄 것으로 본다."""
    p = datetime.fromisoformat
    res = {r['id']: r for r in data['reservations']}
    spans = []
    for t in data['trips']:
        end = t['endedAt']
        if end is None:
            r = res.get(t['reservationId'] or '')
            end = r['endAt'] if r else f'{t["returnDate"]}T18:00:00+09:00'
        spans.append((t['employeeId'], p(t['startedAt']), p(end), t['id']))
    for r in data['reservations']:
        if r['status'] == 'active':
            spans.append((r['employeeId'], p(r['startAt']), p(r['endAt']), r['id']))
    errs = []
    for i, a in enumerate(spans):
        for b in spans[i + 1:]:
            if a[0] == b[0] and a[1] < b[2] and b[1] < a[2]:
                errs.append(f'{a[0]}: {a[3]} ↔ {b[3]} 시간 겹침')
    by_car = {}
    for t in data['trips']:
        by_car.setdefault(t['vehicleId'], []).append(t)
    for vid, trips in by_car.items():
        trips.sort(key=lambda t: t['startedAt'])
        for a, b in zip(trips, trips[1:]):
            if a['endOdo'] is None:
                errs.append(f'{vid}: 열린 운행 {a["id"]} 뒤에 {b["id"]}')
            elif p(a['endedAt']) > p(b['startedAt']):
                errs.append(f'{vid}: {a["id"]} 도착이 {b["id"]} 출발보다 늦음')
            elif b['startOdo'] < a['endOdo'] and b['id'] != 'T206':  # T206은 일부러 14km 적게
                errs.append(f'{vid}: {b["id"]} 출발값이 앞 운행 도착값보다 작음')
    # 예약 ↔ 운행: 같은 차·같은 사람, 서로 가리킴
    trips = {t['id']: t for t in data['trips']}
    for r in data['reservations']:
        tid = r['tripId']
        if not tid:
            continue
        t = trips.get(tid)
        if t is None:
            errs.append(f"{r['id']}: 운행 {tid} 없음")
            continue
        if t['reservationId'] != r['id']:
            errs.append(f"{r['id']}: 운행 {tid}의 예약은 {t['reservationId']}")
        if (t['vehicleId'], t['employeeId']) != (r['vehicleId'], r['employeeId']):
            errs.append(f"{r['id']}: 운행 {tid}와 차·사람이 다름")
        if r['model'] != t['model'] or r['plateNo'] != t['plateNo']:
            errs.append(f"{r['id']}: 운행 {tid}와 차종·차번호가 다름")
    for t in data['trips']:
        rid = t['reservationId']
        if rid and res.get(rid, {}).get('tripId') != t['id']:
            errs.append(f"{t['id']}: 예약 {rid}가 이 운행을 가리키지 않음")
    # 기록 요청 ↔ 운행: 요청 받은 사람의 운행, 문구의 날짜·차종이 운행과 같음
    for q in data['recordRequests']:
        for it in q['items']:
            t = trips.get(it['tripId'])
            if t is None:
                errs.append(f"{q['id']}: 운행 {it['tripId']} 없음")
                continue
            if t['employeeId'] != q['employeeId']:
                errs.append(f"{q['id']}: 운행 {t['id']}는 다른 사람 운행")
            if it['label'] != request_label(t, it['kind']):
                errs.append(f"{q['id']}: 문구가 운행 {t['id']}와 다름")
    if errs:
        raise SystemExit('\n'.join(errs))


def main():
    data = build()
    check(data)
    text = json.dumps(data, ensure_ascii=False, indent=1) + '\n'
    (ROOT / 'fixtures' / 'worksite.json').write_text(text)
    (ROOT / 'server' / 'internal' / 'seed' / 'fixtures' / 'worksite.json').write_text(text)
    ts_text = ('// tools/worksite/gen.py가 만든 fixtures/worksite.json의 사본. 직접 고치지 말고 다시 만든다.\n'
               '// 다시 만들기: python3 tools/worksite/gen.py  (저장소 루트에서)\n/* eslint-disable */\n\n'
               f'export const worksiteJson = {text.rstrip()};\n')
    (ROOT / 'web' / 'src' / 'api' / 'worksiteData.ts').write_text(ts_text)
    print(f"trips {len(data['trips'])}, reservations {len(data['reservations'])}, vehicles {len(data['vehicles'])}")


if __name__ == '__main__':
    main()
