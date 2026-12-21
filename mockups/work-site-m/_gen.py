#!/usr/bin/env python3
"""직원 화면 목업(3차): 모바일 m*.html + 사원용 웹 w*.html. 고칠 때는 이 파일을 고치고 다시 실행한다.
   python3 mockups/work-site-m/_gen.py
   아이콘: _icons.json (node mockups/_kit/icons.mjs 로 꺼낸 Lucide)
   차 그림: web/public/cars/<차종>.jpg (아이오닉 5는 그림이 없어 차종 글자)
   데이터: 관리자 목업(mockups/work-site/build.py)과 같은 차·사람. 지금 = 12.21(월) 10:27,
   이수아 기술지원팀은 카니발 09허1209로 오창 출장 중(12.20(일) 08:00 출발, 12.22(화) 18:00 반납 예정, 출발 15,583km)."""
import json
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
ICONS = json.load(open(os.path.join(HERE, '_icons.json')))

CAR_IMG = {'쏘나타': 'sonata', '카니발': 'carnival', '아반떼': 'avante', 'K5': 'k5', '그랜저': 'grandeur',
           '스타리아': 'staria', '투싼': 'tucson', '레이': 'ray'}


def ic(name, size=20):
    return re.sub(r'width="20" height="20"', f'width="{size}" height="{size}"', ICONS[name], count=1)


def img(kind, size=''):
    cls = 'car-img' + (f' {size}' if size else '')
    if kind not in CAR_IMG:
        return f'<span class="{cls} txt" aria-hidden="true">{kind}</span>'
    return f'<img class="{cls}" src="../../web/public/cars/{CAR_IMG[kind]}.jpg" alt="" />'


def car(kind, plate, extra=''):
    return f'<span class="car"><b>{kind}</b> <span class="plate">{plate}</span>{extra}</span>'


def car_head(kind, plate, size='', extra='', side=''):
    return (f'<div class="car-head">{img(kind, size)}<p class="name">{kind}<span class="plate">{plate}{extra}</span></p>'
            f'{side}</div>')


CHEV = ic('chevron-right', 16).replace('class="ic"', 'class="ic chev"')
HEAD_LINKS = '''    <link rel="stylesheet" href="../../web/node_modules/pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css" />
    <link rel="stylesheet" href="../../web/src/styles/tokens.css" />
    <link rel="stylesheet" href="../../web/src/styles/base.css" />'''


def page(title, body, cls='', after=''):
    return f'''<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>{title}</title>
{HEAD_LINKS}
    <link rel="stylesheet" href="m.css" />
  </head>
  <body>
    <main class="m {cls}">
{body}
    </main>
{after}
  </body>
</html>
'''


def tabbar(active):
    items = [('house', '홈'), ('calendar', '예약'), ('file-text', '내 기록')]
    return '    <nav class="tabbar" aria-label="아래 메뉴">' + ''.join(
        f'<a href="#"{" class=\"on\" aria-current=\"page\"" if l == active else ""}>{ic(i, 24)}<span>{l}</span></a>'
        for i, l in items) + '</nav>'


def appbar(title, step=None, close=False):
    icon, label = (ic('x', 24), '닫기') if close else (ic('chevron-left', 24), '뒤로')
    no = f'<span class="step-no">{step}</span>' if step else ''
    return f'''      <header class="appbar">
        <button type="button" class="icon-btn" aria-label="{label}">{icon}</button>
        <h1>{title}</h1>{no}
      </header>'''


def steps(n, total=3):
    return '      <div class="steps" aria-hidden="true">' + ''.join(
        f'<i{" class=\"on\"" if i < n else ""}></i>' for i in range(total)) + '</div>'


def bar(inner):
    return f'    <div class="bar">{inner}</div>'


def primary(label, disabled=False):
    return f'<button type="button" class="btn btn-primary btn-block"{" disabled" if disabled else ""}>{label}</button>'


def two(sec, pri, even=False):
    return (f'<div class="two{" even" if even else ""}"><button type="button" class="btn btn-sec">{sec}</button>'
            f'<button type="button" class="btn btn-primary">{pri}</button></div>')


def section(title, inner, right='', style=''):
    return f'''      <section class="sec"{f' style="{style}"' if style else ''}>
        <div class="sec-head"><h2>{title}</h2>{right}</div>
{inner}
      </section>'''


def seg(options, on=None):
    return '<div class="seg">' + ''.join(f'<button{" class=\"on\"" if o == on else ""}>{o}</button>' for o in options) + '</div>'


def field(label, inner, hint=''):
    h = f'<p class="hint">{hint}</p>' if hint else ''
    return f'<div class="field"><span class="label">{label}</span>{inner}{h}</div>'


def inp(value, ph=False, focus=False, unit=''):
    cls = 'input' + (' ph' if ph else '') + (' focus' if focus else '')
    u = f'<span class="unit">{unit}</span>' if unit else ''
    return f'<span class="{cls}">{value}{u}</span>'


SELECT = f'<span class="unit">{ic("chevron-down")}</span>'


def home_top():
    return '''      <header class="top">
        <p class="who"><b>이수아</b><span>기술지원팀</span></p>
        <button type="button" class="btn-text muted">나가기</button>
      </header>'''


TODO = f'''        <div class="panel">
          <a class="li" href="#">
            <span class="ic-circle warn">{ic('message-square-text')}</span>
            <div class="li-main"><p class="l1">담당자 요청</p><p class="l2">12.15(화) 쏘나타 · 계기판 사진 다시 올리기</p></div>
            {CHEV}
          </a>
          <a class="li" href="#">
            <span class="ic-circle">{ic('clipboard-list')}</span>
            <div class="li-main"><p class="l1">미입력 기록</p><p class="l2 num">12.15(화) · 12.08(화)</p></div>
            <span class="count">2</span>
            {CHEV}
          </a>
        </div>'''

