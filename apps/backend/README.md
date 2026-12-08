# Sealine Backend

Express + Drizzle API for Sealine. The backend owns phone verification, QR
linking, the encrypted-message relay, contact matching, reports, and the
dashboard admin API.

```bash
pnpm install
cp apps/backend/.env.example apps/backend/.env   # fill in the values
pnpm --filter @wpt/backend dev                   # http://localhost:4000
```

Health check: `GET /api/v1/health`. All application routes live under
`/api/v1`.

## Reverse-SMS Verification

### 1. Overview

The user's phone **sends** an SMS to the gateway phone instead of receiving an
OTP. Sending is free for the platform, and the mobile network sets the sender
number, so a matching SMS proves the SIM is in the phone that typed the number.

The message is:

```text
SEALINE VERIFY 7KQ2M9XA
```

The code is 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no
`0/O/1/I/L`), giving roughly 8.5 × 10^11 combinations.

Timers and limits:

| Rule | Value |
| --- | --- |
| Verification expiry | 10 minutes |
| Resend cooldown per number | 30 seconds |
| Wrong-number SMS before lockout | 3 |
| Lockout duration | 30 seconds |
| Webhook clock skew | ±5 minutes |

Reverse SMS replaces the paid Twilio OTP sender for number verification. The
legacy `/onboarding/otp/*` handlers remain in the codebase for the forward-SMS
path but are not the onboarding flow.

### 2. Prerequisites

- Node.js 20 or newer and pnpm (see the root `package.json`).
- A local PostgreSQL database for migrations and the end-to-end test.
- Migration `027_phone_verifications.sql` applied.
- An Android phone running **SMS Gateway for Android**
  (`capcom6/android-sms-gateway`, Apache-2.0) with an active SIM.
- A publicly reachable HTTPS URL for the backend, or a tunnel such as
  Cloudflare Tunnel, for the gateway webhook. The gateway app requires a valid
  TLS certificate; plain HTTP is rejected.
- The three reverse-SMS environment variables from section 3.

The end-to-end test must **never** point at the live Supabase database. It
creates test users. The script refuses to run when `DATABASE_URL` contains
`supabase.co` or `supabase.com`.

### 3. Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `SMS_GATEWAY_NUMBER` | Yes | Gateway phone number in E.164, e.g. `+919876543210`. `/verify/start` answers `503 VERIFICATION_UNAVAILABLE` without it. |
| `SMS_GATEWAY_WEBHOOK_SECRET` | Yes | Signing Key from the gateway app (Settings → Webhooks → Signing Key). The webhook answers `503 WEBHOOK_NOT_CONFIGURED` without it. |
| `OTP_HMAC_SECRET` | Yes | HMAC key for the stored verification-code hash. Must be at least 32 bytes. Generate with `openssl rand -base64 32`. |
| `DATABASE_URL` | Yes | PostgreSQL connection string. Remote databases must declare `sslmode`. |
| `JWT_SECRET` | Yes | Signs normal user session tokens. |
| `DASHBOARD_JWT_SECRET` | Yes | Signs dashboard-admin tokens. Kept separate from `JWT_SECRET`. |
| `CORS_ORIGIN` | Yes | Allowed web origin, e.g. `http://localhost:3000`. |
| `GLOBAL_SALT` | Yes | Global salt for privacy-preserving contact hashing. |

Never commit `.env`, and never log the raw code, poll token, SMS text, or
sender number.

### 4. Gateway and Webhook Setup

1. Install **SMS Gateway for Android** on the gateway phone and grant the SMS
   permissions it requests (`RECEIVE_SMS` is required for inbound webhooks).
2. Disable battery optimization for the app, or Android may stop the gateway
   process while the screen is off.
3. Open the app's web interface (`http://<gateway-phone-ip>:8080`) and set the
   device credentials. The default local API uses HTTP Basic auth.
4. In the app, open **Settings → Webhooks** and copy or set the **Signing
   Key**. Put the same value in `SMS_GATEWAY_WEBHOOK_SECRET`.
5. Register the webhook against the gateway phone:

   ```bash
   curl -X POST -u <username>:<password> \
     -H "Content-Type: application/json" \
     -d '{
       "id": "sealine-verify",
       "url": "https://<backend-host>/api/v1/webhooks/sms-gateway",
       "event": "sms:received"
     }' \
     http://<gateway-phone-ip>:8080/webhooks
   ```

6. Send a test SMS to the gateway phone and confirm the backend receives
   `POST /api/v1/webhooks/sms-gateway` with a `200`. For a quick connectivity
   check, point the webhook at `https://webhook.site/<id>` first, then switch
   it to the backend.
7. To remove the webhook:

   ```bash
   curl -X DELETE -u <username>:<password> \
     http://<gateway-phone-ip>:8080/webhooks/sealine-verify
   ```

