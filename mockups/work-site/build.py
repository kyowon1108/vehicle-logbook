"""관리자 화면 목업(정적 HTML)을 만든다.  python3 mockups/work-site/build.py
가짜 데이터만 쓴다. 기준: docs/plan/18-screen-design.md 2장."""
import json
from pathlib import Path

HERE = Path(__file__).parent
ICONS = json.loads((HERE.parent / '_kit' / 'icons.json').read_text())


def ic(name, size=20):
    return ICONS[name].replace('width="20" height="20"', f'width="{size}" height="{size}"')


HEAD = '''<!doctype html><html lang="ko"><head><meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" /><title>{t}</title>
<link rel="stylesheet" href="../../web/node_modules/pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css" />
<link rel="stylesheet" href="../../web/src/styles/tokens.css" />
<link rel="stylesheet" href="../../web/src/styles/base.css" />
<link rel="stylesheet" href="ws.css" /><style>{css}</style></head><body>'''

MENU = [
    ('dispatch', 'calendar-clock', '배차 현황', '2'),
    ('trips', 'list-checks', '운행 기록', '8'),
    ('export', 'file-spreadsheet', '엑셀 받기', ''),
    ('vehicles', 'car', '차량·정비', '1'),
    ('stats', 'chart-column', '통계', ''),
]


def shell(active, title, body, css='', overlay=''):
    nav = ''.join(
        f'<a href="#" class="{"on" if k == active else ""}">{ic(i, 18)}{n}'
        + (f'<span class="cnt">{c}</span>' if c else '') + '</a>'
        for k, i, n, c in MENU)
    side = f'''<aside class="side"><div class="brand"><img src="../../web/public/brand/mark.png" alt="" />
<div><b>법인차량 운행일지</b><span>관리자</span></div></div>
<nav class="nav">{nav}</nav><div class="grow"></div>
<div class="util"><a href="#">{ic('search', 18)}운전자 찾기</a><a href="#">{ic('settings', 18)}설정</a></div>
<div class="me"><span>박민재<small>P&amp;C팀</small></span><a href="#">로그아웃</a></div></aside>'''
    return HEAD.format(t=title, css=css) + f'<div class="shell">{side}<main class="main">{body}</main></div>{overlay}</body></html>'


def period(mon='2026년 12월', rng='2026.12.01 ~ 2026.12.31'):
    return (f'<span class="period"><span class="mon"><i>{ic("chevron-left", 16)}</i><span>{mon}</span>'
            f'<i>{ic("chevron-right", 16)}</i></span><span class="field num">{rng}</span></span>')


def sel(label):
    return f'<span class="field">{label}{ic("chevron-down", 16)}</span>'


def th(label, cls='', sort=None, span=''):
    s = ''
    if sort:
        s = f'<span class="srt">{ic("arrow-up-down", 14)}</span>' if sort == 'x' else f'<span class="srt">{"↓" if sort == "d" else "↑"}</span>'
    c = f' class="{cls}{" sorted" if sort in ("d", "u") else ""}"'
    return f'<th{c}{span}>{label}{s}</th>'


import re


def write(name, html):
    html = re.sub(r'<td class="k">([^<]+)<small>([^<]+)</small>', r'<td class="k"><span class="vm">\1</span><span class="vp">\2</span>', html)
    html = re.sub(r'<b>([^<]+)<small>([^<]+)</small></b>', r'<b><span class="vm">\1</span><span class="vp">\2</span></b>', html)
    (HERE / f'{name}.html').write_text(html)


# ───────────────────────── A1 배차 현황 ─────────────────────────
H0, H1 = 7, 22          # 07~22시, 30분 칸
NOW = 10 + 27 / 60
# 막대: (시작, 끝, 상태, 글자, 앞뒤 이어짐)
CARS = [
    ('K5', '12가3456', '', [(H0, H1, 'fix', '정기검사 만료')]),
    ('카니발', '34나5678', '', [(8, 9.5, 'ret', '한서진'), (14, 16, 'plan', '정하은')]),
    ('아이오닉 5', '56다7890', '', [(H0, NOW, 'late', '최도윤'), (11, 12.5, 'plan', '한서진')]),
    ('쏘나타', '78라9012', '', [(8.5, 10, 'ret', '김지호')]),
    ('아반떼', '07허1207', '', [(13.5, 15.5, 'plan', '김지호')]),
    ('쏘나타', '08허1208', '', [(8, 9.5, 'ret', '박민재'), (15, 18, 'plan', '정하은')]),
    ('카니발', '09허1209', '', [(H0, H1, 'run', '이수아')]),
    ('스타리아', '10허1210', '', [(H0, NOW, 'late', '김지호')]),
    ('그랜저', '11허1211', '', [(H0, H1, 'fix', '정비 중')]),
    ('레이', '12허1212', '', [(9, 10, 'ret', '정하은'), (10, 11, 'nogo', '박민재'), (16, 17, 'plan', '한서진')]),
]
NOWCOL = {
    '56다7890': '<span class="danger-t">1일 지연</span><button class="btn btn-s btn-sm">반납 요청</button>',
    '10허1210': '<span class="danger-t">16시간 지연</span><button class="btn btn-s btn-sm">반납 요청</button>',
    '09허1209': '<span>12.22(화) 반납 예정</span>',
    '11허1211': '<span class="muted">12.22(화)까지</span>',
    '12허1212': '<span class="warn-t">출발 27분 지연</span><button class="btn btn-s btn-sm">확인 요청</button>',
}
STATES = [('late', '지연', 2), ('nogo', '미출발', 1), ('run', '운행 중', 1), ('plan', '예정', 5), ('ret', '반납', 4), ('fix', '운행 불가', 2)]