# (홈에서 뺌. 이번 달 요약은 내 기록 화면 맨 위에만)
MONTH = '''        <div class="panel stat">
          <div><p class="fact-k">끝난 운행</p><p class="fact-v">3건</p></div>
          <div><p class="fact-k">주행거리</p><p class="fact-v">839km</p></div>
        </div>'''
MASCOT = '<img class="mascot" src="../../web/public/mascot/home.png" alt="" />'


# ---------- M0 로그인 ----------
def m0():
    teams = [('영업1팀', '한서진'), ('영업2팀', '정하은'), ('기술지원팀', '이수아'), ('품질팀', '최도윤'),
             ('연구소', '김지호'), ('P&amp;C팀', '박민재')]
    blocks = [f'      <h2 class="team">{t}</h2>\n      <div class="panel"><a class="li" href="#"><span class="name li-main">{n}</span>{CHEV}</a></div>'
              for t, n in teams]
    body = f'''      <h1 class="app-name">법인차량 운행일지</h1>
      <div class="seg" role="tablist"><button class="on" role="tab" aria-selected="true">직원</button><button role="tab">관리자</button></div>
      <label class="input ph" style="margin-top:12px">{ic('search')}<span>이름</span></label>
''' + '\n'.join(blocks)
    return page('M0 로그인', body)


# ---------- M1 홈 ----------
NEXT_RSV = f'''        <div class="panel">
          <a class="li" href="#">
            {img('아이오닉 5')}
            <div class="li-main">
              <p class="l1 num">12.23(수) 09:00~12:00</p>
              <p class="l2">{car('아이오닉 5', '56다7890')} · 판교 고객사</p>
              <p class="todo">최도윤님 미반납</p>
            </div>
            {CHEV}
          </a>
        </div>'''


def m1():
    body = home_top() + f'''
      <div class="lead"><h1><em>카니발</em>로 오창 공장 출장 중입니다</h1>{MASCOT}</div>
      <section class="panel trip-card">
        {car_head('카니발', '09허1209', 'lg')}
        <div class="facts">
          <div><p class="fact-k">출발</p><p class="fact-v">12.20(일) 08:00</p></div>
          <div><p class="fact-k">반납 예정</p><p class="fact-v">12.22(화) 18:00</p></div>
        </div>
        <button type="button" class="btn btn-primary btn-block" style="margin-top:16px">도착 기록하기</button>
      </section>
''' + section('할 일', TODO) + '\n' + section('다음 예약', NEXT_RSV)
    return page('M1 홈 · 운행 중', body, 'has-tab', tabbar('홈'))


def m1b():
    # 출발 전(12.20(일) 07:50). 예약한 차가 있으면 [운행 시작] → 바로 출발 사진(M3)
    body = home_top() + f'''
      <div class="lead"><h1><em>카니발</em> 출발 대기 중입니다</h1>{MASCOT}</div>
      <section class="panel trip-card">
        {car_head('카니발', '09허1209', 'lg')}
        <div class="facts">
          <div><p class="fact-k">예약</p><p class="fact-v">12.20(일) 08:00</p></div>
          <div><p class="fact-k">반납 예정</p><p class="fact-v">12.22(화) 18:00</p></div>
        </div>
        <p class="l3" style="margin-top:8px">목적지 오창 공장</p>
        <button type="button" class="btn btn-primary btn-block" style="margin-top:16px">운행 시작</button>
      </section>
''' + section('할 일', TODO)
    return page('M1 홈 · 출발 전', body, 'has-tab', tabbar('홈'))


# ---------- M2 차 선택 (예약이 없을 때, 또는 "다른 차 타기") ----------
def m2():
    def row(kind, plate, sub='', why='', sel=False):
        off = bool(why)
        cls = 'li' + (' sel' if sel else '') + (' off' if off else '')
        radio = '' if off else f'<span class="radio{" on" if sel else ""}"></span>'
        subp = f'<p class="l3 num">{sub}</p>' if sub else ''
        whyp = f'<p class="why">{why}</p>' if why else ''
        return f'''          <div class="{cls}" role="radio" aria-checked="{'true' if sel else 'false'}"{' aria-disabled="true"' if off else ''}>
            {radio}{img(kind)}
            <div class="li-main"><p class="l1">{car(kind, plate)}</p>{subp}{whyp}</div>
          </div>'''
    body = appbar('차 선택') + f'''
      <p class="group-k" style="margin-top:4px">예약한 차</p>
      <div class="panel">
{row('카니발', '09허1209', '12.20(일) 08:00 ~ 12.22(화) 18:00', sel=True)}
      </div>
      <p class="group-k">탈 수 있는 차</p>
      <div class="panel">
{row('카니발', '34나5678')}
{row('쏘나타', '78라9012')}
{row('아반떼', '07허1207')}
{row('쏘나타', '08허1208')}
{row('레이', '12허1212')}
      </div>
      <p class="group-k">탈 수 없는 차</p>
      <div class="panel">
{row('아이오닉 5', '56다7890', why='운행 중 최도윤님')}
{row('스타리아', '10허1210', why='운행 중 김지호님')}
{row('그랜저', '11허1211', why='정비 중')}
{row('K5', '12가3456', why='검사 만료')}
      </div>
      <p class="group-k">개인차량</p>
      <div class="panel">
{row('투싼', '23러4567')}
        <div class="li"><button type="button" class="add-link" style="margin:0">{ic('plus')}개인차량 등록</button></div>
      </div>'''
    return page('M2 차 선택', body, 'has-bar', bar(primary('다음')))


