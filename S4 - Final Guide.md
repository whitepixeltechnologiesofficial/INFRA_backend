# S4 - Final Guide

**Merge in this order.** Each PR starts from a fresh `main`, because three of them edit `KNOWN_ISSUES.md`.

| Order | Task | Team |
| --- | --- | --- |
| 1   | C2: restore reverse SMS (steps already sent) | Charlie |
| 2   | C9: handover | Charlie |
| 3   | B1: remove OTP leftovers | Beta |
| 4   | B10: handover | Beta |
| 5   | A10: `TESTING.md` | Alpha |

The gateway phone, B9, videos and phone tests can run alongside.

---

# TEAM CHARLIE

### C2

**S4-C2: bring back reverse SMS as the only login**

Tell Team Beta first, so both teams don't do the same work. Run these from the repo folder, one line at a time.

**Step 1: make the branch**

```
git checkout main
git pull origin main
git checkout -b s4/c2-restore-reverse-sms
```

**Step 2: undo PR #100, but keep the two cleaned SQL files**

```
git revert -m 1 --no-commit f71cd7d
git checkout f71cd7d -- apps/backend/scripts/verify_all.sql apps/backend/scripts/verify_all_summary.sql
git diff --cached --shortstat
```

You must see: `23 files changed, 9 insertions(+), 1588 deletions(-)`. If you see a conflict or different numbers, stop and send us the full output.

**Step 3: check it**

```
pnpm install --frozen-lockfile
pnpm run lint
pnpm run typecheck
pnpm run test
```

Lint shows 3 old warnings, which is fine. There must be 0 errors.

**Step 4: save and upload**

```
git commit -m "S4-C2: restore reverse SMS as the only login (reverts PR #100)"
git push -u origin s4/c2-restore-reverse-sms
```

**Step 5: open the PR into** `main`

- Title: `S4-C2: restore reverse SMS (reverts PR #100)`
- Paste the Step 3 results in the PR.
- Your Charlie teammate approves it, and Team Alpha checks it before the merge.

**Step 6: test on a real Android phone**

The backend and gateway phone must be running.

1. Enter your number and tap Continue. "Verify your number" must open.
2. Tap Send SMS, then Send in Messages. You must be logged in.
3. Repeat, but send the SMS from a different number. A red message must appear.
4. Record a video with the numbers hidden and attach it to the C2 card.

**Do not** merge `OTPmethod` again.

### C9: handover

The Docmost page S4-C9 is still correct. I ran its text against the current code.

1. Follow Steps 1–3 as written.
2. In Step 4, add rows M-01 to M-09 as written, but use this for M-10:

```
| M-10 | Testing | New Chat, the conversation screen, block/report and reverse-SMS login have no recorded real-phone test on Android and iPhone yet. Their logic passes against a real backend and both bundles build. | Team Alpha's device test (S4-A9). | High | S4-C2, S4-C4–C8 |
```

3. Follow Steps 5–9, then attach the walkthrough video.

### C4–C8: only the evidence is missing

The code is on `main` and passes. Record these on two phones, with numbers hidden:

| Card | Show in the video |
| --- | --- |
| C4  | A contact who uses the app appears in New Chat; one who doesn't is not listed |
| C5  | Messages both ways, with Tamil text and emoji |
| C6  | Failed, sent, delivered and read |
| C7  | Block, the other side can't message, unblock; then a report appears in the reports list |
| C8  | The phone's row in `push_tokens` with `platform` (needs a development build with Firebase; Expo Go gives no token) |

---

# TEAM BETA

### Stop work on `OTPmethod`

Delete the branch after Charlie's C2 PR is merged.

### B1: remove the OTP leftovers

```
git checkout main
git pull origin main
git checkout -b s4/b1-remove-otp-leftovers
git rm "S4 - C4 TO C9.md" apps/backend/smoke-check.mjs apps/backend/scripts/verify_salt.cjs apps/backend/scripts/db-state.cjs apps/backend/scripts/check-columns.cjs
```

Then make these edits:

1. `README.md`**:** delete the `SMOKE_BASE` row. Replace the `OTP_HMAC_SECRET` row with:

```
| OTP_HMAC_SECRET | Generate a strong private secret; it hashes the reverse-SMS code (old name, no OTP is used) |
```

2. `apps/backend/.env.example`**:** delete `SMOKE_BASE=` and the comment above it. Replace the 4 comment lines above `OTP_HMAC_SECRET=` with:

```
# Key that hashes the reverse-SMS verification code before it is stored.
# The name is old (it says OTP), but there is no OTP any more. Keep the name:
# the live server already uses it.
# Required - reverse-SMS login fails without it. At least 32 characters.
```

