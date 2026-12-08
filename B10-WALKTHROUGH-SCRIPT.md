# B10 — Handover Walkthrough Video Script

**Recorded deliverable:** `B10-WALKTHROUGH.mp4` — 11:59, 1920×1080,
narrated walkthrough built from the Sprint 4 verification screenshots and the
handover documents. The script below is the source and can be reused to
re-record with a live phone/link demo.

Target length: **12–14 minutes** (the card accepts 10–15). Record at 1080p,
16:9, with the terminal and browser at a readable zoom (125–150%). Blur any
phone number, token, email, or database URL before uploading.

## Before recording

1. Start the local database (the one used for Sprint 4 tests).
2. Start the backend: `pnpm --filter @wpt/backend dev` (port 4000).
3. Start the web app: `pnpm --filter @wpt/web dev` (port 3000).
4. Have a phone linked to the web browser and at least one synced contact with
   a message thread.
5. Have one dashboard admin row in `dashboard_admins`; keep the password out of
   frame.
6. Open these tabs in order:
   - `http://localhost:3000`
   - `http://localhost:3000/wpt/conversation/<partner-id>`
   - `http://localhost:3000/wpt/a/login`
   - `http://localhost:4000/api/v1/health`
7. Keep a terminal at the repo root.

## 0. Intro — 0:00–0:45

Show the repository root.

> "This is Team Beta's Sprint 4 handover: reverse-SMS verification, the web chat
> list and conversation, the admin reports dashboard, and the missed-call
> research. I'll show what is running, how to run it, and what is deliberately
> left as a known issue."

Show the branch/commit title card if you have one. Do **not** run git commands
live; the recording only needs the result.

## 1. Repository tour — 0:45–2:15

Open the file tree and point at:

- `apps/backend/src/verification/reverse-sms.ts` — pure helpers
- `apps/backend/src/routes/onboarding.ts` — `/verify/start` and `/verify/check`
- `apps/backend/src/routes/sms-gateway-webhook.ts` — signed webhook
- `apps/web/app/wpt/chat-list.tsx`, `conversation.tsx`
- `apps/web/app/lib/message-crypto.ts` — the single crypto door (stub)
- `apps/web/app/wpt/a/login/page.tsx`, `a/dashboard/page.tsx`
- `KNOWN_ISSUES.md`, `apps/web/README.md`, `apps/backend/README.md`

Narration: "The apps only import the crypto interface; the real engine can be
swapped in one place after the security review."

## 2. Reverse-SMS backend — 2:15–5:15

Show `apps/backend/.env.example` and point at the three required values without
revealing their values:

- `SMS_GATEWAY_NUMBER`
- `SMS_GATEWAY_WEBHOOK_SECRET`
- `OTP_HMAC_SECRET`

Run the unit tests:

```bash
pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms.test.ts
```

Expected: `ALL 12 TESTS PASSED`.

Open `onboarding.ts` and walk the flow:

1. `POST /api/v1/onboarding/verify/start` returns `smsText` and `gatewayNumber`.
2. The user sends `SEALINE VERIFY <code>`.
3. The gateway posts `sms:received` to `/api/v1/webhooks/sms-gateway`.
4. `POST /api/v1/onboarding/verify/check` returns `waiting`, then `success`.

Point out the 10-minute expiry, 30-second cooldown, 3-mismatch lockout, and that
only the HMAC of the code is stored.

Show the webhook file and explain the signature: hex HMAC-SHA256 over
`rawBody + X-Timestamp`, 5-minute skew limit. Mention it is registered above the
JSON parser.

If the local e2e test is runnable, show:

```bash
pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms-e2e-test.ts
```

Expected: `ALL 17 CHECKS PASSED`. If Postgres is unavailable, say so and show the
unit output plus the documented e2e command instead.

## 3. Web link and chat list — 5:15–7:00

Open `http://localhost:3000` with no session.

- Show the QR link screen.
- Link the browser from the phone (or show the already-linked state).
- After linking, show the chat list: names, last-message time, unread badge.
- Click **New Chat** and show the synced contacts panel.

Narration: "The browser never gets Contacts permission. New Chat reads the
contacts the phone already synced, server-side."

Point out the empty state and the log-out button. Mention that group chats are
not in the web list yet (KI-05).

## 4. Conversation send and status — 7:00–9:00

Open a conversation. Send a message.

- Show the optimistic bubble (`sending` clock), then `sent` check.
- From the phone, reply and show the incoming bubble.
- Show the sender's status move to `delivered` and then `read` when the other
  side displays it.

Then show the non-secure-origin fix:

- Open the app from the LAN IP (for example `http://192.168.x.x:3000`).
- Send a message; it must still leave `sending`.
- Optionally open DevTools and show `crypto.randomUUID` is `undefined` on that
  origin, while the message still gets a UUID.

Narration: "The fallback in `newClientMessageId()` keeps send working on plain
HTTP test origins; production should use HTTPS."

## 5. Admin dashboard — 9:00–11:00

Open `http://localhost:3000/wpt/a/login`.

- Sign in with the test admin.
- Show the report table and the status filter; change it to Pending and show the
  request changes.
- Show that `sealine.adminSession.v1` exists and `sealine.webSession.v1` does
  **not** contain the admin token (DevTools → Application → Local Storage).
- Click **Sign out**; show both slots are clear and the app returns to login.

Narration: "Admin and user sessions are separate. The dashboard re-validates the
token with `/api/admin/me`; it does not trust localStorage alone. Logout is
client-side, so the 8-hour token itself cannot be revoked — that is KI-06."

## 6. Known issues and handover — 11:00–13:00

Open `KNOWN_ISSUES.md`.

Cover, in this order:

1. **KI-01/KI-02** — crypto is a stub; per-user fan-out, not per-device.
2. **KI-03** — no message history/pagination.
3. **KI-05** — no group chats on Web.
4. **KI-06** — admin tokens are not revocable.
5. **KI-07** — missed-call fallback is not shippable; show the B9 research
   conclusion and the Play-policy reason.
6. **KI-08** — contact-name migration must be applied to Supabase.

Then open the two READMEs and show that the setup, endpoints, env vars, tests,
and troubleshooting are written down.

## 7. Close — 13:00–14:00

> "Everything in this recording is in the repository. The one thing that is not
> shipped is the missed-call fallback, and that is a product/compliance decision,
> not a missing patch. The next team should start with `KNOWN_ISSUES.md` and the
> two READMEs."

End on the chat list or the known-issues table.

## Upload checklist

- [ ] Length is 10–15 minutes.
- [ ] No secrets, phone numbers, emails, or database URLs are visible.
- [ ] The reverse-SMS test output is visible.
- [ ] The conversation send and receive are visible.
- [ ] Admin login, filter, and logout are visible.
- [ ] `KNOWN_ISSUES.md` and the B9 recommendation are visible.
- [ ] Upload to the B10 card's Attachments, and add the same link to the PR.