# ---------- 계기판(출발·도착 공통): 촬영 버튼은 사진 상자 밖, 아래 버튼 영역에 ----------
def dash(value, help_html='', side=''):
    return f'''      {car_head('카니발', '09허1209', side=side)}
      <p class="k" style="margin-top:16px;color:var(--text-muted);font:500 15px/22px var(--font)">누적 주행거리</p>
      <div class="photo" style="margin-top:8px">
        계기판 사진
        <button type="button" class="icon-btn rot" aria-label="사진 돌리기">{ic('rotate-cw')}</button>
      </div>
      <div class="reading" style="margin-top:12px">
        <div class="row">
          <p class="big">{value}<small>km</small></p>
          <button type="button" class="btn btn-sec btn-sm">수정</button>
        </div>
        {help_html}
      </div>'''


OTHER_CAR = '<a class="btn-text side-link" href="#">다른 차 타기</a>'


def m3():
    return page('M3 출발', appbar('출발') + '\n' + dash('15,583', side=OTHER_CAR), 'has-bar',
                bar(two('다시 찍기', '출발')))


def m3b():
    help_html = '<p class="help warn">앞 운행 도착 15,583km보다 <b>55km</b> 많습니다</p>'
    sheet = '''    <div class="dim"></div>
    <div class="sheet" role="dialog" aria-labelledby="t">
      <div class="grip"></div>
      <h2 id="t">15,638km로 출발하시겠습니까?</h2>
      <p class="body num">앞 운행 도착 15,583km</p>
      <div class="acts">
        <button type="button" class="btn btn-sec">수정</button>
        <button type="button" class="btn btn-primary">출발</button>
      </div>
    </div>'''
    return page('M3 출발 · 앞 운행과 차이', appbar('출발') + '\n' + dash('15,638', help_html, side=OTHER_CAR), 'has-bar',
                bar(two('다시 찍기', '출발')) + '\n' + sheet)


# ---------- M4 운행 중 ----------
def m4():
    body = appbar('운행 중') + f'''
      <section class="panel trip-card" style="margin-top:4px">
        {car_head('카니발', '09허1209', 'lg')}
        <div class="facts">
          <div><p class="fact-k">출발</p><p class="fact-v">12.20(일) 08:00</p></div>
          <div><p class="fact-k">반납 예정</p><p class="fact-v">12.22(화) 18:00</p></div>
        </div>
        <p class="l3 num" style="margin-top:8px">15,583km · 용인 본사 → 오창 공장</p>
      </section>
      <p class="group-k">운행 중 추가</p>
      <div class="panel">
        <a class="li" href="#"><span class="ic-circle">{ic('map-pin')}</span><div class="li-main"><p class="l1">경유지 추가</p></div>{CHEV}</a>
        <a class="li" href="#"><span class="ic-circle">{ic('fuel')}</span><div class="li-main"><p class="l1">주유 영수증 추가</p></div>{CHEV}</a>
      </div>
      <div style="margin-top:24px;text-align:center">
        <button type="button" class="btn-text muted">운행 취소</button>
      </div>'''
    return page('M4 운행 중', body, 'has-bar', bar(primary('도착 기록하기')))


# ---------- M5 도착: 1 사진 → 2 어디 → 3 주유 → 완료 ----------
def m5_1():
    body = appbar('도착', '1/3', close=True) + '\n' + steps(1) + '\n' + dash(
        '15,846', '<p class="help num">출발 15,583km · 이번 263km</p>')
    return page('M5-1 도착 · 사진', body, 'has-bar', bar(two('다시 찍기', '다음')))


def where_fields(start='용인 본사', dest='오창 공장', via=True, purpose='오창 출장', project='오창 2공장 설비 점검'):
    vias = (f'<div class="via">{inp("청주 협력사")}<button type="button" class="icon-btn" aria-label="경유지 지우기" '
            f'style="color:var(--text-muted)">{ic("x")}</button></div>') if via else ''
    return f'''        {field('출발지', inp(start))}
        {field('도착지', inp(dest))}
        {field('경유지', vias + f'<button type="button" class="add-link">{ic("plus")}경유지 추가</button>')}
        {field('사용 구분', seg(['일반업무', '출퇴근'], '일반업무'))}
        {field('방문 목적', inp(purpose))}
        {field('프로젝트', f'<span class="input">{project}{SELECT}</span>')}'''


def m5_2():
    body = appbar('도착', '2/3') + '\n' + steps(2) + f'''
      <p class="q">어디 다녀왔나요?</p>
      <div style="margin-top:16px">
{where_fields()}
      </div>'''
    return page('M5-2 도착 · 어디', body, 'has-bar', bar(two('나중에 입력', '다음')))


def question(icon, q):
    return f'''      <div class="q-center">
        <span class="ic-circle xl">{ic(icon, 32)}</span>
        <p class="q">{q}</p>
      </div>'''


def m5_3():
    body = appbar('도착', '3/3') + '\n' + steps(3) + '\n' + question('fuel', '주유했나요?')
    return page('M5-3 도착 · 주유', body, 'has-bar', bar(two('주유 안 함', '영수증 추가', even=True)))


def m5_3a():
    sheet = f'''    <div class="dim"></div>
    <div class="sheet" role="dialog" aria-labelledby="t">
      <div class="grip"></div>
      <h2 id="t">영수증 추가</h2>
      <div style="display:grid;gap:8px;margin-top:16px">
        <button type="button" class="btn btn-sec btn-block">{ic('camera')}사진 찍기</button>
        <button type="button" class="btn btn-sec btn-block">{ic('images')}앨범에서 고르기(여러 장)</button>
        <button type="button" class="btn-text" style="justify-self:center">직접 입력</button>
      </div>
    </div>'''
    body = appbar('도착', '3/3') + '\n' + steps(3) + '\n' + question('fuel', '주유했나요?')
    return page('M5-3a 도착 · 영수증 고르기', body, 'has-bar', bar(two('주유 안 함', '영수증 추가', even=True)) + '\n' + sheet)