COLS = (H1 - H0) * 2
DISPATCH_CSS = f'''
:root {{ --st-plan: #38bdf8; --st-run: var(--brand); --st-ret: #10b981; --st-late: var(--danger-button); --st-nogo: #f59e0b; --st-fix: #94a3b8; }}
.tt {{ margin-top: 12px; border: 1px solid var(--blue-200); border-radius: var(--radius-control); background: var(--white); overflow: hidden; }}
.tt-row {{ display: grid; grid-template-columns: 196px 1fr 216px; height: 44px; border-top: 1px solid var(--blue-200); }}
.tt-row:first-child {{ border-top: 0; }}
.tt-head {{ height: 32px; background: var(--surface-soft); font: 600 13px/18px var(--font); color: var(--text-title); }}
.tt-car {{ display: flex; align-items: center; gap: 6px; padding: 0 10px 0 4px; border-right: 1px solid var(--blue-200); }}
.tt-head .tt-car {{ padding-left: 12px; }}
.tt-mv {{ display: flex; flex-direction: column; color: var(--text-muted); }}
.tt-mv .ic {{ width: 14px; height: 14px; display: block; }}
.tt-car b {{ font: 600 14px/18px var(--font); color: var(--text-title); }}
.tt-car b {{ display: flex; }}
.tt-car em {{ margin-left: auto; font: 650 12px/16px var(--font); font-style: normal; color: var(--danger-fg); }}
.tt-now {{ display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 8px 0 12px; border-left: 1px solid var(--blue-200); font-size: 13px; }}
.tt-lane {{ position: relative; background-image: linear-gradient(to right, var(--blue-200) 1px, transparent 1px), linear-gradient(to right, var(--blue-100) 1px, transparent 1px); background-size: calc(100% / {H1 - H0}) 100%, calc(100% / {COLS}) 100%; }}
.tt-hours {{ position: relative; display: grid; grid-template-columns: repeat({H1 - H0}, 1fr); align-items: center; }}
.tt-hours span {{ text-align: center; font: 500 12px/18px var(--font); color: var(--text-muted); border-left: 1px solid var(--blue-200); }}
.tt-hours span:first-child {{ border-left: 0; }}
.tt-nowline {{ position: absolute; bottom: 0; width: 2px; background: var(--text-title); z-index: 0; }}
.tt-lane {{ z-index: 1; }}
.bar-b {{ z-index: 2; }}
.bar-b {{ position: absolute; top: 1px; bottom: 1px; display: flex; align-items: center; justify-content: center; padding: 0 6px; font: 600 13px/18px var(--font); white-space: nowrap; overflow: hidden; }}
.bar-b.plan {{ background: var(--st-plan); color: var(--text-title); }}
.bar-b.run {{ background: var(--st-run); color: var(--white); }}
.bar-b.ret {{ background: var(--st-ret); color: var(--text-title); }}
.bar-b.late {{ background: var(--st-late); color: var(--white); }}
.bar-b.nogo {{ background: var(--st-nogo); color: var(--text-title); }}
.bar-b.fix {{ background: var(--st-fix); color: var(--text-title); }}
.bar-b.sel {{ box-shadow: inset 0 0 0 3px var(--text-title); }}
.sum {{ display: flex; gap: 2px; }}
.sum a {{ display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 9px; border-radius: 8px; font: 500 14px/20px var(--font); color: var(--text-body); text-decoration: none; }}
.sum a i {{ width: 14px; height: 14px; border-radius: 2px; }}
.sum a b {{ font-weight: 650; color: var(--text-title); }}
.drawer {{ position: fixed; z-index: 10; top: 0; right: 0; bottom: 0; width: 380px; padding: 24px; background: var(--modal-bg); box-shadow: var(--modal-shadow); }}
.drawer h2 {{ font: 600 18px/26px var(--font); display: flex; align-items: center; gap: 8px; }}
.drawer h2 small {{ font: 400 14px/20px var(--font); color: var(--text-muted); }}
.drawer .x {{ position: absolute; right: 20px; top: 24px; color: var(--text-muted); }}
.drawer .row {{ display: grid; grid-template-columns: 76px 1fr; gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--blue-200); font-size: 14px; }}
.drawer .row > span:first-child {{ color: var(--text-muted); }}
.drawer .note {{ margin-top: 14px; font-size: 14px; color: var(--warning-fg); }}
.drawer .acts {{ display: flex; gap: 8px; margin-top: 20px; }}
.st {{ display: inline-flex; align-items: center; gap: 6px; font-weight: 600; }}
.st i {{ width: 12px; height: 12px; border-radius: 2px; }}
'''


def pct(h):
    return (h - H0) / (H1 - H0) * 100


def lane(bars, selected=None):
    out = []
    for s, e, kind, label in bars:
        cls = f'bar-b {kind} {"sel" if selected == (s, kind) else ""}'
        out.append(f'<div class="{cls}" style="left:{pct(s):.3f}%;width:{pct(e) - pct(s):.3f}%">{label}</div>')
    return f'<div class="tt-lane">{"".join(out)}</div>'


def timetable(selected=None):
    hours = ''.join(f'<span>{h:02d}</span>' for h in range(H0, H1))
    rows = [f'<div class="tt-row tt-head"><div class="tt-car">차량</div><div class="tt-hours">{hours}</div>'
            f'<div class="tt-now">지금 10:27</div></div>']
    for model, plate, alert, bars in CARS:
        now = NOWCOL.get(plate, '')
        mv = f'<span class="tt-mv">{ic("chevron-up", 14)}{ic("chevron-down", 14)}</span>'
        rows.append(f'<div class="tt-row"><div class="tt-car">{mv}<b>{model}<small>{plate}</small></b>'
                    + (f'<em>{alert}</em>' if alert else '') + f'</div>{lane(bars, selected)}<div class="tt-now">{now}</div></div>')
    line = f'<div class="tt-nowline" style="top:32px;left:calc(196px + (100% - 196px - 216px) * {pct(NOW) / 100:.4f})"></div>'
    return f'<div class="tt" style="position:relative">{"".join(rows)}{line}</div>'


def sums():
    return '<span class="sum">' + ''.join(
        f'<a href="#"><i style="background:var(--st-{k})"></i>{n} <b>{c}</b></a>' for k, n, c in STATES) + '</span>'


def dispatch_head(tab):
    tabs = f'<span class="tabs"><b class="{"on" if tab == "tt" else ""}">시간표</b><b class="{"on" if tab == "list" else ""}">예약 목록</b></span>'
    if tab == 'tt':
        ctl = (f'<span class="period"><span class="mon"><i>{ic("chevron-left", 16)}</i><span>12.21(월)</span>'
               f'<i>{ic("chevron-right", 16)}</i></span></span><button class="btn btn-s btn-sm">오늘</button>'
               '<span class="sp"></span>' + sums())
    else:
        ctl = period() + sel('차량 전체') + '<span class="field ph">예약자 이름</span>'
    return (f'<div class="head"><h1>배차 현황</h1><div class="act"><button class="btn btn-p">새 예약</button></div></div>'
            f'<div class="bar">{tabs}{ctl}</div>')


write('a1-dispatch', shell('dispatch', '배차 현황', dispatch_head('tt') + timetable(), DISPATCH_CSS))

drawer = f'''<div class="drawer"><span class="x">{ic('x', 20)}</span>
<h2>아이오닉 5 <small>56다7890</small></h2><p style="margin-top:6px"><span class="chip chip-d">지연</span></p>
<div style="margin-top:14px"><div class="row"><span>운전자</span><span>최도윤 품질팀</span></div>
<div class="row"><span>기간</span><span class="num">12.19(토) 11:00 ~ 15:00</span></div>
<div class="row"><span>지연</span><span class="num danger-t">1일 19시간</span></div>
<div class="row"><span>경로</span><span>용인 본사 → 오창 공장</span></div>
<div class="row"><span>다음 예약</span><span class="num">11:00 한서진</span></div></div>
<div class="acts"><button class="btn btn-p">반납 요청</button><button class="btn btn-s">운행 상세</button></div></div>'''
write('a1b-dispatch-panel', shell('dispatch', '배차 현황 · 막대 누름', dispatch_head('tt') + timetable(selected=(H0, 'late')), DISPATCH_CSS, drawer))

