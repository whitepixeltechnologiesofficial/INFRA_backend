# S4-B8 — Admin Dashboard security review

> **The dashboard changed after this review (26 Dec 2026), so the second reviewer must look at these too:**
> the dashboard now shows the evidence a reporter chose to send (at most 20 messages or 7 days); warn, restrict, ban, lift and dismiss work from the screen; there is an owner role that adds and removes admins; password reset by e-mail; a record of every action. Findings 5 and 7 below describe the old, read-only state.

**Card:** S4-B8 (Admin Dashboard)
**Prepared:** 20 Dec 2026
**Prepared by:** Jenslin (Team Beta)
**Status:** code review complete; **mandatory second sign-off pending** (not self-granted)

## Scope

- `POST /api/v1/admin/login`
- `POST /api/v1/admin/logout`
- `GET /api/v1/admin/me`
- `GET /api/v1/admin/reports`
- `POST /api/v1/moderation/{warn,restrict,ban,dismiss}`
- Web screen `apps/web/app/console/admin-console.tsx` and `admin-api.ts`

## Authentication model

- Dashboard admins live in their own table (`dashboard_admins`), separate from
  end-user accounts.
- Passwords are stored as bcrypt hashes (cost 12). Unknown emails are compared
  against a fixed dummy hash so “no such admin” and “wrong password” take the
  same time.
- Admin tokens are signed with `DASHBOARD_JWT_SECRET`, not `JWT_SECRET`, carry
  `aud: "dashboard"` and `adm: "admin"`, and have no `deviceId`/`sid` claims.
  An end-user token fails both the audience check and the signature check.
- Login is rate-limited by IP (10 per 15 minutes) and by email (5 per 15
  minutes), in addition to bcrypt cost.
- The browser stores the token in `sessionStorage` (cleared when the tab
  closes), never in `localStorage`.

## Findings

| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | Sign-out only cleared the browser token; the 8-hour JWT stayed valid on the server. | High | **Fixed.** Tokens now carry `ver`; `POST /admin/logout` increments `dashboard_admins.token_version`; every admin-protected route calls `verifyAdminSession()`, which compares the claim to the database. The web sign-out calls the endpoint before clearing locally. |
| 2 | A deleted admin’s token could remain valid until expiry. | High | **Fixed (existing).** `verifyAdminSession()` rejects a token whose admin row no longer exists. |
| 3 | Admin token and user token could be confused. | High | **Mitigated.** Separate signing key, separate audience, `adm` claim, and separate payload shape. |
| 4 | Admin login could be brute-forced. | Med | **Mitigated.** bcrypt cost 12, constant-time unknown-email path, 10/IP and 5/email limits per 15 minutes. |
| 5 | Reports list could leak message evidence or phone numbers. | High | **Mitigated.** The endpoint returns report metadata only (phone hash/group id, category, status, timestamps). No message text, evidence, or plaintext numbers. |
| 6 | Moderation actions could be forged or SQL-injected. | High | **Mitigated.** Admin identity comes from the verified token (never the body); report id is UUID-validated; SQL uses bound parameters; `moderate_report()` writes the report update and audit row in one transaction. |
| 7 | Moderation UI is not exposed on the read-only dashboard. | Low | Accepted. The routes are API-only and still require an admin session. The dashboard screen remains read-only. |

## Verification performed

Local database (`wpt-pg`), migration `029_dashboard_admin_token_version.sql`
applied, backend on `:4000`:

```text
login token: present
reports before logout: 200
me before logout: 200
logout: 200
reports after logout: 401  {"error":"INVALID_ADMIN_TOKEN"}
me after logout: 401
moderation with old token: 401
reports with new token: 200
moderation with new token (bad report): 404
db token_version: 1
```

`apps/web/scripts/admin-e2e.ts` against the same local backend:
`11 passed, 0 failed` (wrong password, unknown email, user token rejected by
audience, admin token accepted, read-only list with no evidence/message
text/phone numbers, limit, `/admin/me`).

Also run from the repo root:

```text
pnpm run typecheck   -> 6 successful, 0 failed
pnpm run lint        -> 0 errors (3 pre-existing mobile warnings)
pnpm run test        -> all backend unit suites passed
```

**Deployment note:** `029_dashboard_admin_token_version.sql` must be applied
before deploying this code. It was applied to the local `wpt-pg` database for
testing; it was **not** applied to Supabase.

## Residual risks / accepted limits

- **8-hour token lifetime.** Revocation is immediate on sign-out, but a token
  stolen and used before sign-out remains valid until the admin signs out or
  the token expires. A shorter lifetime with refresh would reduce this window;
  not changed in this card.
- **All-or-nothing revocation.** Sign-out increments one version, so it
  revokes every session for that admin, not just the current tab. This is
  deliberate and simpler than a per-token session table.
- **In-memory rate limits.** `rate-limit.ts` is per-process. With multiple
  backend instances, an attacker gets one bucket per instance; production
  should use a shared store (Redis).
- **No MFA.** Dashboard login is password-only.
- **No password reset by email.** Admin accounts are created/reset with
  `src/db/create-dashboard-admin.ts` on the server (tracked as W-09).
- **Moderation routes are live.** They are not shown in the read-only UI, but
  an admin token can call them. The second reviewer should confirm that this is
  intended for the sprint.

## Mandatory second sign-off

This review cannot be self-approved. The second reviewer should confirm:

- [ ] `DASHBOARD_JWT_SECRET` is distinct from `JWT_SECRET` and at least 32 bytes.
- [ ] Sign-out revokes the token server-side (re-run the verification above).
- [ ] Admin login rate limits are present.
- [ ] `/admin/reports` returns no message content, evidence, or plaintext phone numbers.
- [ ] Moderation SQL is parameterized and the audit row is written in the same transaction.
- [ ] The residual risks above are acceptable for this sprint.

**Second reviewer:** pending
**Date:** pending
