#!/bin/bash
# 목업 HTML을 PNG로 렌더한다.
#   ./mockups/_kit/render.sh mobile mockups/hackathon-driver/01-select.html
#   ./mockups/_kit/render.sh desktop mockups/hackathon-admin/*.html
#   ./mockups/_kit/render.sh both mockups/hackathon-reserve/*.html
# 화면 높이를 바꾸려면: MH=1400 (모바일, 기본 844) / DH=1400 (데스크톱, 기본 900)
# 결과: mockups/out/<폴더>__<파일>__<mobile|desktop>.png
# 헤드리스 크롬은 창 폭을 500px 아래로 못 줄여서, 모바일은 390px iframe에 담아 찍고 잘라낸다.
set -e
MODE="$1"; shift
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
OUT="$ROOT/mockups/out"; mkdir -p "$OUT"; TMP="$(mktemp -d "$OUT/.tmp.XXXXXX")"  # 여러 명이 동시에 그려도 서로 지우지 않게
MH="${MH:-844}"; DH="${DH:-900}"
chrome() { "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=2 \
  --allow-file-access-from-files --virtual-time-budget=2000 "$@" >/dev/null 2>&1; }
name() { echo "$(basename "$(dirname "$1")")__$(basename "$1" .html)__$2.png"; }
for f in "$@"; do
  f="$(cd "$(dirname "$f")" && pwd)/$(basename "$f")"
  if [ "$MODE" = mobile ] || [ "$MODE" = both ]; then
    n="$(name "$f" mobile)"; w="$TMP/$n.html"
    printf '<!doctype html><html><body style="margin:0;background:#fff"><iframe src="file://%s" style="display:block;border:0;width:390px;height:%spx"></iframe></body></html>' "$f" "$MH" > "$w"
    chrome --window-size=800,"$MH" --screenshot="$TMP/$n" "file://$w"
    magick "$TMP/$n" -crop "780x$((MH*2))+0+0" +repage "$OUT/$n"; echo "mockups/out/$n"
  fi
  if [ "$MODE" = desktop ] || [ "$MODE" = both ]; then
    n="$(name "$f" desktop)"
    chrome --window-size=1440,"$DH" --screenshot="$OUT/$n" "file://$f"; echo "mockups/out/$n"
  fi
done
rm -rf "$TMP"