def st(k, n):
    return f'<span class="st{" off" if k in ("ret", "off") else ""}"><i style="background:var(--st-{k})"></i>{n}</span>'


RES = [
    (st('late', '지연'), '12.19(토) 13:00 ~ 18:00', '스타리아', '10허1210', '김지호', '연구소', '오창 공장', ''),
    (st('late', '지연'), '12.19(토) 11:00 ~ 15:00', '아이오닉 5', '56다7890', '최도윤', '품질팀', '오창 공장', ''),
    (st('run', '운행 중'), '12.20(일) 08:00 ~ 12.22(화) 18:00', '카니발', '09허1209', '이수아', '기술지원팀', '오창 공장', ''),
    (st('ret', '반납'), '12.21(월) 08:00 ~ 09:40', '카니발', '34나5678', '한서진', '영업1팀', '수원 센터', ''),
    (st('nogo', '미출발'), '12.21(월) 10:00 ~ 11:00', '레이', '12허1212', '박민재', 'P&amp;C팀', '수원 등기소', 'x'),
    (st('plan', '예정'), '12.21(월) 11:00 ~ 12:30', '아이오닉 5', '56다7890', '한서진', '영업1팀', '판교 고객사', 'x'),
    (st('plan', '예정'), '12.21(월) 13:30 ~ 15:30', '아반떼', '07허1207', '김지호', '연구소', '판교 연구소', 'x'),
    (st('plan', '예정'), '12.21(월) 14:00 ~ 16:00', '카니발', '34나5678', '정하은', '영업2팀', '평택 고객사', 'x'),
    (st('plan', '예정'), '12.21(월) 15:00 ~ 18:00', '쏘나타', '08허1208', '정하은', '영업2팀', '오창 공장', 'x'),
    (st('plan', '예정'), '12.21(월) 16:00 ~ 17:00', '레이', '12허1212', '한서진', '영업1팀', '용인 시청', 'x'),
    (st('off', '취소'), '12.22(화) 13:00 ~ 14:00', '레이', '12허1212', '김지호', '연구소', '용인 시청', ''),
]
rrows = ''.join(
    f'<tr><td class="stc">{a}</td><td class="dt">{b}</td><td class="k">{c}<small>{d}</small></td><td>{e} <span class="muted">{f}</span></td>'
    f'<td>{g}</td><td class="c">' + ('<button class="btn btn-s btn-sm">취소</button>' if x else '') + '</td></tr>'
    for a, b, c, d, e, f, g, x in RES)
rtable = (f'<div class="grid-wrap"><table class="grid"><colgroup><col style="width:110px"><col style="width:300px"><col style="width:210px"><col style="width:190px"><col><col style="width:72px"></colgroup><thead><tr>{th("상태", "c", sort="x")}{th("일시", "dt", sort="u")}{th("차량", sort="x")}'
          f'{th("예약자", sort="x")}{th("목적지")}<th class="c" style="width:80px"></th></tr></thead><tbody>{rrows}</tbody></table></div>')
write('a1c-reservations', shell('dispatch', '배차 현황 · 예약 목록', dispatch_head('list') + rtable, DISPATCH_CSS))

# ───────────────────────── A2 운행 기록 ─────────────────────────
TRIPS = [
    # 출발일, 출발, 도착일, 도착, 차량, 번호, 부서, 성명, 전, 후, 목적지, 주유, 금액, 카드, 이유
    ('12.20(일)', '13:10', '', '18:40', '쏘나타', '78라9012', '영업1팀', '한서진', 52455, 52640, '평택 고객사', '', '', '', '앞 운행과 34km 차이'),
    ('12.20(일)', '09:00', '', '11:20', '레이', '12허1212', '영업2팀', '정하은', 18102, 18131, '수원 등기소', '', '', '', '출발 사진 없음'),
    ('12.19(토)', '11:00', '', '-', '아이오닉 5', '56다7890', '품질팀', '최도윤', 23310, None, '오창 공장', '', '', '', '도착 기록 없음'),
    ('12.18(금)', '12:00', '', '13:30', '카니발', '34나5678', '품질팀', '최도윤', 40050, 40064, '수원 센터', '32.4', '55,000', '법인', '앞 운행보다 14km 적음'),
    ('12.17(목)', '08:10', '12.18(금)', '17:40', 'K5', '12가3456', '영업1팀', '한서진', 61220, 61634, '창원 공장', '41.0', '70,400', '법인', '평소 180km 초과'),
    ('12.16(수)', '14:00', '', '15:10', '아반떼', '07허1207', '연구소', '김지호', 9821, 9859, '판교 연구소', '', '', '', '숫자 직접 입력'),
    ('12.15(화)', '07:30', '', '19:50', '쏘나타', '08허1208', '기술지원팀', '이수아', 30122, 30881, '부산 고객사', '45.2', '78,100', '개인', '하루 700km 넘음'),
    ('12.10(목)', '10:00', '', '11:30', '카니발', '09허1209', '영업2팀', '정하은', 15540, 15583, '용인 시청', '', '', '', '앞 운행과 9km 차이'),
]


def trip_rows(checked=(0, 3), cols_car=True, done=()):
    out = []
    for i, t in enumerate(TRIPS):
        d1, t1, d2, t2, m, p, dept, name, a, b, dest, fl, won, card, why = t
        dist = '' if b is None else f'{b - a:,}'
        bb = '' if b is None else f'{b:,}'
        stat = f'<span class="muted">확인 완료</span>' if i in done else f'<span class="warn-t">{why}</span>'
        fuel = f'{fl} / {won}' if fl else ''
        out.append(
            f'<tr class="{"sel" if i in checked else ""}{" done" if i in done else ""}"><td class="c"><input type="checkbox" {"checked" if i in checked else ""}/></td>'
            f'<td class="dt">{d1} {t1}</td><td class="dt">{(d2 + " ") if d2 else ""}{t2}</td>'
            + (f'<td class="k">{m}<small>{p}</small></td>' if cols_car else '')
            + f'<td>{dept}</td><td>{name}</td><td class="r">{a:,}</td><td class="r">{bb}</td><td class="r">{dist}</td>'
              f'<td>{dest}</td><td class="r">{fuel}{(" " + card) if card else ""}</td><td>{stat}</td></tr>')
    return ''.join(out)


def trip_table(cols_car=True, rows=None, foot=True):
    car_h = th('차량', sort='x', span=' rowspan="2"') if cols_car else ''
    head = (f'<thead><tr><th class="c" rowspan="2" style="width:36px"><input type="checkbox" /></th>'
            f'<th class="grp" colspan="2">운행 시간</th>{car_h}<th class="grp" colspan="2">사용자</th>'
            f'<th class="grp" colspan="4">운행 내역</th>{th("주유(L / 원)", "r", span=" rowspan=\"2\"")}{th("확인 사유", sort="x", span=" rowspan=\"2\"")}</tr>'
            f'<tr>{th("출발", "dt", sort="d")}{th("도착", "dt")}{th("부서")}{th("성명", sort="x")}'
            f'{th("주행 전(km)", "r")}{th("주행 후(km)", "r")}{th("주행거리(km)", "r", sort="x")}{th("목적지")}'
            f'</tr></thead>')
    ft = ('<tfoot><tr><td></td><td colspan="2">합계 8건</td>' + ('<td></td>' if cols_car else '')
          + '<td colspan="2"></td><td></td><td></td><td class="r">1,482</td><td></td><td class="r">118.6 / 203,500</td><td></td></tr></tfoot>') if foot else ''
    return f'<div class="grid-wrap"><table class="grid">{head}<tbody>{rows or trip_rows(cols_car=cols_car)}</tbody>{ft}</table></div>'