def m5_3b():
    body = appbar('도착', '3/3') + '\n' + steps(3) + f'''
      <p class="q-sub num">영수증 1/2</p>
      <p class="q">읽은 값이 맞나요?</p>
      <div class="rcp-one" style="margin-top:16px">
        <div class="rcp-photo">영수증 사진</div>
        <div class="fields">
          {field('주유량', inp('42.6', unit='L'))}
          {field('금액', inp('76,700', unit='원'))}
        </div>
      </div>
      <div style="margin-top:16px">{field('카드', seg(['법인카드', '개인카드'], '법인카드'))}</div>
      <div style="margin-top:16px;text-align:center"><button type="button" class="btn-text muted">삭제</button></div>'''
    return page('M5-3b 도착 · 영수증 확인', body, 'has-bar', bar(primary('다음 영수증')))


def m5_3c():
    rows = [('42.6L · 76,700원', '법인카드'), ('31.2L · 56,000원', '개인카드')]
    lis = ''.join(f'''
          <div class="li">
            <span class="ic-circle">{ic('receipt')}</span>
            <div class="li-main"><p class="l1 num">{a}</p><p class="l3">{b}</p></div>
            <button type="button" class="btn-text">수정</button>
          </div>''' for a, b in rows)
    body = appbar('도착', '3/3') + '\n' + steps(3) + f'''
      <p class="q">주유 영수증 2장</p>
      <p class="q-sub num">합계 73.8L · 132,700원</p>
      <div class="panel" style="margin-top:16px">{lis}
      </div>
      <button type="button" class="btn btn-sec btn-block" style="margin-top:12px">{ic('plus')}한 장 더</button>'''
    return page('M5-3c 도착 · 영수증 모음', body, 'has-bar', bar(primary('도착 완료')))


def summary(rows):
    return '<div class="panel">' + ''.join(
        f'<div class="sum-row"><span class="k">{k}</span><span class="v">{v}</span></div>' for k, v in rows) + '</div>'


def m5_4():
    rows = [('차량', car('카니발', '09허1209')), ('일시', '12.20(일) 08:00 ~ 12.22(화) 17:40'),
            ('주행거리', '263km <span class="l3">15,583→15,846</span>'), ('경로', '용인 본사 → 청주 협력사 → 오창 공장'),
            ('사용 구분', '일반업무'), ('방문 목적', '오창 출장'), ('프로젝트', '오창 2공장 설비 점검'), ('주유', '2건 · 132,700원')]
    body = appbar('도착', close=True) + f'''
      <div class="q-center" style="margin-top:8px">
        <span class="ic-circle xl ok">{ic('check', 36)}</span>
        <p class="q">도착 기록 완료</p>
      </div>
      <div style="margin-top:24px">{summary(rows)}</div>'''
    return page('M5-4 도착 · 완료', body, 'has-bar', bar(primary('홈으로')))


# ---------- M6 미입력 기록(한 건씩) ----------
def tidy(n, kind, plate, rows, fields, btn):
    rws = ''.join(f'<div class="r"><span class="k">{k}</span><span class="v">{v}</span></div>' for k, v in rows)
    body = appbar('미입력 기록', f'{n}/2') + '\n' + steps(n, 2) + f'''
      <p class="q-sub">미입력 2건 중 {n}</p>
      <section class="panel fold" style="margin-top:8px">
        {car_head(kind, plate)}
        <div class="rows">{rws}</div>
        <button type="button" class="btn-text" style="margin:4px 0 -8px -8px">다른 칸 수정</button>
      </section>
      <div style="margin-top:20px">
{fields}
      </div>'''
    return page(f'M6 미입력 기록 {n}/2', body, 'has-bar', bar(primary(btn)))


def m6_1():
    rows = [('일시', '12.15(화) 07:30~19:50'), ('주행', '759km'), ('경로', '용인 본사 → 부산 고객사')]
    fields = f'''        {field('방문 목적', inp('방문 목적', ph=True, focus=True))}
        {field('프로젝트', f'<span class="input ph">프로젝트 선택{SELECT}</span>')}'''
    return tidy(1, '쏘나타', '08허1208', rows, fields, '저장하고 다음')


def m6_2():
    rows = [('일시', '12.08(화) 09:00~11:40'), ('주행', '58km'), ('방문 목적', '협력사 방문')]
    fields = f'''        {field('출발지', inp('용인 본사'))}
        {field('도착지', inp('도착지', ph=True, focus=True))}'''
    return tidy(2, '아반떼', '07허1207', rows, fields, '저장')


# ---------- M7 내 기록 ----------
def month_nav():
    return f'''      <div class="month" style="margin-top:8px">
        <button type="button" class="icon-btn" aria-label="지난달">{ic('chevron-left')}</button>
        <button type="button" class="label">2026년 12월</button>
        <button type="button" class="icon-btn" aria-label="다음 달" disabled style="color:var(--blue-200)">{ic('chevron-right')}</button>
      </div>'''


def day_groups(days):
    out = []
    for day, kind, plate, t, route, val, todo, muted in days:
        todo_html = f'<p class="todo">{todo}</p>' if todo else ''
        out.append(f'''      <h2 class="day">{day}</h2>
      <div class="panel">
          <a class="li" href="#">
            {img(kind)}
            <div class="li-main">
              <p class="l1 num">{t}</p>
              <p class="l2">{car(kind, plate)}</p>
              <p class="l3">{route}</p>
              {todo_html}
            </div>
            <span class="li-val{' muted' if muted else ''}">{val}</span>
          </a>
      </div>''')
    return '\n'.join(out)


