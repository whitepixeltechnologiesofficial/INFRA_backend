# @wpt/web — Sealine web client

Next.js (App Router) web client for Sealine. The chat UI lives in `app/wpt/`.
Linking, sessions, read receipts and typing are served by the backend through
same-origin BFF routes under `app/api/`. There is no standalone Express server.

## Run

From the repo root:

```bash
pnpm install
pnpm --filter @wpt/web build
pnpm --filter @wpt/web start
```

Open the **LAN URL printed by the server** on the computer, not `localhost`,
when testing with a phone — the QR is built from the origin you opened.

For development with hot reload:

```bash
pnpm --filter @wpt/web dev
```

## Configuration

Copy `.env.example` to `.env.local` and set `API_BASE_URL` to the backend.
`JWT_SECRET` must be byte-identical to the backend's when you run the mock chat
relay (`pnpm --filter @wpt/web web:server`), otherwise realtime joins are
refused.
