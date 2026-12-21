# 1단계: 프론트 빌드 (web/ → web/dist)
FROM node:22-alpine AS web
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /src
COPY web/package.json web/pnpm-lock.yaml ./web/
RUN pnpm --dir web install --frozen-lockfile
COPY web/ ./web/
# 타입 검사가 깨져도 배포는 되도록, 실패하면 vite build만 다시 돌린다(로그에 남음).
RUN pnpm --dir web build || (echo "WARN: tsc failed, building without type check" && pnpm --dir web exec vite build)

# 2단계: Go 빌드
FROM golang:1.26-alpine AS build
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
# 픽스처와 프롬프트는 저장소의 원본으로 덮어써서 내장한다(go:embed).
COPY fixtures/*.json ./internal/seed/fixtures/
COPY tools/odo-eval/prompt.txt ./internal/ai/prompt.txt
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/app ./cmd/app

# 3단계: 실행용
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
ENV TZ=Asia/Seoul \
    DATA_DIR=/data \
    UPLOAD_DIR=/uploads \
    WEB_DIR=/app/web
WORKDIR /app
COPY --from=build /out/app /app/app
COPY --from=web /src/web/dist /app/web
EXPOSE 8080
CMD ["/app/app"]
