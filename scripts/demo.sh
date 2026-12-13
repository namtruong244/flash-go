#!/usr/bin/env bash
# Deliberately loopback-only. No database, secrets, login or cloud resources.
set -euo pipefail
cd "$(dirname "$0")/.."
project=$PWD
[[ -f frontend/node_modules/vite/bin/vite.js ]] || { echo "Run (cd frontend && pnpm install --frozen-lockfile) first." >&2; exit 1; }
command -v go >/dev/null; command -v node >/dev/null; command -v curl >/dev/null
scratch=$(mktemp -d)
server=
web=
cleanup() {
  if [[ -n $web ]]; then kill "$web" 2>/dev/null || true; fi
  if [[ -n $server ]]; then kill "$server" 2>/dev/null || true; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if curl -fsS --connect-timeout 1 --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
  echo "Stop the other local Flash Go API on port 8080 before running the demo." >&2
  exit 1
fi
(cd backend && go build -mod=readonly -o "$scratch/flash-go-demo" ./cmd/server)
env -u DYNAMODB_TABLE -u DYNAMODB_ENDPOINT -u FLASH_GO_LOCAL_DATA \
  FLASH_GO_DEV_AUTH=1 FLASH_GO_DEMO=1 LISTEN_ADDR=127.0.0.1:8080 "$scratch/flash-go-demo" &
server=$!
for i in {1..40}; do
  if curl -fsS --connect-timeout 1 --max-time 1 http://127.0.0.1:8080/v1/demo/status >/dev/null 2>&1; then
    break
  fi
  kill -0 "$server" || exit 1
  sleep 0.25
done
curl -fsS --connect-timeout 1 --max-time 1 http://127.0.0.1:8080/v1/demo/status >/dev/null
cd "$project/frontend"
echo "Open http://127.0.0.1:5173 (no login). Restart to reset the sample data."
VITE_DEMO_MODE=1 VITE_COGNITO_DOMAIN='' VITE_API_BASE_URL=/v1 VITE_EMAIL_OTP=false \
  node node_modules/vite/bin/vite.js --host 127.0.0.1 --strictPort &
web=$!
wait "$web"