Webhook payload:

```json
{
  "event": "sms:received",
  "payload": {
    "message": "SEALINE VERIFY 7KQ2M9XA",
    "phoneNumber": "+919876543210"
  }
}
```

Headers:

- `X-Signature` — hex HMAC-SHA256 of `rawBody + X-Timestamp`
- `X-Timestamp` — Unix seconds; more than 5 minutes of clock skew is rejected

Responses:

| Status | Meaning |
| --- | --- |
| 200 | Processed, or deliberately ignored (`bad_json`, `event`, `payload`, `not_verify_sms`, `unknown_code`, `expired`) |
| 401 | Missing, wrong, or stale signature; the gateway retries |
| 503 | `SMS_GATEWAY_WEBHOOK_SECRET` is not configured |

The route is registered **above** the JSON body parser with
`express.raw({ type: "*/*", limit: "16kb" })`. Moving it below
`express.json()` breaks signature verification because the raw bytes are gone.

### 5. Endpoints

All paths are under `/api/v1`.

#### `POST /onboarding/verify/start`

Body: `{ "phoneNumber": "+919876543210", "platform": "android" | "ios" }`

| Status | Body |
| --- | --- |
| 200 | `{ verificationId, pollToken, smsText, gatewayNumber, expiresInSeconds }` |
| 400 | `INVALID_PHONE`, `INVALID_PLATFORM`, or a legal-gate error |
| 429 | `LOCKED_OUT`, `RESEND_COOLDOWN_ACTIVE`, or `RATE_LIMITED` (with `secondsRemaining`) |
| 503 | `VERIFICATION_UNAVAILABLE` |

Rate limits: 3 requests per minute per number, 10 per minute per caller IP.

#### `POST /onboarding/verify/check`

Body: `{ "verificationId": "<uuid>", "pollToken": "<token>" }`

| Status | Body |
| --- | --- |
| 200 | `{ status: "waiting" }` |
| 200 | `{ status: "wrong_number", attemptsRemaining }` |
| 200 | `{ status: "too_many_attempts", secondsRemaining }` |
| 200 | `{ status: "expired" }` |
| 200 | `{ status: "success", routing, accessToken, refreshToken, userId, sessionId, deviceId }` |
| 404 | `NO_ACTIVE_VERIFICATION` (unknown id, wrong poll token, consumed, or already used) |

The success response has the same shape as the old `/otp/verify` success, so the
mobile session code did not change. The app polls this endpoint every 2 seconds.

### 6. Testing

Static checks:

```bash
pnpm --filter @wpt/backend typecheck
pnpm --filter @wpt/backend lint
```

Unit tests (no database, 12 tests):

```bash
pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms.test.ts
```

Expected: `ALL 12 TESTS PASSED`.

End-to-end test (needs a running backend and a **local** Postgres, 17 checks):

```bash
pnpm --filter @wpt/backend dev
pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms-e2e-test.ts
```

Expected: `ALL 17 CHECKS PASSED`.

The e2e script plays the gateway phone: it signs fake `sms:received` webhooks
exactly like the SMS Gateway app, so no real SMS is required. It needs
`BASE_URL`, `DATABASE_URL`, and `SMS_GATEWAY_WEBHOOK_SECRET`, and it creates
test users.

### 7. Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| `/verify/start` returns 503 | `SMS_GATEWAY_NUMBER` is missing or not valid E.164 |
| Webhook returns 503 | `SMS_GATEWAY_WEBHOOK_SECRET` is missing |
| Webhook returns 401 | Signature is over the wrong bytes, the secret differs from the app's Signing Key, or timestamp skew exceeds 5 minutes |
| Webhook returns 200 but nothing verifies | The `event` is not `sms:received`, the sender number differs from the pending number, or the code expired |
| `/verify/check` returns 404 | Wrong `verificationId` or `pollToken`, the row was consumed, or the app restarted with an old verification |
| `OTP_HMAC_SECRET is not set` | Add a 32+ byte value to `apps/backend/.env` |
| `OTP_HMAC_SECRET must be at least 32 bytes` | Generate a longer key with `openssl rand -base64 32` |
| `ECONNREFUSED 127.0.0.1:5432` | Local Postgres is not running; start it before migrations or the e2e test |
| Gateway webhook never arrives | The phone has no outgoing internet, the URL is not HTTPS, or battery optimization stopped the app |

## Related Documentation

- `apps/web/README.md` — web routes, storage keys, relay proxies, admin UI.
- `KNOWN_ISSUES.md` — open limitations at the end of Sprint 4.
- `S4-B9-MISSED-CALL-RESEARCH.md` — why the missed-call fallback is deferred.