CARPICK = (f'<span class="field" style="min-width:220px;justify-content:space-between"><span><span class="vm">카니발</span><span class="vp">34나5678</span></span>{ic("chevron-down", 16)}</span>'
           f'<span class="period"><span class="mon"><i>{ic("chevron-left", 16)}</i><span style="font-weight:500">2 / 10</span><i>{ic("chevron-right", 16)}</i></span></span>')


def trips_head(tab):
    tabs = (f'<span class="tabs"><b class="{"on" if tab == "todo" else ""}">확인 대기 <i>8</i></b>'
            f'<b class="{"on" if tab == "all" else ""}">전체</b><b class="{"on" if tab == "car" else ""}">차량별</b></span>')
    kind = '<span class="tabs"><b class="on">법인</b><b>개인</b></span>'
    return (f'<div class="head"><h1>운행 기록</h1></div>'
            f'<div class="bar">{tabs}{period()}' + (sel("차량 전체") + '<span class="field ph">사용자 이름</span>' if tab != "car" else CARPICK) + f'<span class="sp"></span>{kind}</div>')


selbar = ('<div class="selbar"><b>2건 선택</b><span class="sp" style="flex:1"></span>'
          '<button class="btn btn-s">기록 요청</button><button class="btn btn-p">확인 처리</button></div>')
write('a2-trips', shell('trips', '운행 기록 · 확인할 것', trips_head('todo') + trip_table() + selbar))

# 차량별
CAR_LIST = [('K5', '12가3456', 1), ('카니발', '34나5678', 1), ('아이오닉 5', '56다7890', 1), ('쏘나타', '78라9012', 1),
            ('아반떼', '07허1207', 1), ('쏘나타', '08허1208', 1), ('카니발', '09허1209', 1), ('스타리아', '10허1210', 0),
            ('그랜저', '11허1211', 0), ('레이', '12허1212', 1)]
LEDGER = [
    ('12.02(수)', '09:10', '', '11:40', '영업1팀', '한서진', 39820, 39866, '수원 센터', '', '', '', None),
    ('12.04(금)', '13:00', '', '17:30', '연구소', '김지호', 39866, 39958, '오창 공장', '', '', '', None),
    ('12.09(수)', '08:30', '', '10:00', '영업2팀', '정하은', 39958, 39990, '용인 시청', '', '', '', None),
    'GAP',
    ('12.15(화)', '10:00', '', '12:10', '연구소', '김지호', 40033, 40064, '판교 고객사', '30.1', '51,200', '법인', None),
    ('12.18(금)', '12:00', '', '13:30', '품질팀', '최도윤', 40050, 40064, '수원 센터', '32.4', '55,000', '법인', '앞 운행보다 14km 적음'),
]
lrows = []
for r in LEDGER:
    if r == 'GAP':
        lrows.append('<tr><td></td><td class="gap" colspan="10">기록 없음 43km (39,990 → 40,033)'
                     '<button class="btn btn-s btn-sm">입력 요청</button><button class="btn btn-s btn-sm">이상 없음</button></td></tr>')
        continue
    d1, t1, d2, t2, dept, name, a, b, dest, fl, won, card, why = r
    stat = f'<span class="warn-t">{why}</span>' if why else ''
    lrows.append(f'<tr><td class="c"><input type="checkbox" /></td><td class="dt">{d1} {t1}</td><td class="dt">{t2}</td><td>{dept}</td><td>{name}</td>'
                 f'<td class="r">{a:,}</td><td class="r">{b:,}</td><td class="r">{b - a:,}</td><td>{dest}</td>'
                 f'<td class="r">{(fl + " / " + won + " " + card) if fl else ""}</td><td>{stat}</td></tr>')
ltable = (f'<div class="grid-wrap" style="margin-top:0"><table class="grid"><thead><tr><th class="c" rowspan="2" style="width:36px"><input type="checkbox" /></th>'
          f'<th class="grp" colspan="2">운행 시간</th><th class="grp" colspan="2">사용자</th><th class="grp" colspan="4">운행 내역</th>'
          f'<th rowspan="2" class="r">주유(L / 원)</th><th rowspan="2">확인 사유</th></tr><tr>{th("출발", sort="u")}{th("도착")}{th("부서")}{th("성명")}'
          f'{th("주행 전(km)", "r")}{th("주행 후(km)", "r")}{th("주행거리(km)", "r")}{th("목적지")}</tr></thead>'
          f'<tbody>{"".join(lrows)}</tbody><tfoot><tr><td></td><td colspan="6">합계 5건</td><td class="r">215</td><td></td>'
          f'<td class="r">62.5 / 106,200</td><td></td></tr></tfoot></table></div>')
clist = ''.join(f'<tr class="{"sel" if p == "34나5678" else ""}"><td class="k">{m}<small>{p}</small></td><td class="r">'
                + (f'<span class="warn-t">{n}</span>' if n else '<span class="muted">0</span>') + '</td></tr>' for m, p, n in CAR_LIST)
car_css = '.cars2 { display: grid; grid-template-columns: 240px 1fr; gap: 16px; margin-top: 16px; align-items: start; }'
car_view = f'<div style="margin-top:16px">{ltable}</div>'
write('a2b-trips-by-car', shell('trips', '운행 기록 · 차량별', trips_head('car') + car_view, car_css))

