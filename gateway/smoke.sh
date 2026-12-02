#!/usr/bin/env bash
# Proves the edge rules in gateway/kong.yml from outside, through Kong.
# Needs the API on :3001 (cd apps/api && TRUST_INCOMING_TRACE=true pnpm dev:memory) and Kong up (pnpm gateway:up).
set -euo pipefail

KONG=${KONG:-https://localhost:8443}
COURSE=00000000-0000-4000-8000-000000000000 # any id: without a token Node refuses before looking
failures=0
body=$(mktemp)
headers=$(mktemp)
trap 'rm -f "$body" "$headers"' EXIT

check() { # name, expected, actual
  if [[ "$2" == "$3" ]]; then
    echo "PASS $1"
  else
    echo "FAIL $1: expected $2, got $3"
    failures=$((failures + 1))
  fi
}

# curl -k: Kong serves its own self-signed certificate. Prints the status; headers and body go to files.
call() { curl -k -sS -o "$body" -D "$headers" -w '%{http_code}' "$@"; }
header() { grep -i "^$1:" "$headers" | head -1 | cut -d' ' -f2- | tr -d '\r'; }

check "/health is not routed through Kong" 404 "$(call "$KONG/health")"

check "no token answers 401" 401 "$(call "$KONG/v1/courses/$COURSE")"
kong_id=$(header x-request-id)
body_id=$(sed -n 's/.*"requestId":"\([^"]*\)".*/\1/p' "$body")
check "the 401 body's requestId is the x-request-id Kong returned" "$kong_id" "$body_id"
[[ -n "$kong_id" ]] || check "Kong returned an x-request-id" "an id" "none"

# 1 MB and one byte more. Kong refuses it on Content-Length, before Node reads a byte.
check "a body over 1 MB answers 413" 413 "$(head -c 1048577 /dev/zero | tr '\0' 'a' |
  call -X POST -H 'content-type: application/json' --data-binary @- "$KONG/v1/courses")"
# Node also sends HSTS (Helmet), so check it on Kong's own 413, which never reached Node.
check "Kong adds Strict-Transport-Security" "max-age=31536000; includeSubDomains" \
  "$(header strict-transport-security)"

# Last, so its 429s don't spoil the checks above. 60 at once is over the 20 a second limit
# even when the burst straddles a second boundary.
statuses=$(seq 60 | xargs -P 60 -I{} curl -k -s -o /dev/null -w '%{http_code}\n' "$KONG/v1/courses/$COURSE")
check "a burst over 20 a second gets 429" yes "$(grep -q '^429$' <<<"$statuses" && echo yes || echo no)"

if ((failures > 0)); then
  echo "$failures check(s) failed"
  exit 1
fi
echo "all checks passed"
