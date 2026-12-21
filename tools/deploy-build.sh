#!/usr/bin/env bash
# 배포용 묶음을 만든다: 프론트(web/dist)와 Go 실행 파일을 여기서 빌드하고,
# 서버는 빌드 없이 실행용 이미지(Dockerfile.runtime)만 만든다.
# e2-small(2GB) 서버에서 node·Go를 같이 빌드하다 메모리가 바닥나 서버가 멈춘 일(12/19 13:35) 뒤로 이렇게 바꿨다.
#
#   tools/deploy-build.sh [저장소 폴더] [결과 폴더]
#     기본값: 이 스크립트가 있는 저장소, ${TMPDIR:-/tmp}/break-deploy
#
# go·pnpm이 PATH에 있으면 그대로 쓰고(GitHub Actions), 없으면 Docker로 빌드한다(맥에서 손으로 배포할 때).
# 결과 폴더: app(linux/amd64 실행 파일), web/(프론트 빌드), Dockerfile.runtime, compose.deploy.yaml
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
src="$(cd "${1:-$here/..}" && pwd)"
out="${2:-${TMPDIR:-/tmp}/break-deploy}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"

echo "== 소스: $src"
echo "== 결과: $out"
rm -rf "$out/app" "$out/web"

# 저장소 파일(node_modules, dist 포함)은 건드리지 않도록 작업 사본에서 빌드한다.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/web" "$work/server"
rsync -a --exclude node_modules --exclude dist --exclude .omc "$src/web/" "$work/web/"
rsync -a --exclude .omc "$src/server/" "$work/server/"

# 1) 프론트 빌드. 타입 검사가 깨져도 배포는 되도록 vite build만 다시 돌린다(Dockerfile과 같은 규칙).
build_web='pnpm --dir web install --frozen-lockfile && (pnpm --dir web build || (echo "WARN: tsc failed, building without type check" && pnpm --dir web exec vite build))'
if command -v pnpm >/dev/null 2>&1 && [ -z "${DEPLOY_BUILD_DOCKER:-}" ]; then
  (cd "$work" && bash -c "$build_web")
else
  docker run --rm -v "$work/web:/src/web" -w /src -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    node:22-alpine sh -c "corepack enable && $build_web"
fi
cp -R "$work/web/dist" "$out/web"

# 2) Go 빌드. 픽스처와 프롬프트는 저장소 원본으로 덮어써서 내장한다(Dockerfile 2단계와 같음).
cp "$src"/fixtures/*.json "$work/server/internal/seed/fixtures/"
cp "$src/tools/odo-eval/prompt.txt" "$work/server/internal/ai/prompt.txt"
build_go='CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/app ./cmd/app'
if command -v go >/dev/null 2>&1 && [ -z "${DEPLOY_BUILD_DOCKER:-}" ]; then
  (cd "$work/server" && CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o "$out/app" ./cmd/app)
else
  docker run --rm -v "$work/server:/src" -v "$out:/out" -w /src \
    -v break-go-mod:/go/pkg/mod -v break-go-cache:/root/.cache/go-build \
    golang:1.26-alpine sh -c "$build_go"
fi

# 3) 서버에서 쓸 실행용 이미지·compose 파일
cp "$here/deploy/Dockerfile.runtime" "$out/Dockerfile.runtime"
cp "$here/deploy/compose.deploy.yaml" "$out/compose.deploy.yaml"
printf '%s\n' "${DEPLOY_REV:-$(git -C "$src" rev-parse --short HEAD 2>/dev/null || echo unknown)}" > "$out/REVISION"

echo "== 완료"
ls -la "$out"