# ───────────────────────── A3 운행 상세 ─────────────────────────
DETAIL_CSS = '''
.crumb { display: inline-flex; align-items: center; gap: 2px; font: 500 14px/20px var(--font); color: var(--text-muted); text-decoration: none; }
.crumb .ic { width: 16px; height: 16px; }
.dt-sub { margin-top: 4px; font-size: 15px; color: var(--text-body); }
.dt-grid { display: grid; grid-template-columns: 372px 1fr; gap: 24px; margin-top: 20px; }
.photo { position: relative; aspect-ratio: 4 / 3; border-radius: var(--radius-control); border: 1px solid var(--blue-200); background: var(--blue-100); display: flex; align-items: center; justify-content: center; color: var(--text-muted); font: 500 14px/20px var(--font); }
.photo .rot { position: absolute; right: 10px; top: 10px; display: inline-flex; width: 32px; height: 32px; align-items: center; justify-content: center; border-radius: 8px; background: var(--surface-soft); color: var(--text-title); }
.photo-cap { margin: 8px 0 4px; font: 600 14px/20px var(--font); color: var(--text-title); }
.vals { border: 1px solid var(--blue-200); border-radius: var(--radius-control); background: var(--input-bg); }
.vrow { display: grid; grid-template-columns: 110px 150px 1fr; align-items: center; gap: 12px; min-height: 52px; padding: 8px 16px; border-top: 1px solid var(--blue-200); }
.vrow:first-child { border-top: 0; }
.vrow > span:first-child { font: 500 14px/20px var(--font); color: var(--text-muted); }
.vrow .v { font: 600 18px/24px var(--font); color: var(--text-title); font-variant-numeric: tabular-nums; text-align: right; }
.vrow .inbox { height: 40px; padding: 0 12px; border: 1px solid var(--input-border); border-radius: var(--radius-control); background: var(--white); display: flex; align-items: center; justify-content: flex-end; font: 600 18px/24px var(--font); font-variant-numeric: tabular-nums; color: var(--text-title); }
.vrow .inbox.edited { border-color: var(--accent); }
.vrow .s { font-size: 14px; color: var(--text-muted); }
.vrow .s b { font-weight: 600; color: var(--text-body); }
.vnote { padding: 0 16px 10px 138px; margin-top: -6px; font-size: 14px; color: var(--warning-fg); }
.sec { margin-top: 16px; }
.sec h2 { font: 600 16px/24px var(--font); margin-bottom: 8px; }
.kv { display: grid; grid-template-columns: 120px 1fr 120px 1fr; border: 1px solid var(--blue-200); border-radius: var(--radius-control); background: var(--input-bg); overflow: hidden; font-size: 14px; }
.kv > span { padding: 9px 16px; border-top: 1px solid var(--blue-200); }
.kv > span:nth-child(-n+4) { border-top: 0; }
.kv > span:nth-child(odd) { color: var(--text-muted); background: var(--surface-soft); }
.cellin { display: inline-block; min-width: 96px; height: 26px; line-height: 24px; padding: 0 8px; border: 1px solid var(--input-border); border-radius: 6px; background: var(--white); font-weight: 600; color: var(--text-title); }
.cellin.edited { border-color: var(--accent); box-shadow: 0 0 0 2px rgba(47,111,224,0.15); }
'''
detail = f'''<a class="crumb" href="#">{ic('chevron-left', 16)}운행 기록</a>
<div class="head" style="margin-top:6px"><div><h1 style="font:600 26px/34px var(--font);display:flex;align-items:center;gap:10px">카니발 <span class="muted" style="font-weight:500">34나5678</span><span class="chip chip-w">확인 대기</span></h1>
</div>
<div class="act"><button class="btn btn-s">기록 요청</button><button class="btn btn-p">확인 처리</button></div></div>
<div class="dt-grid"><div>
<p class="photo-cap">출발 사진</p><div class="photo">계기판 사진<span class="rot">{ic('rotate-cw', 18)}</span></div>
<p class="photo-cap" style="margin-top:14px">도착 사진</p><div class="photo">계기판 사진<span class="rot">{ic('rotate-cw', 18)}</span></div></div>
<div><div class="kv"><span>운전자</span><span>최도윤 품질팀</span><span>일시</span><span class="num">12.18(금) 12:00 ~ 13:30 <button class="btn btn-s btn-sm" style="margin-left:8px">수정</button></span>
<span>경로</span><span>용인 본사 → 수원 센터</span><span>목적</span><span>고객 방문</span>
<span>프로젝트</span><span>수원 센터 정기 점검</span><span>들른 곳</span><span>없음</span></div>
<div class="sec"><h2>계기판 숫자</h2><div class="grid-wrap" style="margin-top:0"><table class="grid"><thead><tr><th style="width:120px">구분</th><th class="r">사진에서 읽은 값(km)</th><th class="r" style="width:150px">기록 값(km)</th><th>비고</th></tr></thead><tbody>
<tr><td>앞 운행 도착</td><td class="r"></td><td class="r">40,064</td><td class="num">12.18(금) 10:10 김지호</td></tr>
<tr><td>출발</td><td class="r">40,060</td><td class="r"><span class="cellin edited">40,050</span></td><td class="warn-t">앞 운행 도착보다 14km 적음</td></tr>
<tr><td>도착</td><td class="r">40,064</td><td class="r"><span class="cellin">40,064</span></td><td></td></tr>
<tr><td>주행</td><td class="r"></td><td class="r"><b>14</b></td><td>평소 약 46km</td></tr>
</tbody></table></div></div>
<div class="sec"><h2>주유</h2><div class="grid-wrap" style="margin-top:0"><table class="grid"><thead><tr><th>일시</th><th class="r">주유량(L)</th><th class="r">금액(원)</th><th>카드</th><th>영수증</th></tr></thead>
<tbody><tr><td class="num">12.18(금) 13:05</td><td class="r">32.4</td><td class="r">55,000</td><td>법인카드</td><td><a class="btn-link btn" href="#">보기</a></td></tr></tbody></table></div></div>
</div></div>'''
write('a3-trip-detail', shell('trips', '운행 상세', detail, DETAIL_CSS))

# ───────────────────────── A4 엑셀 받기 ─────────────────────────
EXPORT_CSS = '''
.ex { display: grid; grid-template-columns: 236px 1fr; gap: 16px; margin-top: 16px; align-items: start; }
.xl { border: 1px solid var(--blue-200); border-radius: var(--radius-control); background: var(--white); overflow: auto; height: calc(100vh - 176px); }
.xls thead, .xls tr:nth-child(4), .xls tr:nth-child(5) { position: sticky; }
.xl-top { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border-bottom: 1px solid var(--blue-200); background: var(--surface-soft); font: 500 13px/18px var(--font); color: var(--text-muted); }
.xl-top b { color: var(--text-title); font-weight: 600; }
table.xls { width: 100%; border-collapse: collapse; font: 400 13px/18px var(--font); color: var(--text-body); }
.xls th, .xls td { border: 1px solid var(--blue-200); padding: 5px 8px; height: 32px; white-space: nowrap; }
.xls .rh { width: 28px; background: var(--surface-soft); color: var(--text-muted); text-align: center; font-size: 12px; }
.xls .ttl td { font: 650 16px/22px var(--font); color: var(--text-title); text-align: center; height: 40px; }
.xls th { background: var(--blue-100); color: var(--text-title); font-weight: 600; text-align: center; }
.xls .r { text-align: right; font-variant-numeric: tabular-nums; }
.xls .meta td { font-size: 13px; }
.xls .sum td { background: var(--surface-soft); font-weight: 600; }
.ex-note { font: 500 13px/18px var(--font); color: var(--text-muted); }
'''
sheets = [('K5', '12가3456', 9, ''), ('카니발', '34나5678', 6, '<span class="warn-t">확인 대기 1</span>'),
          ('아이오닉 5', '56다7890', 4, '<span class="danger-t">지연</span>'), ('쏘나타', '78라9012', 7, '<span class="warn-t">확인 대기 1</span>'),
          ('아반떼', '07허1207', 5, '<span class="warn-t">확인 대기 1</span>'), ('쏘나타', '08허1208', 8, '<span class="warn-t">확인 대기 1</span>'),
          ('카니발', '09허1209', 3, '운행 중'), ('스타리아', '10허1210', 2, '<span class="danger-t">지연</span>'),
          ('그랜저', '11허1211', 0, '<span class="muted">운행 없음</span>'), ('레이', '12허1212', 11, '<span class="warn-t">확인 대기 1</span>')]
