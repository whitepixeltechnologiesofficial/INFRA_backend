# Testing (Team Alpha handover)

## What this part does

How to prove the chat app still works: automatic checks on every PR, end-to-end scripts against a LOCAL database, and the real-phone test. Login is by reverse SMS; there is no OTP.

## How to run it (exact commands)

Quick checks, same as CI, from the repo root:

```
pnpm install
pnpm run lint
pnpm run typecheck
pnpm run test
```

End-to-end scripts (Windows PowerShell):

1. Build an empty local database. It is called `wpt_rebuild_check` and is deleted and rebuilt each time:

```
$env:REBUILD_ADMIN_URL="postgres://postgres:postgres@localhost:5432/postgres"
pnpm --filter @wpt/backend exec node scripts/db-rebuild-check.mjs
```

2. In `apps/backend/.env` set `DATABASE_URL=postgres://postgres:postgres@localhost:5432/wpt_rebuild_check` and `ALLOW_DESTRUCTIVE_DB=1`, and fill in the secrets.
3. Terminal 1: `pnpm --filter @wpt/backend dev`
4. Terminal 2: set the variables from the next section, then run the scripts **one at a time, 65 seconds apart**.

Never point these at Supabase. They create and delete test accounts.

## Environment variables (name — what it is — where the value comes from; NO real values)

Set these in terminal 2 with `$env:NAME="value"`. Each must be the same as in `apps/backend/.env`.

| Name | What it is | Needed by |
|---|---|---|
| `DATABASE_URL` | The LOCAL test database | backend scripts, `admin-e2e` |
| `JWT_SECRET`, `DASHBOARD_JWT_SECRET` | Token signing keys | backend scripts, `admin-e2e` |
| `SMS_GATEWAY_WEBHOOK_SECRET` | Signs the pretend gateway SMS | every script that logs in |
| `GLOBAL_SALT` | Hashes phone numbers | both `contacts-e2e` scripts |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | A test admin you create locally with `src/db/create-dashboard-admin.ts` | `admin-e2e` |

## Main files (path — one line each)

| Path | What it is |
|---|---|
| `.github/workflows/ci.yml` | Lint, typecheck (all 6 packages, mobile included) and unit tests on every PR |
| `apps/backend/scripts/db-rebuild-check.mjs` | Builds the database from empty |
| `apps/backend/src/verification/reverse-sms-e2e-test.ts` | Reverse-SMS login |
| `apps/backend/src/db/*-e2e-test.ts` | Routes, relay, status, groups, offline queue, keys |
| `apps/web/scripts/*-e2e.ts` | Web end-to-end scripts |
| `apps/mobile/scripts/*-e2e.ts` | Mobile end-to-end scripts |
| `MANUAL_TESTING_GUIDE.md`, `postman/` | Testing by hand |

## How it talks to the rest (APIs / sockets / packages it uses)

The scripts act like real phones and browsers: they call `http://localhost:4000/api/v1`, open the `/realtime` socket, and play the gateway phone by sending a signed request to `/webhooks/sms-gateway`. No real SMS is sent.

A real login needs the gateway phone: Docmost page "Gateway phone runbook".

## Tests (exact commands + what passing looks like)

`pnpm --filter @wpt/backend exec tsx <file>`:

| File | Passing |
|---|---|
| `src/verification/reverse-sms-e2e-test.ts` | `ALL 17 CHECKS PASSED` |
| `src/db/routes-e2e-test.ts` | `47 passed, 0 failed` |
| `src/db/relay-pipeline-e2e-test.ts` | `31 passed, 0 failed` |
| `src/db/message-status-e2e-test.ts` | `61 passed, 0 failed` |
| `src/db/group-fanout-e2e-test.ts` | `50 passed, 0 failed` |
| `src/db/offline-queue-e2e-test.ts` | `30 passed, 0 failed` |
| `src/db/prekeys-e2e-test.ts` | `28 passed, 0 failed` |
| `src/db/x3dh-session-e2e-test.ts` | `7 passed, 0 failed` |

`pnpm --filter @wpt/web exec tsx scripts/<file>`: `linking-e2e.ts` 17, `session-e2e.ts` 11, `contacts-e2e.ts` 12, `messaging-e2e.ts` 14, `admin-e2e.ts` 11, `crypto-check.ts` 7.

`pnpm --filter sealine-mobile exec tsx scripts/<file>`: `contacts-e2e.ts` 6, `messaging-e2e.ts` 23, `status-e2e.ts` 18, `moderation-e2e.ts` 11, `push-e2e.ts` 8.

`RATE_LIMITED` or `429` means you ran two scripts too close together. Wait 65 seconds and run it again.

## Not finished / known limits

See `KNOWN_ISSUES.md`, rows T-01 to T-05.
