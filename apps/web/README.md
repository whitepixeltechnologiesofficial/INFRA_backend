# Sealine Web

Next.js 15 (App Router) client for Sealine. A browser links to an existing phone
account through a QR code, then reads the chat list and exchanges 1:1 messages
through the backend relay.

## Prerequisites

- Node.js 20 or newer
- pnpm (see the root `package.json` `packageManager` field)
- A running Sealine backend (`apps/backend`) and its database
- The mobile app, for the initial QR link

## Setup

```bash
# From the repository root
pnpm install

# Configure the backend URL
cp apps/web/.env.example apps/web/.env.local
# edit NEXT_PUBLIC_BACKEND_URL if the backend is not on localhost:4000
```

`NEXT_PUBLIC_BACKEND_URL` is the backend origin only. Do **not** append
`/api/v1`; `apps/web/app/lib/config.ts` adds that prefix.

Run the development server:

```bash
pnpm --filter @wpt/web dev
# http://localhost:3000
```

Production build:

```bash
pnpm --filter @wpt/web build
pnpm --filter @wpt/web start
```

Quality checks:

```bash
pnpm --filter @wpt/web typecheck
pnpm --filter @wpt/web lint
```

## Routes

| Route | Purpose |
| --- | --- |
| `/` | QR link screen when there is no session; chat list when linked |
| `/wpt/conversation/[partnerUserId]` | 1:1 conversation with one partner |
| `/wpt/a/login` | Hidden admin login |
| `/wpt/a/dashboard` | Admin reports dashboard |

The admin routes are deliberately unlisted. They are not linked from the user
UI, but they are not secret by URL alone: access is enforced by the backend
admin token.

## Sessions and storage

Everything is client-side; there is no Next.js auth middleware.

| Key | Contents |
| --- | --- |
| `sealine.webSession.v1` | Normal user session (`accessToken`, `refreshToken`, `userId`, `deviceId`, `sessionId`) |
| `sealine.adminSession.v1` | Admin dashboard session (`adminId`, `email`, `role`, `token`) |
| `sealine.webIdentity.v1` | Stub link identity used for a re-link |

The two session slots are separate on purpose. An admin token must never be
written into `sealine.webSession.v1`; doing so lets the admin token enter the
normal user branch and outlive admin logout. `clearWebSessionIfTokenMatches()`
in `app/lib/web-session.ts` removes legacy contamination.

On `force_logout` (another browser links, or the phone re-logs in), the socket
handler clears the stored web session before returning to the link screen, so a
refresh cannot restore the evicted browser.

## Message flow

1. The phone links the browser (`/linking/*` through the Next proxies).
2. The browser polls `POST /api/relay/poll` every 5 seconds and also listens
   for `message` events on the socket.
3. Incoming 1:1 messages are filtered by `senderUserId`, decrypted through
   `app/lib/message-crypto.ts`, displayed, acknowledged with
   `POST /api/relay/ack`, and marked read with `POST /api/relay/status/read`.
4. Sending calls `POST /api/relay/send` with a UUID `clientMessageId`.
   `sendMessage()` shows a `sending` bubble until the relay answers.

`app/lib/message-crypto.ts` is the only crypto entry point. It re-exports the
Sprint 4 **stub**, which wraps text in a `WPT0` envelope; it is not real
encryption. The real Signal engine is switched on inside `packages/crypto`
after the security review. Screens must catch `CryptoDecodeError` and show
"Message can't be displayed".

`crypto.randomUUID()` only exists in secure contexts. The conversation screen
falls back to `crypto.getRandomValues()` (then `Math.random`) so sending also
works when the app is opened from a LAN IP over plain HTTP during testing.

## API proxies

The browser never calls the backend origin directly for relay/admin work; the
Next routes proxy the request and forward the `Authorization` header.

- `POST /api/chats/list`
- `GET /api/contacts/my-matches`
- `POST /api/contacts/match`
- `POST /api/relay/send`, `/poll`, `/ack`
- `POST /api/relay/status/read`, `/failed`, `/sync`
- `POST /api/admin/login`
- `GET /api/admin/me`
- `GET /api/admin/reports`

## Testing

There is no browser test runner in this package. The checks used during Sprint
4 were:

1. `pnpm --filter @wpt/web typecheck`
2. `pnpm --filter @wpt/web lint`
3. `pnpm --filter @wpt/web build`
4. Manual/headless Chrome: link, chat list, conversation send, admin login,
   admin filter, admin logout.

A passing build does not prove the runtime flows work. The conversation route
and admin screens have failed at runtime while all static checks passed.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `fetch failed` / network error | Is the backend running on the URL in `.env.local`? |
| 401 from every proxy | Clear `sealine.webSession.v1`, link the browser again |
| Conversation page says unavailable | The partner is in neither `/chats/list` nor `/contacts/my-matches` |
| Send stays on the clock icon | Check the browser console; the relay call or `clientMessageId` failed |
| Message can't be displayed | The ciphertext is corrupt or was made by another crypto engine |
| Admin login works but dashboard redirects | `/api/admin/me` rejected the token, or the backend DB has no `dashboard_admins` row |
| Admin UI unstyled | Confirm the new rules in `app/globals.css` were included in the build |

## Known limitations

See `KNOWN_ISSUES.md` at the repository root. The main ones for Web are the stub
encryption engine, per-user (not per-device) ciphertext fan-out, no message
pagination/history, and admin logout being client-side only (the 8-hour token
stays valid until it expires).