srows = ''.join(f'<tr class="{"sel" if p == "34나5678" else ""}"><td class="k">{m}<small>{p}</small></td><td class="r">{n}</td><td>{s}</td></tr>' for m, p, n, s in sheets)
xl_data = [('12/02', '09:10', '12/02', '11:40', '영업1팀', '한서진', 39820, 39866, '수원 센터', '', ''),
           ('12/04', '13:00', '12/04', '17:30', '연구소', '김지호', 39866, 39958, '오창 공장', '', ''),
           ('12/09', '08:30', '12/09', '10:00', '영업2팀', '정하은', 39958, 39990, '용인 시청', '', ''),
           ('12/15', '10:00', '12/15', '12:10', '연구소', '김지호', 40033, 40064, '판교 고객사', '30.1 / 51,200', '법인'),
           ('12/18', '12:00', '12/18', '13:30', '품질팀', '최도윤', 40050, 40064, '수원 센터', '32.4 / 55,000', '법인'),
           ('12/21', '08:00', '12/21', '09:40', '영업1팀', '한서진', 40064, 40110, '수원 센터', '', '')]
xr = ''.join(f'<tr><td class="rh">{i + 6}</td><td>{a}</td><td>{b}</td><td>{c}</td><td>{d}</td><td>{e}</td><td>{f}</td>'
             f'<td class="r">{g:,}</td><td class="r">{h:,}</td><td class="r">{h - g:,}</td><td>{j}</td><td class="r">{k}</td><td>{l}</td></tr>'
             for i, (a, b, c, d, e, f, g, h, j, k, l) in enumerate(xl_data))
xls = f'''<div class="xl">
<table class="xls"><tbody>
<tr class="ttl"><td class="rh">1</td><td colspan="12">법인차량 운행기록부</td></tr>
<tr class="meta"><td class="rh">2</td><td colspan="2">기간</td><td colspan="4">2026.12.01 ~ 2026.12.31</td><td colspan="2">차종</td><td colspan="4">카니발</td></tr>
<tr class="meta"><td class="rh">3</td><td colspan="2">회사</td><td colspan="4">(주)가나다</td><td colspan="2">자동차등록번호</td><td colspan="4">34나5678</td></tr>
<tr><td class="rh">4</td><th colspan="4">운행 시간</th><th colspan="2">사용자</th><th colspan="4">운행 내역</th><th colspan="2">주유</th></tr>
<tr><td class="rh">5</td><th>출발 날짜</th><th>출발 시간</th><th>도착 날짜</th><th>도착 시간</th><th>부서</th><th>성명</th><th>주행 전(km)</th><th>주행 후(km)</th><th>주행거리(km)</th><th>목적지</th><th>L / 금액</th><th>카드사용</th></tr>
{xr}
<tr class="sum"><td class="rh">12</td><td colspan="8">합계</td><td class="r">261</td><td></td><td class="r">62.5 / 106,200</td><td></td></tr>
<tr class="empty"><td class="rh">13</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">14</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">15</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">16</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">17</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">18</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">19</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">20</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">21</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">22</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">23</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">24</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">25</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">26</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">27</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">28</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">29</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">30</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">31</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">32</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">33</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">34</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">35</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">36</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">37</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">38</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr><tr class="empty"><td class="rh">39</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr></tbody></table></div>'''
EXPORT_CSS += '''
.sheetpick { position: relative; }
.sheetpick .field { font-weight: 600; color: var(--text-title); min-width: 230px; justify-content: space-between; }
.sheetpick .field small { font-weight: 500; color: var(--warning-fg); margin-left: 8px; }
.dd { position: absolute; z-index: 5; top: 42px; left: 0; width: 360px; border: 1px solid var(--blue-300); border-radius: var(--radius-control); background: var(--white); box-shadow: var(--modal-shadow); overflow: hidden; }
.dd table.grid { border: 0; }
.dd tr.sel td { background: var(--table-selected); }
.xl-top { justify-content: space-between; }
'''
cur = '<span class="field"><span><span class="vm">카니발</span><span class="vp">34나5678</span></span>' + ic('chevron-down', 16) + '</span>'
dd = (f'<div class="dd"><table class="grid"><thead><tr><th>차량</th><th class="r">건수</th><th>상태</th></tr></thead><tbody>{srows}</tbody></table></div>')


def export_page(open_dd):
    pick = f'<span class="sheetpick">{cur}{dd if open_dd else ""}</span>'
    nav = f'<span class="period"><span class="mon"><i>{ic("chevron-left", 16)}</i><span style="font-weight:500">2 / 10</span><i>{ic("chevron-right", 16)}</i></span></span>'
    return (f'<div class="head"><h1>엑셀 받기</h1><div class="act"><button class="btn btn-p">내려받기</button></div></div>'
            f'<div class="bar"><span class="label">양식</span>{sel("법인차량 운행기록부")}<span class="label" style="margin-left:8px">기간</span>{period()}'
            f'<span class="label" style="margin-left:8px">시트</span>{pick}{nav}</div>'
            f'<div style="margin-top:16px">{xls}</div>')


write('a4-export', shell('export', '엑셀 받기', export_page(False), EXPORT_CSS))
write('a4b-export-pick', shell('export', '엑셀 받기 · 차량 고르기', export_page(True), EXPORT_CSS))


# ───────────────────────── A5 차량·정비 ─────────────────────────
VEH = [('K5', '12가3456', '법인', 61634, '12.18(금)', '<span class="danger-t">12.15 지남</span>', '2027.03.02', '<span class="warn-t">임박 1</span> · 기준 없음 2', True),
       ('쏘나타', '78라9012', '법인', 52640, '12.20(일)', '2027.06.11', '<span class="warn-t">12.30</span>', '기준 없음 3', False),
       ('카니발', '34나5678', '법인', 40110, '12.21(월)', '2027.01.20', '2027.04.18', '<span class="danger-t">지남 1</span>', False),
       ('쏘나타', '08허1208', '법인', 30881, '12.21(월)', '2027.02.03', '2027.08.30', '', False),
       ('아이오닉 5', '56다7890', '법인', 23310, '12.19(토)', '2028.05.14', '2027.05.14', '', False),
       ('레이', '12허1212', '법인', 18131, '12.21(월)', '2027.09.09', '2027.09.09', '기준 없음 3', False),
       ('카니발', '09허1209', '법인', 15583, '12.20(일)', '2028.01.10', '2027.01.10', '', False),
       ('스타리아', '10허1210', '법인', 12470, '12.19(토)', '2028.03.22', '2027.03.22', '', False),
       ('아반떼', '07허1207', '법인', 9859, '12.16(수)', '2028.07.01', '2027.07.01', '', False),
       ('그랜저', '11허1211', '법인', 7205, '12.12(토)', '2029.10.05', '2027.10.05', '<span class="muted">정비 중</span>', False)]
