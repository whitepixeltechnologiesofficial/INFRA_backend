# Sealine Backend (`apps/backend`)

## What this part does

The HTTP and live-connection (Socket.IO) server for the phone app and the web app.

- **Login by reverse SMS (S4-B1). There is no OTP.** The user's phone sends an SMS to our gateway phone. The server checks the code AND that the SMS came from the number the user typed.
- **Web linking** by QR code, one browser per account.
- **Contact matching** with hashed numbers (S4-B5).
- **Message relay**: stores and forwards ciphertext, 4 message states, offline queue, groups up to 70 members. One sealed copy per device; the server refuses a list that misses a device.
- **Encrypted files**: on this server's disk or in Supabase Storage.
- **Calls**: gives out short-lived access to the call relay. The call itself never passes through here in the clear.
- **Block, report, moderation** and the **Admin Dashboard** API: owner, admins, record of every action.
- **Notifications** by Google, Apple and Web Push: who, never what.
- **Cleanup and alarm jobs**: old queued messages, files and codes; an e-mail when the gateway phone is silent.

### Reverse-SMS verification, step by step

1. The app calls `POST /onboarding/accept-legal`, then `POST /onboarding/verify/start` with `{ phoneNumber, platform }`.
2. The server answers `{ verificationId, pollToken, smsText, gatewayNumber, expiresInSeconds }`. `smsText` is `SEALINE VERIFY` plus an 8-character code.
3. The app opens Messages with the text filled in. The user taps Send.
4. The gateway phone ("SMS Gateway for Android" app) receives the SMS and calls `POST /webhooks/sms-gateway`, signed with `X-Signature` and `X-Timestamp`.
5. The server checks the signature, the code and the sender's number.
6. The app asks `POST /onboarding/verify/check` every 2 seconds and gets `waiting`, `wrong_number`, `too_many_attempts`, `expired` or `success` (with the login tokens).

Limits: a code lives 10 minutes; 3 SMS from a wrong number lock the attempt for 30 seconds; 30 seconds between two starts for the same number. Only a hash of the code is stored.

Gateway phone setup: Docmost page "Gateway phone runbook". RCS chats must be OFF on the gateway phone, because RCS messages never reach the gateway app.

## How to run it (exact commands)

From the repo root:

```
pnpm install
copy apps\backend\.env.example apps\backend\.env      (macOS/Linux: cp apps/backend/.env.example apps/backend/.env)
pnpm --filter @wpt/backend dev                        (port 4000)
```

Fill in `apps/backend/.env` before the last command. Check it: http://localhost:4000/api/v1/health

Build an empty LOCAL database (`wpt_rebuild_check`) from the migrations:

```
pnpm --filter @wpt/backend exec node scripts/db-rebuild-check.mjs
```

There is no migration-tracking table. For any other database, run the files in `src/db/migrations/` in name order; each is safe to run twice.

## Environment variables (name — what it is — where the value comes from; NO real values)

| Name | What it is | Where the value comes from |
|---|---|---|
| `DATABASE_URL` | Postgres connection | Your local Postgres, or Supabase for the live server |
| `JWT_SECRET` | Signs user login tokens | Generate a random 32-byte value |
| `DASHBOARD_JWT_SECRET` | Signs admin login tokens | Generate a different random 32-byte value |
| `OTP_HMAC_SECRET` | Hashes the reverse-SMS code (old name, no OTP is used) | Generate a different random 32-byte value |
| `GLOBAL_SALT` | Hashes phone numbers for contact matching | Generate once, never change it; the mobile app needs the same value |
| `SMS_GATEWAY_NUMBER` | The gateway phone's number, like `+91…` | The SIM in the gateway phone |
| `SMS_GATEWAY_WEBHOOK_SECRET` | Checks that a webhook really came from our gateway | Gateway app: Settings › Webhooks › Signing Key |
| `CORS_ORIGIN` | Web address allowed to call the server | `http://localhost:3000` locally |
| `PORT` | Server port | `4000` |
| `DATABASE_CA_CERT` | Optional certificate file for a remote database | Supabase |

There are more: files, call relay, notifications, alarm e-mails, `TRUST_PROXY`. **Every variable is explained in `.env.example`.**

Test-only switches (`ALLOW_DESTRUCTIVE_DB`, `REBUILD_ADMIN_URL`, `BASE_URL`) are explained in `.env.example`. Leave them empty on the live server.

## Main files (path — one line each)

| Path | What it is |
|---|---|
| `src/app.ts` | Mounts every route |
| `src/verification/reverse-sms.ts` | Reverse-SMS rules: code, sender check, webhook signature, limits |
| `src/routes/onboarding.ts` | Legal acceptance, `verify/start`, `verify/check`, token refresh, new-phone login |
| `src/routes/sms-gateway-webhook.ts` | Receives the SMS from the gateway phone |
| `src/db/phone-verifications-schema.ts` | Table for verification attempts (migration 027) |
| `src/routes/linking.ts` | Web linking by QR |
| `src/routes/contacts.ts` | Contact matching |
| `src/routes/relay.ts`, `relay-group.ts`, `message-status.ts` | Messages, groups, 4 states |
| `src/routes/blocks.ts`, `reports.ts`, `moderation.ts`, `admin.ts` | Safety and Admin Dashboard |
| `src/routes/push.ts`, `src/services/push*` | Notifications |
| `src/routes/calls.ts` | Access to the call relay |
| `src/routes/account.ts`, `media.ts` | Settings, delete account, encrypted files |
| `src/ws/` | Live connections and the offline queue |
| `src/db/create-dashboard-admin.ts` | Creates an admin login |

## How it talks to the rest (APIs / sockets / packages it uses)

- REST: `/api/v1/…` with `onboarding`, `profile`, `contacts`, `relay`, `prekeys`, `linking`, `blocks`, `reports`, `moderation`, `push`, `admin`, `webhooks/sms-gateway`.
- Socket.IO, path `/realtime`: `/linking` for the QR screen, default namespace for logged-in devices (`message`, `message_status`, `force_logout`).
- Packages: `@wpt/shared` (limits, API version), `@wpt/crypto` (tests only; the server never decrypts).

## Tests (exact commands + what passing looks like)

`pnpm run lint`, `pnpm run typecheck`, `pnpm run test` → no errors, `0 failed`.

Reverse SMS end to end, backend running on a LOCAL database: `pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms-e2e-test.ts` → `ALL 17 CHECKS PASSED`.

Everything together: `pnpm --filter @wpt/backend test:e2e` (starts the server itself on a LOCAL database).

What is not finished: `KNOWN_ISSUES.md`. Going live: `LAUNCH.md`.