def my_head(tab):
    return '      <h1 class="title">내 기록</h1>\n' + \
        f'      <div class="seg" role="tablist"><button{" class=\"on\"" if tab == "법인" else ""} role="tab">법인</button><button{" class=\"on\"" if tab == "개인" else ""} role="tab">개인</button></div>\n' + \
        month_nav()


def m7():
    days = [
        ('12월 20일 일요일', '카니발', '09허1209', '08:00~', '용인 본사 → 오창 공장', '운행 중', '', True),
        ('12월 15일 화요일', '쏘나타', '08허1208', '07:30~19:50', '용인 본사 → 부산 고객사', '759km', '방문 목적 미입력', False),
        ('12월 8일 화요일', '아반떼', '07허1207', '09:00~11:40', '용인 본사 → <span class="miss">도착지 없음</span>', '58km', '도착지 미입력', False),
        ('12월 3일 목요일', '레이', '12허1212', '14:00~16:10', '용인 본사 → 용인 시청', '22km', '', False),
    ]
    body = my_head('법인') + '''
      <div class="panel stat" style="margin-top:8px">
        <div><p class="fact-k">끝난 운행</p><p class="fact-v">3건</p></div>
        <div><p class="fact-k">주행거리</p><p class="fact-v">839km</p></div>
        <div><p class="fact-k">미입력</p><p class="fact-v">2건</p></div>
      </div>
''' + day_groups(days)
    return page('M7 내 기록 · 법인', body, 'has-tab', tabbar('내 기록'))


def m7b():
    # 개인차량: 유류비 = 주행거리 × 190원(관리자 설정 km당 정산 단가)
    days = [
        ('12월 11일 금요일', '투싼', '23러4567', '13:00~17:30 · 96km', '용인 본사 → 평택 고객사', '25,840원', '', False),
        ('12월 4일 금요일', '투싼', '23러4567', '09:00~12:00 · 42km', '용인 본사 → 수원 등기소', '9,980원', '', False),
    ]
    body = my_head('개인') + f'''
      <div class="panel stat" style="margin-top:8px">
        <div><p class="fact-k">운행</p><p class="fact-v">2건</p></div>
        <div><p class="fact-k">주행거리</p><p class="fact-v">138km</p></div>
        <div><p class="fact-k">정산 금액</p><p class="fact-v">35,820원</p></div>
      </div>
      <button type="button" class="btn btn-sec btn-block" style="margin-top:12px">{ic('download')}정산서 받기</button>
''' + day_groups(days)
    return page('M7 내 기록 · 개인', body, 'has-tab', tabbar('내 기록'))


# ---------- M8 예약 ----------
def rsv_row(kind, plate, when, dest, note='', acts=True, badge=''):
    note_html = f'<p class="todo">{note}</p>' if note else ''
    act_html = ('<div class="chip-row"><button type="button" class="btn-text">변경</button>'
                '<button type="button" class="btn-text muted">취소</button></div>') if acts else ''
    return f'''          <div class="li">
            {img(kind)}
            <div class="li-main">
              <p class="l1 num">{when}</p>
              <p class="l2">{car(kind, plate)} · {dest}</p>
              {note_html}{act_html}
            </div>
            {badge}
          </div>'''


def m8():
    upcoming = f'''        <div class="panel">
{rsv_row('아이오닉 5', '56다7890', '12.23(수) 09:00~12:00', '판교 고객사', '최도윤님 미반납')}
{rsv_row('쏘나타', '78라9012', '12.28(월) 13:00~17:00', '평택 고객사')}
        </div>
        <button type="button" class="btn btn-primary btn-block" style="margin-top:16px">{ic('plus')}새 예약</button>'''
    past = f'''        <div class="panel">
{rsv_row('쏘나타', '08허1208', '12.15(화) 07:30~19:30', '부산 고객사', acts=False)}
{rsv_row('그랜저', '11허1211', '12.14(월) 14:00~15:00', '수원 센터', acts=False, badge='<span class="badge neutral">취소</span>')}
{rsv_row('레이', '12허1212', '12.03(목) 14:00~16:00', '용인 시청', acts=False)}
        </div>'''
    month = f'''<div class="month compact">
          <button type="button" class="icon-btn" aria-label="지난달">{ic('chevron-left')}</button>
          <button type="button" class="label">12월</button>
          <button type="button" class="icon-btn" aria-label="다음 달" disabled style="color:var(--blue-200)">{ic('chevron-right')}</button>
        </div>'''
    body = '      <h1 class="title">예약</h1>\n' + section('다가오는 예약', upcoming, style='margin-top:4px') + '\n' + \
        section('지난 예약', past, month)
    return page('M8 예약', body, 'has-tab', tabbar('예약'))


# 12.24(목) 13:00~17:00에 쓸 수 있는 차 / 못 쓰는 차
AVAIL = [('카니발', '34나5678'), ('쏘나타', '78라9012'), ('아반떼', '07허1207'), ('쏘나타', '08허1208'), ('레이', '12허1212')]
UNAVAIL = [('아이오닉 5', '56다7890', '운행 중 최도윤님'), ('스타리아', '10허1210', '운행 중 김지호님'),
           ('카니발', '09허1209', '다른 예약 있음 · 정하은님'), ('그랜저', '11허1211', '정비 중'),
           ('K5', '12가3456', '검사 만료')]


