# WPT 101 - A — Chat App (monorepo)

## What is in here

| Folder | What |
|---|---|
| apps/backend | Node.js + Express API, Socket.io, Postgres (Supabase) |
| apps/mobile | React Native (Expo) app — Android + iPhone |
| apps/web | Next.js web app (QR-linked to the phone) |
| packages/crypto | Message encryption interface (stub until security review) |
| packages/shared | Shared constants and types |

## Requirements

- Node.js 20+ and pnpm 10 (`npm i -g pnpm@10`)
- Local Postgres 15 or 16 (only for database tests)
- Android phone or emulator with Expo Go; iPhone with Expo Go for iOS checks

## First-time setup

1. Run `pnpm install` from the repository root.
2. Copy each `.env.example` to the environment filename shown below.
3. Fill in the required values before starting the relevant app.

### Backend — apps/backend/.env

Copy `apps/backend/.env.example` to `apps/backend/.env`.

| Variable | Where its value comes from |
|---|---|
| PORT | Backend port; local default is 4000 |
| DATABASE_URL | PostgreSQL connection string from your local database or Supabase |
| JWT_SECRET | Generate a strong private signing secret |
| DASHBOARD_JWT_SECRET | Generate a separate strong admin-token signing secret |
| CORS_ORIGIN | Allowed web origin; local default is http://localhost:3000 |
| DATABASE_CA_CERT | Optional path to the database CA PEM certificate |
| OTP_HMAC_SECRET | Generate a strong private secret; it hashes the reverse-SMS code (old name, no OTP is used) |
| DEBUG_ADMIN_TOKEN_SECRET | Local development/test debug endpoint secret; leave unset in deployed environments |
| GLOBAL_SALT | Generate using `openssl rand -hex 32`; required for contact hashing |
| SMS_GATEWAY_NUMBER | SMS Gateway phone number in E.164 format |
| SMS_GATEWAY_WEBHOOK_SECRET | Signing Key from the SMS Gateway app |
| ALLOW_DESTRUCTIVE_DB | Leave unset unless intentionally using a disposable local database |
| ALLOW_DESTRUCTIVE_DB_REMOTE | Keep unset unless remote destructive access is explicitly approved |
| REBUILD_ADMIN_URL | Optional local PostgreSQL admin URL for the database rebuild check |


Never reuse the same secret for JWT_SECRET and DASHBOARD_JWT_SECRET.
Before starting the backend:
- Set `DATABASE_URL` to a reachable PostgreSQL database. The backend cannot start without it.
- Set `JWT_SECRET`, `DASHBOARD_JWT_SECRET`, `OTP_HMAC_SECRET`, and `GLOBAL_SALT` to unique, randomly generated secrets. Do not use the blank example values.
- For local development, generate a 32-byte hex secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` and use a different output for each secret.
- For remote PostgreSQL, use SSL (`sslmode=require` or `sslmode=verify-full`). Configure `DATABASE_CA_CERT` for certificate verification; do not treat encrypted-but-unverified TLS as fully authenticated.
- Configure the SMS Gateway values before testing reverse-SMS onboarding. Without them, the related verification endpoints remain unavailable.
- Never paste real secrets into documentation, source control, or chat.


### Mobile — apps/mobile/.env

Copy `apps/mobile/.env.example` to `apps/mobile/.env`.

| Variable | Where its value comes from |
|---|---|
| EXPO_PUBLIC_BACKEND_URL | Backend URL; use http://localhost:4000 for an emulator/local setup. For a physical phone, use your computer's LAN IP and backend port |

### Web — apps/web/.env.local

Copy `apps/web/.env.example` to `apps/web/.env.local`.

| Variable | Where its value comes from |
|---|---|
| NEXT_PUBLIC_BACKEND_URL | Backend URL used by the browser; local default is http://localhost:4000 |
| BACKEND_URL | Optional backend URL override for the linking E2E test |
| SMS_GATEWAY_WEBHOOK_SECRET | Same webhook signing secret configured in the backend; required by the linking E2E test |

Do not commit `.env`, `.env.local`, or real secrets.

## Run

- Backend: `pnpm --filter @wpt/backend dev` (port 4000)
- Mobile: `cd apps/mobile` then `npx expo start`
- Web: `pnpm --filter @wpt/web dev` (port 3000)

For Android, open Expo Go and scan the QR code. Keep the computer and phone on the same network.

## Checks (same as CI)

- `pnpm run lint`
- `pnpm run typecheck`
- `pnpm run test`

## Database

- Migrations: `apps/backend/src/db/migrations` (run in filename order; each must be safe to run twice).
- Build an empty database from scratch:
  `pnpm --filter @wpt/backend exec node scripts/db-rebuild-check.mjs`
- See `apps/backend/src/db/migrations/README.md` for migration rules and reserved numbers.

## Phone verification

Reverse SMS — see the Docmost page "Gateway phone runbook".

## Encryption status

`packages/crypto` → `getMessageCrypto()` currently returns a STUB (not encryption).
Real Signal engine: after mandatory security review.

Contact: contactus@whitepixeltechnologies.in · www.whitepixeltechnologies.in
