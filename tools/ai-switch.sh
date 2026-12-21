#!/bin/bash
# 로컬 시연 서버의 AI를 바꾼다: ./tools/ai-switch.sh local | anthropic | mock
# local = 사내 LLM(사내 Wi-Fi 사내 Wi-Fi에서만 연결됨). 키는 .env의 LLM_KEY(커밋 금지).
set -euo pipefail
cd "$(dirname "$0")/.."
P="${1:-}"
case "$P" in local|anthropic|mock) ;; *) echo "사용법: $0 local|anthropic|mock"; exit 1;; esac
[ -f .env ] || { echo ".env가 없습니다"; exit 1; }
if [ "$P" = local ]; then
  grep -q '^LLM_KEY=.\+' .env || { echo ".env에 LLM_KEY가 없습니다"; exit 1; }
  URL=$(grep '^LLM_BASE_URL=' .env | cut -d= -f2- || true); URL=${URL:-http://<사내-LLM-주소>/llm/v1}
  KEY=$(grep '^LLM_KEY=' .env | cut -d= -f2-)
  # 한 번만, 생각 끄고 짧게 물어 연결을 확인한다(안내문 4항: 반복 요청 금지)
  CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$URL/chat/completions" \
    -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
    -d '{"model":"qwen3.5:27b","reasoning_effort":"none","max_tokens":5,"messages":[{"role":"user","content":"1+1="}]}' || echo 000)
  echo "사내 LLM 응답 코드: $CODE"
  [ "$CODE" = 200 ] || { echo "사내 LLM에 연결되지 않습니다. 사내 Wi-Fi Wi-Fi인지 확인하세요. AI 설정은 바꾸지 않았습니다."; exit 1; }
fi
if grep -q '^AI_PROVIDER=' .env; then sed -i.bak "s/^AI_PROVIDER=.*/AI_PROVIDER=$P/" .env && rm -f .env.bak; else echo "AI_PROVIDER=$P" >> .env; fi
docker-compose -p breakserver up -d --force-recreate >/dev/null 2>&1
for i in $(seq 1 30); do curl -s --max-time 3 http://localhost:8080/api/health | grep -q '"status":"ok"' && break; sleep 2; done
curl -s http://localhost:8080/api/health; echo