def m8b():
    def row(kind, plate, sel=False, why=''):
        cls = 'li' + (' sel' if sel else '') + (' off' if why else '')
        radio = '' if why else f'<span class="radio{" on" if sel else ""}"></span>'
        whyp = f'<p class="why">{why}</p>' if why else ''
        return f'''          <div class="{cls}" role="radio" aria-checked="{'true' if sel else 'false'}"{' aria-disabled="true"' if why else ''}>
            {radio}{img(kind)}
            <div class="li-main"><p class="l1">{car(kind, plate)}</p>{whyp}</div>
          </div>'''
    avail = '\n'.join(row(k, p, sel=(p == '78라9012')) for k, p in AVAIL)
    unavail = '\n'.join(row(k, p, why=w) for k, p, w in UNAVAIL)
    body = appbar('새 예약') + f'''
      <div style="margin-top:8px">
        {field('날짜', inp('2026-12-24'))}
        {field('시간', f'<div class="pair">{inp("13:00")}<span>~</span>{inp("17:00")}</div>')}
      </div>
      <p class="group-k">쓸 수 있는 차</p>
      <div class="panel">
{avail}
      </div>
      <p class="group-k">쓸 수 없는 차</p>
      <div class="panel">
{unavail}
      </div>
      <div style="margin-top:20px">
        {field('목적지', inp('평택 고객사'))}
        {field('방문 목적', inp('고객 미팅'))}
      </div>'''
    return page('M8 새 예약', body, 'has-bar', bar(primary('예약하기')))


# ---------- M9 개인차량 ----------
def m9():
    body = appbar('개인차량 출발') + f'''
      {car_head('투싼', '23러4567', extra=' · 개인')}
      <p class="k" style="margin-top:16px;color:var(--text-muted);font:500 15px/22px var(--font)">누적 주행거리</p>
      <div class="photo blank" style="margin-top:8px">계기판 사진</div>
      <div style="margin-top:16px;text-align:center">
        <a class="btn-text" href="#">자주 가는 구간 선택</a>
      </div>'''
    return page('M9 개인차량 출발', body, 'has-bar', bar(f'<button type="button" class="btn btn-primary btn-block">{ic("camera")}계기판 찍기</button>'))


def m9b():
    body = appbar('도착', '3/3') + '\n' + steps(3) + f'''
      <p class="q">통행료·주차비가 있었나요?</p>
      <div style="margin-top:16px">
        <div class="panel">
          <div class="sum-row"><span class="k">유류비</span><span class="v">18,240원<span class="calc">96km × 190원</span></span></div>
        </div>
      </div>
      <div style="margin-top:16px">
        {field('통행료', inp('4,600', unit='원'))}
        {field('주차비', inp('3,000', unit='원'))}
      </div>
      <div class="panel" style="margin-top:16px">
        <div class="sum-row"><span class="k">합계</span><span class="v" style="font-weight:600">25,840원</span></div>
      </div>'''
    return page('M9b 개인차량 도착 · 경비', body, 'has-bar', bar(primary('도착 완료')))


def m9c():
    body = appbar('개인차량 등록') + f'''
      <div style="margin-top:8px">
        {field('차종', inp('투싼'))}
        {field('차량번호', inp('23러4567', focus=True))}
      </div>'''
    return page('M9c 개인차량 등록', body, 'has-bar', bar(primary('등록')))


# ===================== 사원용 웹(PC 1440): 관리자 목업의 틀(ws.css)을 그대로 쓴다 =====================
def wic(name, size=18):
    return ic(name, size)


def wshell(active, title, body, overlay=''):
    menu = [('home', 'house', '홈'), ('reserve', 'calendar', '예약'), ('my', 'file-text', '내 기록')]
    nav = ''.join(f'<a href="#" class="{"on" if k == active else ""}">{wic(i)}{n}</a>' for k, i, n in menu)
    return f'''<!doctype html><html lang="ko"><head><meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" /><title>{title}</title>
{HEAD_LINKS}
<link rel="stylesheet" href="../work-site/ws.css" />
<style>
.grid td.k .vm {{ width: 78px; }}
.grid tr.fill td {{ height: 36px; }}
.why-w {{ color: var(--warning-fg); }}
.grid td .acts {{ display: inline-flex; gap: 12px; }}
.cars {{ display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }}
.cars .opt {{ display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; border: 1px solid var(--input-border); border-radius: var(--radius-control); background: var(--white); font: 400 14px/20px var(--font); }}
.cars .opt.on {{ border-color: var(--brand); background: var(--table-selected); }}
.cars .opt.off {{ background: var(--blue-100); color: var(--text-muted); }}
.cars .opt .r {{ width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--blue-300); background: var(--white); flex: none; }}
.cars .opt.on .r {{ border: 5px solid var(--brand); }}
.cars .opt small {{ margin-left: auto; font-size: 12px; color: var(--text-muted); }}
.grp-k {{ font: 600 13px/18px var(--font); color: var(--text-muted); margin: 4px 0 -8px; }}
</style></head><body><div class="shell"><aside class="side"><div class="brand"><img src="../../web/public/brand/mark.png" alt="" />
<div><b>법인차량 운행일지</b><span>직원</span></div></div>
<nav class="nav">{nav}</nav><div class="grow"></div>
<div class="me"><span>이수아<small>기술지원팀</small></span><a href="#">로그아웃</a></div></aside>
<main class="main">{body}</main></div>{overlay}</body></html>'''


def wth(label, cls='', span=''):
    c = f' class="{cls}"' if cls else ''
    return f'<th{c}{span}>{label}</th>'


def wcar(kind, plate):
    return f'<td class="k"><span class="vm">{kind}</span><span class="vp">{plate}</span></td>'


def wperiod():
    return (f'<span class="period"><span class="mon"><i>{wic("chevron-left", 16)}</i><span>2026년 12월</span>'
            f'<i>{wic("chevron-right", 16)}</i></span><span class="field num">2026.12.01 ~ 2026.12.31</span></span>')


def wtabs(on):
    return '<span class="tabs">' + ''.join(f'<b class="{"on" if t == on else ""}">{t}</b>' for t in ['법인', '개인']) + '</span>'


