#!/bin/bash
# 사내 Wi-Fi 노트북에서 띄운 앱을 공개 주소로 내보냅니다.
#   https://<local-배포-주소>  ->  이 노트북의 localhost:${1:-8080}
# GCP 프로젝트 권한과 gcloud 로그인이 필요합니다. Ctrl+C로 끊습니다.
set -e
PORT="${1:-8080}"
echo "https://<local-배포-주소> -> localhost:$PORT (끊으려면 Ctrl+C)"
while true; do
  gcloud compute ssh break-server --zone asia-northeast3-a --project <GCP-프로젝트> --quiet -- \
    -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -R 8082:localhost:"$PORT" || true
  echo "연결이 끊겼습니다. 3초 뒤 다시 연결합니다."; sleep 3
done
