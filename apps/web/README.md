# Sealine Web (`apps/web`)

## What this part does

Sealine on a computer browser, linked to the user's phone (TAD §12).

- **Link a browser:** the browser shows a QR code; the phone scans it in *Settings → Scan QR Code*. Without a link, the browser shows only the QR screen (TAD §12.2).
- **One browser at a time:** linking a new browser logs the old one out. The phone is never logged out by Web (S4-B4).
- **Chat list and New Chat:** New Chat lists the contacts the phone already synced (server-side match). Web never asks for a Contacts permission and has no invite option (design lock).
- **1:1 text messages:** send and receive, with the 4 message states: red clock (failed), green clock (sent), grey circle (delivered), blue circle (read) (PRD §5.5).
- **Admin Dashboard:** hidden route `/console`. Staff sign in and see a read-only reports list (S4-B8).

Encryption is the **STUB** (not real encryption) until the security review. The conversation header says "Test mode: not encrypted yet" while it is.

## How to run it (exact commands)

From the repo root:

```
pnpm install
copy apps\web\.env.example apps\web\.env.local      (macOS/Linux: cp apps/web/.env.example apps/web/.env.local)
pnpm --filter @wpt/backend dev                       (terminal 1, port 4000)
pnpm --filter @wpt/web dev                           (terminal 2, port 3000)
```

Open http://localhost:3000. Link it with the phone app (both must reach the same backend).

Production build: `pnpm --filter @wpt/web build` then `pnpm --filter @wpt/web start`.

Admin Dashboard: http://localhost:3000/console. Create an admin first (see the S4-B8 Docmost page):
`pnpm --filter @wpt/backend exec tsx src/db/create-dashboard-admin.ts` with `ADMIN_EMAIL` and `ADMIN_PASSWORD` set.

## Environment variables (name → what it is → where the value comes from; NO real values)

| Name | What it is | Where the value comes from |
|---|---|---|
| `NEXT_PUBLIC_BACKEND_URL` | Backend the browser talks to (no `/api/v1`, no trailing slash) | `http://localhost:4000` locally; the deployed backend URL otherwise |
| `BACKEND_URL` | Backend for the test scripts | Same as above |
| `SMS_GATEWAY_WEBHOOK_SECRET` | Signs the fake gateway webhooks in the test scripts | Same value as the backend's `.env` (local only) |
| `GLOBAL_SALT` | Contact hashing salt, used by `contacts-e2e.ts` only | Same value as the backend's `.env` (local only) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | A test admin, used by `admin-e2e.ts` only | Made by you on your LOCAL database |

`NEXT_PUBLIC_*` values are built into the page and visible to everyone. Never put a secret in one.

## Main files (path → one line each)

| Path | What it is |
|---|---|
| `app/page.tsx` | Home page; renders `WebRoot` |
| `app/wpt/web-root.tsx` | The only branch: session → `ChatApp`, no session → `LinkGate` (QR) |
| `app/wpt/link-gate.tsx`, `linking-screen.tsx` | QR screen; refreshes the code every 55 s (S4-B3) |
| `app/wpt/chat-app.tsx` | Rail, chat list, search, logout (S4-B5) |
| `app/wpt/new-chat-panel.tsx` | New Chat: synced contacts, search, no invite (S4-B5) |
| `app/wpt/thread.tsx` | Open conversation, composer, status icons, retry (S4-B6) |
| `app/wpt/ui.tsx` | Avatar, status icon (same colours as mobile), time formats |
| `app/lib/api-client.ts` | Every backend call; refreshes the 1-hour token; ends the session (S4-B4) |
| `app/lib/socket.ts` | The live connection; `force_logout` and "Session revoked" end the session (S4-B4) |
| `app/lib/web-session.ts` | Session in `localStorage` (`sealine.webSession.v1`) |
| `app/lib/chat-store.ts` | Chats and messages, kept ONLY in this browser (`sealine.chats.v1.<userId>`) |
| `app/lib/messaging.ts` | Outbox, receive, ack, read receipts, status sync (S4-B6) |
| `app/lib/message-crypto.ts` | The ONLY file allowed to import `@wpt/crypto` (S4-B7) |
| `app/console/*` | Admin Dashboard: sign in + reports list (S4-B8) |
| `.eslintrc.cjs` | Lint rule that blocks crypto imports outside `message-crypto.ts` |
| `scripts/*.ts` | End-to-end test scripts (see Tests) |