**Don't rename or delete** `OTP_HMAC_SECRET`**.** Reverse SMS needs it.

Check and upload:

```
pnpm run lint
pnpm run typecheck
pnpm run test
git add -A
git status
git commit -m "S4-B1: remove OTP leftovers and stale scripts"
git push -u origin s4/b1-remove-otp-leftovers
```

`git status` must show 5 deleted and 2 changed files.

**Also owed on the B1 card:**

- A video of the 12 unit tests and the 17 checks.
- A Supabase screenshot of this query. Neither result may be empty:

```
select to_regclass('public.phone_verifications'), to_regclass('public.contact_matches');
```

### B9: the research is done

The gateway app we use has no missed-call event. Another app, httpSMS, can report a missed call to a server. Post this on the card:

```
S4-B9 research result (15 Dec 2026)
- Our gateway app (SMS Gateway for Android): no missed-call event.
- httpSMS (open source, AGPL-3.0): has a "message.call.missed" webhook event.
- Self-hosting httpSMS needs a Firebase project, an email service, a database and Docker.
- Not tested: whether the event gives the caller's full number for every SIM.
- Recommendation: possible, but not for this sprint. Logged as W-10.
Sources: docs.sms-gate.app/features/webhooks, docs.httpsms.com/webhooks/introduction, github.com/NdoleStudio/httpsms
```

### B10: handover

The current backend README is wrong. It says the code has 4 digits (it has 8 characters) and leaves out settings the server needs.

```
git checkout main
git pull origin main
git checkout -b s4/b10-handover
```

**1.** Replace all of `apps/backend/README.md` with:

````markdown
# Sealine Backend (`apps/backend`)

## What this part does

The HTTP and live-connection (Socket.IO) server for the phone app and the web app.

- **Login by reverse SMS (S4-B1). There is no OTP.** The user's phone sends an SMS to our gateway phone. The server checks the code AND that the SMS came from the number the user typed.
- **Web linking** by QR code, one browser per account (S4-B3, S4-B4).
- **Contact matching** with hashed numbers (S4-B5).
- **Message relay**: stores and forwards ciphertext, 4 message states, offline queue, groups up to 70 members.
- **Block, report, moderation** and the read-only **Admin Dashboard** API (S4-B8).
- **Push token registration** (S4-C8). Sending pushes is not built.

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

Test-only switches (`ALLOW_DESTRUCTIVE_DB`, `REBUILD_ADMIN_URL`, `BASE_URL`, `DEBUG_ADMIN_TOKEN_SECRET`) are explained in `.env.example`. Leave them empty on the live server.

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
| `src/routes/push.ts` | Push token register / unregister |
| `src/ws/` | Live connections and the offline queue |
| `src/db/create-dashboard-admin.ts` | Creates an admin login |

## How it talks to the rest (APIs / sockets / packages it uses)

- REST: `/api/v1/…` with `onboarding`, `profile`, `contacts`, `relay`, `prekeys`, `linking`, `blocks`, `reports`, `moderation`, `push`, `admin`, `webhooks/sms-gateway`.
- Socket.IO, path `/realtime`: `/linking` for the QR screen, default namespace for logged-in devices (`message`, `message_status`, `force_logout`).
- Packages: `@wpt/shared` (limits, API version), `@wpt/crypto` (tests only; the server never decrypts).

## Tests (exact commands + what passing looks like)

`pnpm run lint`, `pnpm run typecheck`, `pnpm run test` → no errors, `0 failed`.

Reverse SMS end to end, backend running on a LOCAL database: `pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms-e2e-test.ts` → `ALL 17 CHECKS PASSED`.

All other tests: see `TESTING.md` in the repo root.

## Not finished / known limits

See `KNOWN_ISSUES.md`. The big ones for login:
- One gateway phone: if it is off, nobody can log in, and no alarm is sent (W-12).
- Users who cannot send an SMS have no other way in (W-10).
- The old tables `otp_verifications` and `sms_outbox` are still in the database but nothing uses them (W-13).
````

**2.** In `KNOWN_ISSUES.md`, replace row W-10 with the first line below. Add the other two directly under W-11:

```
| W-10 | Verification | No fallback for users who cannot send an SMS. A missed-call fallback is possible with the open-source httpSMS app; see the S4-B9 card comment. Not built. | Try to verify on a SIM with no SMS balance. | Med | S4-B9 |
| W-12 | Verification | One gateway phone receives every login SMS. If it is off or has no internet, nobody can log in, and no alarm is sent. | Turn the gateway app off and try to log in: the app stays on "Waiting". | High | S4-B1 |
| W-13 | Verification | The old tables `otp_verifications` and `sms_outbox` and their schema files are unused since OTP was removed. Dropping them needs a migration approved by management. | Search the backend for `otpVerifications`: only the schema files and the local debug page (`routes/debug.ts`) mention it. | Low | S4-B1 |
```

