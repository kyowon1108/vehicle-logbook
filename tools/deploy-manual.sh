#!/usr/bin/env bash
# GitHub Actions 없이 맥에서 바로 서버(dev·prod)에 배포한다. GCP 권한(gcloud 로그인)이 필요하다.
#
#   tools/deploy-manual.sh dev  [git ref, 기본 origin/dev]
#   tools/deploy-manual.sh prod [git ref, 기본 origin/main]
#
# 1) ref를 git archive로 뽑아 tools/deploy-build.sh로 빌드(go·pnpm 없으면 Docker)
# 2) gcloud compute scp로 올리고 서버에서 compose.deploy.yaml로 다시 띄운다(워크플로와 같은 방식, 같은 잠금)
# .env(키)는 건드리지 않는다. 키를 바꾸려면 워크플로를 돌린다.
set -euo pipefail

target="${1:?usage: $0 dev|prod [ref]}"
case "$target" in
  dev)  port=8081; ref="${2:-origin/dev}";  url=https://<dev-배포-주소> ;;
  prod) port=8080; ref="${2:-origin/main}"; url=https://<배포-주소> ;;
  *) echo "dev 또는 prod" >&2; exit 2 ;;
esac
GC=(--zone asia-northeast3-a --project <GCP-프로젝트> --quiet)

here="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$here/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git -C "$repo" fetch -q origin
rev="$(git -C "$repo" rev-parse --short "$ref")"
echo "== $target <- $ref ($rev)"
mkdir -p "$tmp/src"
git -C "$repo" archive "$ref" | tar -x -C "$tmp/src"
DEPLOY_REV="$rev" "$here/deploy-build.sh" "$tmp/src" "$tmp/bundle"

COPYFILE_DISABLE=1 tar --no-xattrs -czf "$tmp/bundle.tgz" -C "$tmp/bundle" . 2>/dev/null \
  || COPYFILE_DISABLE=1 tar -czf "$tmp/bundle.tgz" -C "$tmp/bundle" .
gcloud compute scp "${GC[@]}" "$tmp/bundle.tgz" "break-server:/tmp/break-bundle-$target.tgz"
gcloud compute ssh break-server "${GC[@]}" --command "set -e
  d=/tmp/break-bundle-$target; rm -rf \$d; mkdir \$d; tar -xzf \$d.tgz -C \$d 2>/dev/null
  sudo rsync -a --delete \$d/ /opt/break/$target/app/
  sudo chown -R deploy:docker /opt/break/$target/app
  cd /opt/break/$target/app
  sudo -u deploy flock -w 300 /opt/break/$target/.deploy.lock env \
    APP_ENV=$target APP_PORT=$port \
    DATA_DIR=/opt/break/$target/data UPLOAD_DIR=/opt/break/$target/uploads ENV_FILE=/opt/break/$target/.env \
    docker-compose -p break-$target -f compose.deploy.yaml up -d --build --remove-orphans
  sudo docker image prune -f >/dev/null
  rm -rf \$d \$d.tgz"

for i in $(seq 1 12); do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$url/" || true)
  health=$(curl -s --max-time 10 "$url/api/health" || true)
  echo "try $i: / $code, health $health"
  if [ "$code" = "200" ] && echo "$health" | grep -q '"status":"ok"'; then exit 0; fi
  sleep 5
done
echo "$url 이 응답하지 않습니다." >&2; exit 1