def fill(n, cols):
    return ''.join('<tr class="fill">' + '<td></td>' * cols + '</tr>' for _ in range(n))


def w1():
    rows = [
        ('12.20(일) 08:00', '-', '카니발', '09허1209', '15,583', '', '', '용인 본사', '오창 공장', '일반업무', '오창 출장', '', '<span class="st"><i style="background:var(--st-run)"></i>운행 중</span>'),
        ('12.15(화) 07:30', '19:50', '쏘나타', '08허1208', '30,122', '30,881', '759', '용인 본사', '부산 고객사', '일반업무', '', '45.2 / 78,100 개인', '<span class="why-w">방문 목적 미입력</span>'),
        ('12.08(화) 09:00', '11:40', '아반떼', '07허1207', '9,763', '9,821', '58', '용인 본사', '-', '일반업무', '협력사 방문', '', '<span class="why-w">도착지 미입력</span>'),
        ('12.03(목) 14:00', '16:10', '레이', '12허1212', '18,080', '18,102', '22', '용인 본사', '용인 시청', '일반업무', '서류 제출', '', ''),
    ]
    body_rows = ''.join(
        f'<tr><td class="dt">{a}</td><td class="dt">{b}</td>{wcar(c, d)}<td class="r">{e}</td><td class="r">{f}</td>'
        f'<td class="r">{g}</td><td>{h}</td><td>{i}</td><td class="c">{j}</td><td>{k}</td><td class="r">{l}</td><td class="stc">{m}</td></tr>'
        for a, b, c, d, e, f, g, h, i, j, k, l, m in rows)
    head = (f'<thead><tr><th class="grp" colspan="2">운행 시간</th>{wth("차량", span=" rowspan=\"2\"")}'
            f'<th class="grp" colspan="5">운행 내역</th>{wth("사용 구분", "c", " rowspan=\"2\"")}{wth("방문 목적", "", " rowspan=\"2\"")}'
            f'{wth("주유(L / 원)", "r", " rowspan=\"2\"")}{wth("상태", "c", " rowspan=\"2\"")}</tr>'
            f'<tr>{wth("출발 ↓", "dt sorted")}{wth("도착", "dt")}{wth("주행 전(km)", "r")}{wth("주행 후(km)", "r")}'
            f'{wth("주행거리(km)", "r")}{wth("출발지")}{wth("목적지")}</tr></thead>')
    foot = ('<tfoot><tr><td colspan="3">합계 · 끝난 운행 3건</td><td></td><td></td><td class="r">839</td>'
            '<td></td><td></td><td></td><td></td><td class="r">45.2 / 78,100</td><td></td></tr></tfoot>')
    table = (f'<div class="grid-wrap"><table class="grid"><colgroup><col style="width:150px"><col style="width:90px"><col style="width:180px">'
             f'<col style="width:100px"><col style="width:100px"><col style="width:110px"><col><col><col style="width:90px"><col><col style="width:150px"><col style="width:150px"></colgroup>'
             f'{head}<tbody>{body_rows}{fill(9, 12)}</tbody>{foot}</table></div>')
    body = (f'<div class="head"><h1>내 기록</h1></div>'
            f'<div class="bar">{wtabs("법인")}{wperiod()}</div>{table}')
    return wshell('my', '내 기록 · 법인', body)


def w1b():
    rows = [
        ('12.11(금) 13:00', '17:30', '투싼', '23러4567', '용인 본사', '평택 고객사', '96', '18,240', '4,600', '3,000', '25,840'),
        ('12.04(금) 09:00', '12:00', '투싼', '23러4567', '용인 본사', '수원 등기소', '42', '7,980', '', '2,000', '9,980'),
    ]
    body_rows = ''.join(
        f'<tr><td class="dt">{a}</td><td class="dt">{b}</td>{wcar(c, d)}<td>{e}</td><td>{f}</td><td class="r">{g}</td>'
        f'<td class="r">{h}</td><td class="r">{i}</td><td class="r">{j}</td><td class="r">{k}</td></tr>'
        for a, b, c, d, e, f, g, h, i, j, k in rows)
    head = (f'<thead><tr><th class="grp" colspan="2">운행 시간</th>{wth("차량", span=" rowspan=\"2\"")}'
            f'<th class="grp" colspan="3">운행 내역</th><th class="grp" colspan="4">경비(원)</th></tr>'
            f'<tr>{wth("출발 ↓", "dt sorted")}{wth("도착", "dt")}{wth("출발지")}{wth("목적지")}{wth("주행거리(km)", "r")}'
            f'{wth("유류비", "r")}{wth("통행료", "r")}{wth("주차비", "r")}{wth("합계", "r")}</tr></thead>')
    foot = ('<tfoot><tr><td colspan="3">합계 2건</td><td></td><td></td><td class="r">138</td>'
            '<td class="r">26,220</td><td class="r">4,600</td><td class="r">5,000</td><td class="r">35,820</td></tr></tfoot>')
    table = (f'<div class="grid-wrap"><table class="grid"><colgroup><col style="width:150px"><col style="width:90px"><col style="width:180px">'
             f'<col><col><col style="width:120px"><col style="width:120px"><col style="width:120px"><col style="width:120px"><col style="width:130px"></colgroup>'
             f'{head}<tbody>{body_rows}{fill(11, 10)}</tbody>{foot}</table></div>')
    body = (f'<div class="head"><h1>내 기록</h1><div class="act"><button class="btn btn-p">{wic("download", 16)}정산서 받기</button></div></div>'
            f'<div class="bar">{wtabs("개인")}{wperiod()}<span class="sp"></span><span class="muted num">유류비 = 주행거리 × 190원</span></div>{table}')
    return wshell('my', '내 기록 · 개인', body)


