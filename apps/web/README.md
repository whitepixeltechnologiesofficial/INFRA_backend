# Sealine Web (`apps/web`)

## What this part does

Sealine on a computer browser, linked to the user's phone (TAD section 12).

- **Link a browser:** the browser shows a QR code; the phone scans it under *Settings > Linked devices*. One browser at a time.
- **Everything the phone has:** chats with the phone's history, replies, deleting, photos, videos, files, voice messages, groups, search, voice and video calls, block, report, settings, security code.
- **Encrypted like the phone:** the browser has its own keys (`packages/crypto`). Chats are in the browser's IndexedDB and are deleted at logout.
- **Admin dashboard:** hidden route `/console`: reports with evidence, warn, restrict, ban, lift, record, admins, password reset.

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

## Main files

| Path | What it is |
|---|---|
| `app/wpt/web-root.tsx` | Which screen: QR code, "open in another tab", or the chats |
| `app/wpt/link-gate.tsx` | QR screen; makes this browser's keys |
| `app/wpt/chat-app.tsx`, `thread.tsx`, `message.tsx`, `panels.tsx`, `call-overlay.tsx` | Chats, one chat, one message, side panels, calls |
| `app/lib/client.tsx` | Starts `packages/messaging` with this browser's storage, files and sound |
| `app/lib/api-client.ts`, `web-session.ts`, `socket.ts` | Backend calls, login of this browser, live connection |
| `app/lib/files.ts`, `media.ts`, `notify.ts` | Encrypted files, pictures and recordings, notifications |
| `app/console/*` | Admin dashboard |
| `public/sw.js` | Notifications while the tab is closed |
| `next.config.mjs` | Security headers: what the page may load and where it may send data |

## Tests

`pnpm run lint`, `pnpm run typecheck`, `pnpm run test` in the repo root; `pnpm --filter @wpt/web test:e2e` opens real Chrome and needs the backend on a LOCAL database, see `.github/workflows/e2e.yml` for the exact start. Never point tests at a live database: they create accounts.

What is not finished: `KNOWN_ISSUES.md`.