## How it talks to the rest (APIs / sockets / packages it uses)

REST (`NEXT_PUBLIC_BACKEND_URL` + `/api/v1`), always through `app/lib/api-client.ts`:

| Call | Used for |
|---|---|
| `POST /linking/logoff` | Log out of this browser |
| `POST /onboarding/refresh` | New access token (every hour); one refresh at a time across tabs |
| `POST /profile/get` | Own name (account initials) |
| `POST /contacts/synced` | New Chat list (people the phone matched with `POST /contacts/match`) |
| `POST /relay/send` | Send `{ clientMessageId, recipientUserId, ciphertext, messageType: "text" }` |
| `POST /relay/ack` | "I have it" → sender's grey circle |
| `POST /relay/status/read` | "I read it" → sender's blue circle |
| `POST /relay/status/sync` | Re-check my messages' status on every connect |
| `POST /relay/status/failed` | Tell the server a message gave up after 5 tries |
| `POST /admin/login`, `GET /admin/me`, `GET /admin/reports` | Admin Dashboard (separate admin token in `sessionStorage`) |

Socket.IO, path `/realtime`:
- namespace `/linking`: `register` → `accountLinked` / `linkExpired` (QR screen only)
- main namespace (auth: token, userId, deviceId): `force_logout`, `message` (has `senderUserId`), `message_status`

Message format, shared with the phone app: the ciphertext is `encryptForDevice(plaintext)` from `@wpt/crypto/message-crypto`; the plaintext is the message text itself; `clientMessageId` is a v4 UUID.

Packages: `@wpt/shared` (`MAX_TEXT_LENGTH` = 65,536), `@wpt/crypto` (only via `message-crypto.ts`).

## Tests (exact commands + what passing looks like)

Repo checks (CI runs these on every PR): `pnpm run lint`, `pnpm run typecheck`, `pnpm run test`. Passing: no errors.

No backend needed:
- `pnpm --filter @wpt/web exec tsx scripts/crypto-check.ts` → `7 passed, 0 failed`

Needs the backend running on your LOCAL database, and the variables from the table above:

| Command | Passing looks like |
|---|---|
| `pnpm --filter @wpt/web exec tsx scripts/linking-e2e.ts` | `17 passed, 0 failed` |
| `pnpm --filter @wpt/web exec tsx scripts/session-e2e.ts` | `11 passed, 0 failed` |
| `pnpm --filter @wpt/web exec tsx scripts/contacts-e2e.ts` | `12 passed, 0 failed` |
| `pnpm --filter @wpt/web exec tsx scripts/messaging-e2e.ts` | `14 passed, 0 failed` |
| `pnpm --filter @wpt/web exec tsx scripts/admin-e2e.ts` | `11 passed, 0 failed` |

Never point the test scripts at Supabase. They create test accounts.

## Not finished / known limits

See `KNOWN_ISSUES.md` (rows W-01 to W-13). The big ones:
- Encryption is the STUB. Real Signal needs one ciphertext per recipient device.
- Web shows only what this browser sent or received. It does not copy the phone's history, and messages the user sends from the phone do not appear on Web.
- Groups, media, voice notes, reply, delete, typing indicator, block/report and settings are not on Web yet.
- Admin Dashboard is read-only; Warn/Restrict/Ban/Dismiss are not on the screen. Dashboard login and moderation need the mandatory second sign-off; see `docs/S4-B8_ADMIN_SECURITY_REVIEW.md`.