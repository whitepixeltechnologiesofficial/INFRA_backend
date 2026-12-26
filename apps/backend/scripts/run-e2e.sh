#!/usr/bin/env bash
# Every backend end-to-end test, on a LOCAL throw-away database.
# Needs: Postgres on localhost, and the same env values the backend uses.
#   apps/backend/scripts/run-e2e.sh
set -u
cd "$(dirname "$0")/.."
: "${DATABASE_URL:?set DATABASE_URL to a local database}"
export ALLOW_DESTRUCTIVE_DB=1 BACKGROUND_JOBS=off
fail=0
start() {
  psql -q "$DATABASE_URL" -c 'TRUNCATE rate_limit_counters' >/dev/null
  node --import tsx src/index.ts >/tmp/be-e2e.log 2>&1 &
  pid=$!
  for _ in $(seq 60); do curl -sf "http://localhost:${PORT:-4000}/api/v1/health" >/dev/null && return; sleep 0.5; done
  echo "backend did not start"; cat /tmp/be-e2e.log; exit 1
}
for t in src/verification/reverse-sms-e2e-test.ts src/db/routes-e2e-test.ts src/db/relay-pipeline-e2e-test.ts \
         src/db/message-status-e2e-test.ts src/db/offline-queue-e2e-test.ts src/db/group-fanout-e2e-test.ts \
         src/db/prekeys-e2e-test.ts src/db/x3dh-session-e2e-test.ts src/auth/e2e-test.ts src/auth/integration-test.ts \
         src/auth/legal-gate-test.ts src/db/launch-e2e-test.ts; do
  start
  if npx tsx "$t" >/tmp/e2e.log 2>&1; then echo "PASS  $t"; else echo "FAIL  $t"; tail -40 /tmp/e2e.log; fail=1
    [ -n "${GITHUB_ACTIONS:-}" ] && echo "::error::$t: $(grep -vE '^ *(ok|PASS)' /tmp/e2e.log | tail -12 | cut -c1-300 | tr '\n' '~' | sed 's/~/%0A/g')"
  fi
  kill $pid; wait $pid 2>/dev/null
done
exit $fail