**3.** In `apps/web/README.md`, change `W-01 to W-11` to `W-01 to W-13`.

**4.** Upload, open the PR, and attach the walkthrough video:

```
git add apps/backend/README.md apps/web/README.md KNOWN_ISSUES.md
git commit -m "S4-B10: web + reverse-SMS handover docs"
git push -u origin s4/b10-handover
```

---

# TEAM ALPHA

### A2: gateway phone, one new step

The gateway app's own help page says RCS messages don't trigger its SMS webhook. A login message that arrives as RCS would leave the user waiting forever.

1. On the gateway phone, open Google Messages → profile picture → Messages settings → RCS chats, and turn it **off**.
2. Log in once from an Android phone and once from an iPhone.
3. Add this step to the "Gateway phone runbook" page in Docmost.
4. Comment 5 delivery times on the B1 card.

### A4: redo after C2 and the B1 cleanup are merged

```
git checkout main
git pull origin main
pnpm install
git grep -nE "otp/(send|verify|start|confirm)|TWILIO|Twilio" -- apps/backend/src apps/mobile
```

You must see only these 4 lines:

- A comment in `rate-limit.ts`.
- A comment in `onboarding.ts`.
- Two lines in `reverse-sms-e2e-test.ts`, which prove the old route is gone.

Anything else is a **FAIL**, even if Beta says it's fine. Then run the 12 unit tests and 17 checks, and comment the result on B1.

### A8: verify comments on every card

- **Alpha checks:** B2–B9 and C2–C5.
- **Beta checks:** C6, C7 and C8, because Satheesh built those.

| Card | Script | Must pass |
| --- | --- | --- |
| B3  | web `linking-e2e.ts` | 17  |
| B4  | web `session-e2e.ts` | 11  |
| B5  | web `contacts-e2e.ts` | 12  |
| B6  | web `messaging-e2e.ts` | 14  |
| B7  | web `crypto-check.ts` | 7   |
| B8  | web `admin-e2e.ts` | 11  |
| C4  | mobile `contacts-e2e.ts` | 6   |
| C5  | mobile `messaging-e2e.ts` | 23  |
| C6  | mobile `status-e2e.ts` | 18  |
| C7  | mobile `moderation-e2e.ts` | 11  |
| C8  | mobile `push-e2e.ts` | 8   |

- **B2:** the web build must pass.
- **B9:** the research comment must exist.
- **C2 and C3:** check on a phone.

Comment template:

```
Verify result: PASS / FAIL
Checked by: (team)   Commit: (first 7 letters)
Script and result:
Evidence video watched: yes / no
Problems found:
```

A card without its video goes back to In Progress.

### A9: real-phone test

Run the 13-row table from the Docmost page on Android, then on Samson's iPhone. Do this after C2 is merged and RCS is off. Post the filled table on the card.

### TEST-3.1: both old bugs now pass in my script test

- Logging in on a new phone logs the old phone out.
- A wrong QR scan no longer disturbs the browser.

Confirm both on real phones during A9, then close the card.

### A10: handover

```
git checkout main
git pull origin main
git checkout -b s4/a10-handover
```

**1.** Create `TESTING.md` in the repo root:

````markdown
# Testing (Team Alpha handover)

## What this part does

How to prove the chat app still works: automatic checks on every PR, end-to-end scripts against a LOCAL database, and the real-phone test. Login is by reverse SMS; there is no OTP.

## How to run it (exact commands)

Quick checks, same as CI, from the repo root:

```
pnpm install
pnpm run lint
pnpm run typecheck
pnpm run test
```

End-to-end scripts (Windows PowerShell):

1. Build an empty local database. It is called `wpt_rebuild_check` and is deleted and rebuilt each time:

```
$env:REBUILD_ADMIN_URL="postgres://postgres:postgres@localhost:5432/postgres"
pnpm --filter @wpt/backend exec node scripts/db-rebuild-check.mjs
```

2. In `apps/backend/.env` set `DATABASE_URL=postgres://postgres:postgres@localhost:5432/wpt_rebuild_check` and `ALLOW_DESTRUCTIVE_DB=1`, and fill in the secrets.
3. Terminal 1: `pnpm --filter @wpt/backend dev`
4. Terminal 2: set the variables from the next section, then run the scripts **one at a time, 65 seconds apart**.

Never point these at Supabase. They create and delete test accounts.

## Environment variables (name — what it is — where the value comes from; NO real values)

Set these in terminal 2 with `$env:NAME="value"`. Each must be the same as in `apps/backend/.env`.