vrows = ''.join(f'<tr class="{"sel" if s else ""}"><td class="k">{m}<small>{p}</small></td><td class="r">{km:,}</td><td class="num">{last}</td>'
                f'<td class="num">{insp}</td><td class="num">{ins}</td><td>{cons}</td></tr>' for m, p, g, km, last, insp, ins, cons, s in VEH)
vtable = (f'<div class="grid-wrap"><table class="grid"><thead><tr>{th("차량", sort="x", span=" rowspan=\"2\"")}{th("누적 주행거리(km)", "r", sort="x", span=" rowspan=\"2\"")}'
          f'{th("마지막 운행", sort="x", span=" rowspan=\"2\"")}<th class="grp" colspan="2">법정 만료</th>{th("소모품", span=" rowspan=\"2\"")}</tr>'
          f'<tr>{th("정기검사", sort="u")}{th("의무보험", sort="x")}</tr></thead><tbody>{vrows}</tbody></table></div>')
vpane = f'''<div class="pane"><h2>K5 <small>12가3456</small></h2>
<div class="acts" style="margin-top:10px"><button class="btn btn-s btn-sm">수정</button><button class="btn btn-sm" style="background:var(--danger-button);color:var(--white)">삭제</button></div>
<h3>법정</h3>
<div class="row"><span>정기검사</span><span><span class="num danger-t">2026.12.15 · 6일 지남</span> <button class="btn btn-s btn-sm">검사 기록</button></span></div>
<div class="row"><span>의무보험</span><span><span class="num">2027.03.02 · 71일 남음</span> <button class="btn btn-s btn-sm">갱신 기록</button></span></div>
<h3>소모품</h3>
<table class="grid"><thead><tr><th>항목</th><th class="r">기준</th><th class="r">남은 거리</th><th></th></tr></thead><tbody>
<tr><td>엔진오일</td><td class="r">10,000km</td><td class="r warn-t">820km</td><td class="c"><button class="btn btn-s btn-sm">교체</button></td></tr>
<tr><td>타이어</td><td colspan="2"><button class="btn btn-link btn-sm">기준 입력</button></td><td class="c"><button class="btn btn-s btn-sm">교체</button></td></tr>
<tr><td>브레이크 패드</td><td colspan="2"><button class="btn btn-link btn-sm">기준 입력</button></td><td class="c"><button class="btn btn-s btn-sm">교체</button></td></tr>
</tbody></table>
<h3>정비 이력</h3>
<table class="grid"><thead><tr><th>날짜</th><th>항목</th><th class="r">비용(원)</th></tr></thead><tbody>
<tr><td class="num">2026.08.14</td><td>엔진오일</td><td class="r">89,000</td></tr>
<tr><td class="num">2026.04.02</td><td>와이퍼</td><td class="r">32,000</td></tr>
<tr><td class="num">2025.12.10</td><td>정기검사</td><td class="r">54,000</td></tr></tbody></table>
<p style="margin-top:10px"><a class="btn btn-link" href="#">이 차 정비 이력 전체</a></p></div>'''
veh_head = lambda t: (f'<div class="head"><h1>차량·정비</h1><div class="act"><button class="btn btn-p">'
                      + ('차량 추가' if t == 'car' else '정비 기록') + '</button></div></div>'
                      f'<div class="bar"><span class="tabs"><b class="{"on" if t == "car" else ""}">차량</b><b class="{"on" if t == "log" else ""}">정비 이력</b></span>'
                      + ('' if t == 'car' else period('2026년', '2026.01.01 ~ 2026.12.31') + sel('차량 전체') + sel('항목 전체')) + '</div>')
write('a5-vehicles', shell('vehicles', '차량·정비', veh_head('car') + f'<div class="split">{vtable}{vpane}</div>'))

MLOG = [('2026.12.12', '그랜저', '11허1211', '사고 수리', 7180, 1240000, '현대 블루핸즈 용인점 · 앞 범퍼'),
        ('2026.11.28', '카니발', '34나5678', '타이어', 39410, 680000, '타이어뱅크 수원점 · 4개'),
        ('2026.11.03', '쏘나타', '78라9012', '엔진오일', 50210, 92000, ''),
        ('2026.10.21', '레이', '12허1212', '정기검사', 16420, 38000, '교통안전공단 용인'),
        ('2026.09.30', '스타리아', '10허1210', '엔진오일', 10120, 98000, ''),
        ('2026.08.14', 'K5', '12가3456', '엔진오일', 52454, 89000, ''),
        ('2026.07.07', '아이오닉 5', '56다7890', '타이어', 20110, 720000, ''),
        ('2026.04.02', 'K5', '12가3456', '와이퍼', 47800, 32000, '')]
mrows = ''.join(f'<tr><td class="dt">{a}</td><td class="k">{b}<small>{c}</small></td><td>{d}</td><td class="r">{e:,}</td><td class="r">{f:,}</td><td>{g}</td></tr>'
                for a, b, c, d, e, f, g in MLOG)
mtable = (f'<div class="grid-wrap"><table class="grid"><thead><tr>{th("날짜", "dt", sort="d")}{th("차량", sort="x")}{th("항목", sort="x")}'
          f'{th("누적 주행거리(km)", "r")}{th("비용(원)", "r", sort="x")}{th("정비소 · 메모")}</tr></thead><tbody>{mrows}</tbody>'
          f'<tfoot><tr><td colspan="4">합계 8건</td><td class="r">2,989,000</td><td></td></tr></tfoot></table></div>')
write('a5b-maintenance', shell('vehicles', '차량·정비 · 정비 이력', veh_head('log') + mtable))

# ───────────────────────── A6 통계 ─────────────────────────
ST = [('K5', '12가3456', 61634, 9, 1820, 5, 141.2, 241300, 0), ('쏘나타', '08허1208', 30881, 8, 1460, 4, 118.0, 152200, 49800),
      ('쏘나타', '78라9012', 52640, 7, 960, 3, 72.5, 124000, 0), ('카니발', '09허1209', 15583, 3, 820, 2, 60.3, 103100, 0),
      ('레이', '12허1212', 18131, 11, 410, 5, 22.0, 37600, 0), ('카니발', '34나5678', 40110, 6, 290, 5, 62.5, 106200, 0),
      ('아반떼', '07허1207', 9859, 5, 240, 2, 18.4, 31500, 0), ('아이오닉 5', '56다7890', 23310, 4, 220, 3, 0, 0, 0),
      ('스타리아', '10허1210', 12470, 2, 180, 2, 21.0, 35900, 0), ('그랜저', '11허1211', 7205, 0, 0, 0, 0, 0, 0)]
