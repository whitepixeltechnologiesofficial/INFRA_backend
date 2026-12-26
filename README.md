# WPT 101 - A — Chat App (monorepo)

End-to-end encrypted messages, files, groups, voice and video calls, for Android, iPhone and the browser.

Going live? Follow **LAUNCH.md**. What is still open: **KNOWN_ISSUES.md**.

## What is in here

| Folder | What |
|---|---|
| apps/backend | Node.js + Express API, Socket.io, Postgres |
| apps/mobile | React Native (Expo) app, Android + iPhone |
| apps/web | Next.js web app, linked to the phone by QR code. Admin dashboard at `/console` |
| packages/crypto | The encryption (X3DH, Double Ratchet, Sender Keys, files, backup) |
| packages/messaging | What the phone and web apps share: chats, groups, files, calls, offline queue |
| packages/shared | Shared constants and types. The app's name is one line: `APP_NAME` |
| packages/api-client | Calls to the backend |
| deploy | Docker files, call relay (TURN), HTTPS example |

## Requirements

- Node.js 22 and pnpm 10
- Postgres 15 or 16
- Phone app: Android Studio (or Xcode on a Mac). **Expo Go does not work any more**: calls and the encrypted database need native code.

## First-time setup

1. `pnpm install`
2. Copy each `.env.example`: `apps/backend/.env`, `apps/web/.env.local`, `apps/mobile/.env`. Every line is explained in the file.
3. Make different secrets for `JWT_SECRET`, `DASHBOARD_JWT_SECRET`, `OTP_HMAC_SECRET` and `GLOBAL_SALT`: `openssl rand -hex 32` for each.
4. Build an empty local database: `pnpm --filter @wpt/backend exec node scripts/db-rebuild-check.mjs`

Never commit `.env` files or put real secrets into documents or chats. This repository is public.

## Run

- Backend: `pnpm --filter @wpt/backend dev` (port 4000)
- Web: `pnpm --filter @wpt/web dev` (port 3000), dashboard at http://localhost:3000/console
- Phone: `cd apps/mobile`, then `npx expo run:android` or `npx expo run:ios`

Production: `pnpm --filter @wpt/backend build`, then `pnpm --filter @wpt/backend start`; the same for `@wpt/web`. Or all in Docker: `deploy/docker-compose.yml`.

## Checks

| Command | What it checks |
|---|---|
| `pnpm run lint`, `pnpm run typecheck`, `pnpm run test` | Code and unit tests |
| `pnpm --filter @wpt/backend test:e2e` | The API on a throw-away database |
| `npx tsx e2e/messaging-e2e.ts` in packages/messaging | Several devices writing, calling, losing and healing sessions |
| `pnpm --filter @wpt/web test:e2e` | The web app and the dashboard in real Chrome, with real calls |
| `pnpm --filter sealine-mobile test:e2e` | The phone app's screens, in a phone-sized Chrome |

GitHub runs all of them (`.github/workflows/e2e.yml`), uses the finished Android app on four virtual phones (`android-phone.yml`), builds an Android test app (`android.yml`, download it from the run's page) and checks that the iPhone app compiles (`ios.yml`).

## Number verification

Reverse SMS, no OTP. The app shows a ready SMS; the user's phone sends it to our gateway phone; the gateway passes it on, signed; the server checks the code **and** that it came from the number the user typed. Details: `apps/backend/README.md`. Gateway setup: `LAUNCH.md`.

## Encryption

Real, per device. The server passes on sealed messages and cannot read messages, files, group names or calls. See `packages/crypto/README.md`. It has not been checked by an outside expert yet: `KNOWN_ISSUES.md`, S-01.

## Database

Migrations: `apps/backend/src/db/migrations`, run in filename order; each is safe to run twice. Rules: the README in that folder.

Contact: contactus@whitepixeltechnologies.in · www.whitepixeltechnologies.in
