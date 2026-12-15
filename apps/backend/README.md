# Sealine Backend (`apps/backend`)

## What this part does

The HTTP and WebSocket API for Sealine (phone + web).

- **Reverse-SMS verification** (S4-B1): replaces OTP with a 4-digit code the user sends by SMS. The gateway receives the SMS and the backend verifies the code. No Twilio, no OTP entry.
- **Web linking** (S4-B3, B4): QR code → `accountLinked` on socket. One browser per account. Session ends on `force_logout`, revoked socket, bad refresh token, or another tab logging out.
- **Contact matching** (S4-B5): `POST /contacts/match` hashes phone numbers with `GLOBAL_SALT`; `contact_matches` table links phone contacts to registered users. `GET /contacts/synced` returns the matched names for Web's New Chat.
- **Messaging relay** (S4-B6): `/relay/send` stores one ciphertext per device, pushes to online devices, queues for offline. `/relay/poll` fetches the queue. Statuses: sent → delivered → read.
- **Admin Dashboard** (S4-B8): `/admin/login` (constant-time check), `/admin/me`, `/admin/reports`. 8-hour token in `sessionStorage`.

## How to run it (exact commands)

From the repo root:

```
pnpm install
copy apps\backend\.env.example apps\backend\.env      (macOS/Linux: cp apps/backend/.env.example apps/backend/.env)
# edit .env: DATABASE_URL, GLOBAL_SALT, CONTACT_HASH_SALT, SMS_GATEWAY_WEBHOOK_SECRET, JWT_SECRET
pnpm --filter @wpt/backend dev        (port 4000)
```

Run migrations:

```
pnpm --filter @wpt/backend exec node scripts/db-rebuild-check.mjs
```

That builds the whole schema from `src/db/migrations/*.sql` in name order in a
throwaway local database (`wpt_rebuild_check`) and stops at the first bad file,
so it never touches your working database. To migrate YOUR database, run the
files in `src/db/migrations/` in name order against it — each one is written to
be safe to run twice.

There is no migration-tracking table: the schema is whatever was applied by
hand. A partially migrated database therefore shows up as a 500 from an
unrelated route, with the database naming the missing table or column in the
backend log (for example `relation "pending_messages" does not exist` or
`column "client_message_id" does not exist`). Re-run the migrations that add it.

## Environment variables (name → what it is → where the value comes from; NO real values)

| Name | What it is | Where the value comes from |
|---|---|---|
| `DATABASE_URL` | Postgres connection string (local only for dev) | `postgresql://postgres:postgres@localhost:5432/sealine` locally |
| `GLOBAL_SALT` | Salt for contact hashing (shared with phone & web) | Generate once, keep forever |
| `CONTACT_HASH_SALT` | Legacy name; same as `GLOBAL_SALT` | Same as above |
| `SMS_GATEWAY_WEBHOOK_SECRET` | Signs the gateway's webhook payloads | Generate once, same in gateway `.env` |
| `JWT_SECRET` | Signs access/refresh tokens | Generate once, keep forever |
| `API_VERSION` | API version prefix | `v1` |
| `PORT` | HTTP port | `4000` |

## Main files (path → one line each)

| Path | What it is |
|---|---|
| `src/app.ts` | Express app, mounts all routes, global error handler |
| `src/routes/linking.ts` | `/linking/*`: QR code generation, link flow, logoff |
| `src/routes/onboarding.ts` | `/onboarding/refresh`: 1-hour access token rotation |
| `src/routes/profile.ts` | `/profile/get`: account name |
| `src/routes/contacts.ts` | `/contacts/match`, `/contacts/synced` (S4-B5) |
| `src/routes/relay.ts` | `/relay/send`, `/relay/poll`, `/relay/ack`, `/relay/status/*` (S4-B6) |
| `src/routes/admin.ts` | `/admin/login`, `/admin/me`, `/admin/reports` (S4-B8) |
| `src/ws/offline-drain.ts` | Drains queued messages on socket connect (S4-B6) |
| `src/db/schema.ts` | Drizzle schema (all tables) |
| `scripts/db-rebuild-check.mjs` | Builds the whole schema from empty (all `src/db/migrations/*.sql`) in a throwaway local DB |
| `src/db/create-dashboard-admin.ts` | Creates a dashboard admin (S4-B8) |
| `src/utils/phone-hash.ts` | `phoneHash()`: the single place numbers are hashed |

## Key database tables (all in `src/db/schema.ts`)

| Table | Purpose |
|---|---|
| `users` | Phone accounts: `phoneNumber`, `deviceId`, `accessTokenHash`, `refreshTokenHash` |
| `contact_hashes` | Every phone number the user ever synced (hashed with `GLOBAL_SALT`) |
| `contact_matches` | Links a hashed number → registered `userId` (S4-B5 migration 028) |
| `pending_messages` | Outbox for relay (TAD §9.2) |
| `devices` | Registered devices per user (for push) |

## Tests (exact commands + what passing looks like)

```
pnpm run lint
pnpm run typecheck
pnpm run test
```

Passing: no errors. The test chain runs:
1. `reverse-sms.test.ts` — verification flow
2. `pool-guard.test.ts` — pool exhaustion
3. `relay-limits.test.ts` — relay rate limits
4. `otp-verify-response.test.ts` — response format
5. `post-remediation.test.ts` — OTP remediation
6. `phone-hash.test.ts` — `GLOBAL_SALT` invariance (format, libphonenumber, salt usage)
7. `contacts.test.ts` — `/contacts/match` body checks (no DB)
8. `admin-reports.test.ts` — `/admin/reports` filters & auth (no DB)

## How it talks to the rest (APIs / sockets / packages it uses)

REST: `/api/v1/*` → `src/app.ts` mounts `linking`, `onboarding`, `profile`, `contacts`, `relay`, `admin`.

Socket.IO: `/realtime` with namespaces `/linking` and main (auth: token, userId, deviceId).

Packages:
- `@wpt/shared` — `MAX_TEXT_LENGTH`, `API_VERSION`
- `@wpt/crypto` — server never decrypts; it only stores and forwards ciphertext

## Documentation pointers

- `apps/web/README.md` — the web app, its storage keys, the APIs it calls, the admin UI.
- The S4-B9 Planka card comment — missed-call fallback research.