strows = ''.join(f'<tr class="{"sel" if p == "34나5678" else ""}"><td class="k">{m}<small>{p}</small></td><td class="r">{n}</td><td class="r">{km:,}</td>'
                 f'<td class="r">{u}</td><td class="r">{fl:,.1f}</td><td class="r">{c:,}</td><td class="r">{pv:,}</td></tr>' for m, p, cum, n, km, u, fl, c, pv in ST)
stable = (f'<div class="grid-wrap" style="margin-top:0"><table class="grid"><thead><tr>{th("차량", sort="x", span=" rowspan=\"2\"")}'
          f'<th class="grp" colspan="3">12월 운행</th><th class="grp" colspan="3">주유</th></tr>'
          f'<tr>{th("운행(건)", "r", sort="x")}{th("주행거리(km)", "r", sort="d")}{th("이용자(명)", "r", sort="x")}'
          f'{th("주유량(L)", "r", sort="x")}{th("법인카드(원)", "r", sort="x")}{th("개인카드(원)", "r", sort="x")}</tr></thead>'
          f'<tbody>{strows}</tbody><tfoot><tr><td>합계 10대</td><td class="r">55</td><td class="r">6,400</td><td class="r">총 6명</td>'
          f'<td class="r">515.9</td><td class="r">831,800</td><td class="r">49,800</td></tr></tfoot></table></div>')
spane = '''<div class="pane" style="margin-top:0"><h2>카니발 <small>34나5678</small></h2>
<table class="grid" style="margin-top:12px"><thead><tr><th>이용자</th><th class="r">건</th><th class="r">km</th><th>이용한 날</th></tr></thead><tbody>
<tr><td>한서진 <span class="muted">영업1팀</span></td><td class="r">2</td><td class="r">92</td><td class="num">12.02, 12.21</td></tr>
<tr><td>김지호 <span class="muted">연구소</span></td><td class="r">2</td><td class="r">123</td><td class="num">12.04, 12.15</td></tr>
<tr><td>정하은 <span class="muted">영업2팀</span></td><td class="r">1</td><td class="r">32</td><td class="num">12.09</td></tr>
<tr><td>최도윤 <span class="muted">품질팀</span></td><td class="r">1</td><td class="r">14</td><td class="num">12.18</td></tr>
</tbody></table></div>'''
stats_body = (f'<div class="head"><h1>통계</h1></div><div class="bar"><span class="tabs"><b class="on">차량별</b><b>이용자별</b></span>{period()}'
              f'<span class="sp"></span><span class="tabs"><b class="on">법인</b><b>개인</b></span></div>'
              f'<div class="split" style="margin-top:16px">{stable}{spane}</div>')
write('a6-stats', shell('stats', '통계', stats_body))

# ───────────────────────── A7 운전자 찾기 / A8 설정 (창) ─────────────────────────
who = f'''<div class="dim"><div class="modal"><h2>운전자 찾기 {ic('x', 20)}</h2>
<div class="form" style="grid-template-columns:1fr 1fr 120px;align-items:end">
<label>차량번호<span class="in focus">34나5678</span></label>
<label>일시<span class="in num">2026.12.18 12:40</span></label>
<button class="btn btn-p" style="height:40px">찾기</button></div>
<div class="grid-wrap" style="margin-top:20px"><table class="grid"><tbody>
<tr><td class="muted" style="width:96px">운전자</td><td><b style="color:var(--text-title)">최도윤</b> 품질팀</td></tr>
<tr><td class="muted">차량</td><td><span class="vm">카니발</span><span class="vp">34나5678</span></td></tr>
<tr><td class="muted">운행</td><td class="num">12.18(금) 12:00 ~ 13:30</td></tr>
<tr><td class="muted">경로</td><td>용인 본사 → 수원 센터</td></tr></tbody></table></div>
<div class="foot"><button class="btn btn-s">운행 상세</button></div></div></div>'''
write('a7-who-drove', shell('dispatch', '운전자 찾기', dispatch_head('tt') + timetable(), DISPATCH_CSS, who))

setting = f'''<div class="dim"><div class="modal" style="width:600px"><h2>설정 {ic('x', 20)}</h2>
<div class="form">
<div><p style="font:500 14px/20px var(--font);color:var(--text-title)">출발 사진</p>
<span class="tabs" style="margin-top:8px"><b class="on">항상</b><b>조건부</b><b>최소</b></span>
<p class="help" style="margin-top:6px">매 출발</p></div>
<label>하루 장거리 기준(km)<span class="in" style="width:200px;justify-content:space-between"><span class="num">700</span><span class="muted">km</span></span>
</label>
<label>미입력 알림 기한(일)<span class="in" style="width:200px;justify-content:space-between"><span class="num">3</span><span class="muted">일</span></span>
</label>
<label>km당 정산 단가(원)<span class="in" style="width:200px;justify-content:space-between"><span class="num">190</span><span class="muted">원/km</span></span>
</label></div>
<div class="foot"><button class="btn btn-s">닫기</button><button class="btn btn-p" disabled>저장</button></div></div></div>'''
write('a8-settings', shell('dispatch', '설정', dispatch_head('tt') + timetable(), DISPATCH_CSS, setting))

# ───────────────────────── A9 로그인(PC) ─────────────────────────
login = HEAD.format(t='로그인', css='''
body { display: flex; align-items: flex-start; justify-content: center; min-height: 100vh; padding-top: 120px; }
.lg { width: 400px; }
.lg-brand { display: flex; align-items: center; gap: 10px; }
.lg-brand img { width: 36px; height: 36px; }
.lg-brand b { font: 650 20px/28px var(--font); color: var(--text-title); }
.lg .tabs { display: flex; margin-top: 28px; }
.lg .tabs b { flex: 1; justify-content: center; }
.lg h2 { margin-top: 24px; font: 600 13px/18px var(--font); color: var(--text-muted); }
.lg ul { list-style: none; margin: 8px 0 0; padding: 0; border: 1px solid var(--blue-200); border-radius: var(--radius-control); background: var(--input-bg); overflow: hidden; }
.lg li { display: flex; align-items: center; justify-content: space-between; height: 48px; padding: 0 16px; border-top: 1px solid var(--blue-200); font: 500 16px/24px var(--font); color: var(--text-title); }
.lg li:first-child { border-top: 0; }
.lg li .ic { color: var(--text-muted); }
.lg p.f { margin-top: 20px; font-size: 13px; color: var(--text-muted); }
''') + f'''<div class="lg"><div class="lg-brand"><img src="../../web/public/brand/mark.png" alt="" /><b>법인차량 운행일지</b></div>
<span class="tabs"><b>직원</b><b class="on">관리자</b></span>
<h2>P&amp;C팀</h2><ul><li>박민재{ic('chevron-right', 18)}</li><li>윤가람{ic('chevron-right', 18)}</li></ul>
</div></body></html>'''
write('a9-login', login)
print('ok')
