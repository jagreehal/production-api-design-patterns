#!/usr/bin/env bash
# Proves the production image against a real Postgres: the migration job applies (twice, the
# second a no-op), the server starts with production config, /ready reaches the database, and an
# unauthenticated request gets the 401 Problem Details. Needs Docker. From the repo root:
#   pnpm image:smoke
set -euo pipefail

IMAGE=${IMAGE:-course-catalogue-api:smoke}
NET=course-catalogue-smoke
PORT=${PORT:-3099}
DB=postgres://postgres:smoke@${NET}-pg:5432/course_catalogue
failures=0

cleanup() {
  docker rm -f "${NET}-api" "${NET}-pg" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup

check() { # name, expected, actual
  if [[ "$2" == "$3" ]]; then echo "PASS $1"; else echo "FAIL $1: expected $2, got $3"; failures=$((failures + 1)); fi
}

[[ -n "${SKIP_BUILD:-}" ]] || docker build -q -t "$IMAGE" . >/dev/null

docker network create "$NET" >/dev/null
docker run -d --name "${NET}-pg" --network "$NET" -e POSTGRES_PASSWORD=smoke \
  -e POSTGRES_DB=course_catalogue postgres:17 >/dev/null
for _ in $(seq 1 60); do docker exec "${NET}-pg" pg_isready -U postgres -q && break; sleep 1; done

migrate() { docker run --rm --network "$NET" -e DATABASE_URL="$DB" "$IMAGE" node src/migrate.ts >/dev/null && echo 0 || echo 1; }
check "migrations apply" 0 "$(migrate)"
check "migrations are a no-op the second time" 0 "$(migrate)"

docker run -d --name "${NET}-api" --network "$NET" -p "127.0.0.1:$PORT:3001" -e DATABASE_URL="$DB" \
  -e JWT_SECRET=image-smoke-secret-not-for-production-0123456789 "$IMAGE" >/dev/null
for _ in $(seq 1 60); do curl -sf "localhost:$PORT/ready" >/dev/null && break; sleep 1; done

check "/ready reaches Postgres" 200 "$(curl -s -o /dev/null -w '%{http_code}' "localhost:$PORT/ready")"
check "no token answers 401" 401 "$(curl -s -o /dev/null -w '%{http_code}' "localhost:$PORT/v1/courses")"
check "errors are Problem Details" application/problem+json \
  "$(curl -s -o /dev/null -w '%{content_type}' "localhost:$PORT/v1/courses" | cut -d';' -f1)"
check "runs as a non-root user" node "$(docker exec "${NET}-api" whoami)"

if [[ $failures -gt 0 ]]; then
  docker logs "${NET}-api" 2>&1 | tail -20
  exit 1
fi