def st(k, n):
    return f'<span class="st{" off" if k in ("ret", "off") else ""}"><i style="background:var(--st-{k})"></i>{n}</span>'


def w2_body():
    acts = '<span class="acts"><button class="btn btn-link btn-sm">변경</button><button class="btn btn-link btn-sm" style="color:var(--text-muted)">취소</button></span>'
    rows = [
        (st('plan', '예정'), '12.28(월) 13:00 ~ 17:00', '쏘나타', '78라9012', '평택 고객사', '고객 미팅', '', acts),
        (st('plan', '예정'), '12.23(수) 09:00 ~ 12:00', '아이오닉 5', '56다7890', '판교 고객사', '장비 시연', '<span class="why-w">최도윤님 미반납</span>', acts),
        (st('run', '운행 중'), '12.20(일) 08:00 ~ 12.22(화) 18:00', '카니발', '09허1209', '오창 공장', '오창 출장', '', ''),
        (st('ret', '반납'), '12.15(화) 07:30 ~ 19:30', '쏘나타', '08허1208', '부산 고객사', '고객 방문', '', ''),
        (st('off', '취소'), '12.14(월) 14:00 ~ 15:00', '그랜저', '11허1211', '수원 센터', '부품 수령', '', ''),
        (st('ret', '반납'), '12.03(목) 14:00 ~ 16:00', '레이', '12허1212', '용인 시청', '서류 제출', '', ''),
    ]
    body_rows = ''.join(
        f'<tr><td class="stc">{a}</td><td class="dt">{b}</td>{wcar(c, d)}<td>{e}</td><td>{f}</td><td>{g}</td><td class="c">{h}</td></tr>'
        for a, b, c, d, e, f, g, h in rows)
    head = (f'<thead><tr>{wth("상태", "c")}{wth("일시 ↓", "dt sorted")}{wth("차량")}{wth("목적지")}{wth("방문 목적")}'
            f'{wth("비고")}<th class="c"></th></tr></thead>')
    table = (f'<div class="grid-wrap"><table class="grid"><colgroup><col style="width:110px"><col style="width:300px"><col style="width:200px">'
             f'<col><col><col style="width:200px"><col style="width:120px"></colgroup>{head}<tbody>{body_rows}{fill(12, 7)}</tbody></table></div>')
    return (f'<div class="head"><h1>예약</h1><div class="act"><button class="btn btn-p">{wic("plus", 16)}새 예약</button></div></div>'
            f'<div class="bar">{wperiod()}</div>{table}')


def w2():
    return wshell('reserve', '예약', w2_body())


def w3():
    av = ''.join(f'<span class="opt{" on" if p == "78라9012" else ""}"><span class="r"></span><span class="vm" style="width:auto">{k}</span><span class="vp">{p}</span></span>'
                 for k, p in AVAIL)
    un = ''.join(f'<span class="opt off"><span>{k} <span class="num">{p}</span></span><small>{w}</small></span>' for k, p, w in UNAVAIL)
    modal = f'''<div class="dim" style="padding-top:56px"><div class="modal" style="width:720px"><h2>새 예약 {wic('x', 20)}</h2>
<div class="form">
<div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">
<label>날짜<span class="in num">2026-12-24</span></label><label>시작<span class="in num">13:00</span></label><label>끝<span class="in num">17:00</span></label></div>
<p class="grp-k">쓸 수 있는 차</p><div class="cars">{av}</div>
<p class="grp-k">쓸 수 없는 차</p><div class="cars">{un}</div>
<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
<label>목적지<span class="in">평택 고객사</span></label><label>방문 목적<span class="in">고객 미팅</span></label></div>
</div>
<div class="foot"><button class="btn btn-s">닫기</button><button class="btn btn-p">예약하기</button></div></div></div>'''
    return wshell('reserve', '새 예약', w2_body(), modal)


PLACES = ['용인 본사', '오창 공장', '청주 협력사', '부산 고객사', '판교 고객사', '평택 고객사', '수원 등기소',
          '용인 시청', '수원 센터', '도착지 없음', '오창 2공장 설비 점검', '오창 출장', '협력사 방문', '고객 미팅']


def keep_places(html):
    # 장소 이름은 중간에서 줄을 바꾸지 않는다(360 폭에서 '평택 / 고객사'로 갈라지지 않게)
    i = html.index('<body>')
    head, body = html[:i], html[i:]
    for p in PLACES:
        body = body.replace(p, p.replace(' ', '\u00a0'))
    return head + body


SCREENS = {
    'm0-login': m0, 'm1-home-trip': m1, 'm1b-home-idle': m1b, 'm2-select': m2,
    'm3-start': m3, 'm3b-start-gap': m3b, 'm4-trip': m4,
    'm5-end-1-photo': m5_1, 'm5-end-2-where': m5_2, 'm5-end-3-fuel': m5_3, 'm5-end-3a-pick': m5_3a,
    'm5-end-3b-receipt': m5_3b, 'm5-end-3c-receipts': m5_3c, 'm5-end-4-done': m5_4,
    'm6-tidy-1': m6_1, 'm6-tidy-2': m6_2, 'm7-my': m7, 'm7b-my-personal': m7b,
    'm8-reserve': m8, 'm8b-reserve-new': m8b, 'm9-personal': m9, 'm9b-personal-cost': m9b, 'm9c-personal-register': m9c,
    'w1-my': w1, 'w1b-my-personal': w1b, 'w2-reserve': w2, 'w3-reserve-new': w3,
}

if __name__ == '__main__':
    for name, fn in SCREENS.items():
        html = fn()
        if name.startswith('m'):
            html = keep_places(html)
        with open(os.path.join(HERE, f'{name}.html'), 'w') as f:
            f.write(html)
        print(name)