| Name | What it is | Needed by |
|---|---|---|
| `DATABASE_URL` | The LOCAL test database | backend scripts, `admin-e2e` |
| `JWT_SECRET`, `DASHBOARD_JWT_SECRET` | Token signing keys | backend scripts, `admin-e2e` |
| `SMS_GATEWAY_WEBHOOK_SECRET` | Signs the pretend gateway SMS | every script that logs in |
| `GLOBAL_SALT` | Hashes phone numbers | both `contacts-e2e` scripts |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | A test admin you create locally with `src/db/create-dashboard-admin.ts` | `admin-e2e` |

## Main files (path — one line each)

| Path | What it is |
|---|---|
| `.github/workflows/ci.yml` | Lint, typecheck (all 6 packages, mobile included) and unit tests on every PR |
| `apps/backend/scripts/db-rebuild-check.mjs` | Builds the database from empty |
| `apps/backend/src/verification/reverse-sms-e2e-test.ts` | Reverse-SMS login |
| `apps/backend/src/db/*-e2e-test.ts` | Routes, relay, status, groups, offline queue, keys |
| `apps/web/scripts/*-e2e.ts` | Web end-to-end scripts |
| `apps/mobile/scripts/*-e2e.ts` | Mobile end-to-end scripts |
| `MANUAL_TESTING_GUIDE.md`, `postman/` | Testing by hand |

## How it talks to the rest (APIs / sockets / packages it uses)

The scripts act like real phones and browsers: they call `http://localhost:4000/api/v1`, open the `/realtime` socket, and play the gateway phone by sending a signed request to `/webhooks/sms-gateway`. No real SMS is sent.

A real login needs the gateway phone: Docmost page "Gateway phone runbook".

## Tests (exact commands + what passing looks like)

`pnpm --filter @wpt/backend exec tsx <file>`:

| File | Passing |
|---|---|
| `src/verification/reverse-sms-e2e-test.ts` | `ALL 17 CHECKS PASSED` |
| `src/db/routes-e2e-test.ts` | `47 passed, 0 failed` |
| `src/db/relay-pipeline-e2e-test.ts` | `31 passed, 0 failed` |
| `src/db/message-status-e2e-test.ts` | `61 passed, 0 failed` |
| `src/db/group-fanout-e2e-test.ts` | `50 passed, 0 failed` |
| `src/db/offline-queue-e2e-test.ts` | `30 passed, 0 failed` |
| `src/db/prekeys-e2e-test.ts` | `28 passed, 0 failed` |
| `src/db/x3dh-session-e2e-test.ts` | `7 passed, 0 failed` |

`pnpm --filter @wpt/web exec tsx scripts/<file>`: `linking-e2e.ts` 17, `session-e2e.ts` 11, `contacts-e2e.ts` 12, `messaging-e2e.ts` 14, `admin-e2e.ts` 11, `crypto-check.ts` 7.

`pnpm --filter sealine-mobile exec tsx scripts/<file>`: `contacts-e2e.ts` 6, `messaging-e2e.ts` 23, `status-e2e.ts` 18, `moderation-e2e.ts` 11, `push-e2e.ts` 8.

`RATE_LIMITED` or `429` means you ran two scripts too close together. Wait 65 seconds and run it again.

## Not finished / known limits

See `KNOWN_ISSUES.md`, rows T-01 to T-05.
````

**2.** Add these at the end of `KNOWN_ISSUES.md`:

```
| T-01 | Real phones | The 13-row real-phone test (Android and iPhone) is not recorded as complete. | See the table on the S4-A9 card. | High | S4-A9 |
| T-02 | Gateway phone | If RCS chat is on, a login message can arrive as RCS and the gateway app never sees it. RCS must be off on the gateway phone. Not yet tested with an iPhone sender. | Turn RCS on on the gateway phone and send the login message from a phone with RCS. | High | S4-A2 |
| T-03 | CI | CI runs lint, typecheck and unit tests only. The end-to-end scripts need a database and are run by hand. | Read `.github/workflows/ci.yml`. | Med | S4-A5 |
| T-04 | Test scripts | The login limit per network stops scripts that run back to back. | Run two end-to-end scripts without waiting: `429`. | Low | S4-A3 |
| T-05 | Secrets | Old passwords are still in the git history. Changing them at the provider has to be confirmed by management. | Look at the deleted files in old commits. | High | S4-A1 |
```

**3.** Upload, open the PR, and attach the walkthrough video:

```
git add TESTING.md KNOWN_ISSUES.md
git commit -m "S4-A10: testing handover"
git push -u origin s4/a10-handover
```

### A1: last of all

When every PR is merged, delete all remaining branches. `git branch -r` must show only `main`.

---