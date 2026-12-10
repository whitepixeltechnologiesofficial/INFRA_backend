# Sprint 4 — TEAM BETA ONLY (S4-B1)

Extracted from Tasks.txt. The Team Charlie / S4-C1 page is intentionally excluded.
Source lines: 7-56 (READ FIRST) and 58-1623 (S4-B1). Code blocks are copy-pasted exactly.

## KEY FACTS — read this first

- **Branch:** `s4/b1-reverse-sms` · **Deadline:** Mon 7 Dec 2026, 11:59 PM · **Do this first** (S4-C2 depends on it).
- **The code:** 8 characters from `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (no 0/O/1/I/L). The app sees it once as `SEALINE VERIFY <code>` (`smsText`).
- **Storage — remember this one:** `code_hash` = HMAC-SHA256 of the uppercase 8-character code, keyed by `OTP_HMAC_SECRET`, stored as hex. **The raw code is never stored or logged.** There is no raw-code column.
- **Poll token:** the app holds the raw token; the DB stores only `poll_token_hash` = SHA-256 hex.
- **Timers:** 10-minute expiry · 30-second resend cooldown · 3 SMS from a wrong number → `failed` + 30-second lockout.
- **Gateway config:** `SMS_GATEWAY_NUMBER` (E.164) + `SMS_GATEWAY_WEBHOOK_SECRET`. Signature: HMAC-SHA256(`rawBody` + `X-Timestamp`), hex, in `X-Signature`; timestamps more than 5 minutes off are rejected.
- **Check results:** `waiting` / `wrong_number` / `too_many_attempts` / `expired` / `success`. Success can be collected **once**; after that → 404 `NO_ACTIVE_VERIFICATION`.
- **Gates to pass:** unit `ALL 12 TESTS PASSED` → DB rebuild `ALL MIGRATIONS OK` (incl. 027) → e2e `ALL 17 CHECKS PASSED` **twice** → typecheck + lint clean.
- **Never:** run tests against Supabase, commit `.env`, log code/SMS text/poll token/phone numbers, or register the webhook below the JSON body parser.

## PLAKA CARD — the actual board card for S4-B1

**Team Beta · Must have · DO FIRST (S4-C2 depends on it)**
**Branch:** `s4/b1-reverse-sms`
**Docmost:** WPT 101 - A › Sprint 4 – Helping Docs › Team Beta › S4-B1
**Board progress:** 0/17 — nothing ticked yet.

**WHAT**
Replace OTP with reverse SMS: the user's phone sends `SEALINE VERIFY <code>` to our gateway phone, and the backend checks the code and that the sender is the typed number. Adds table `phone_verifications` (migration 027), routes `POST /onboarding/verify/start` and `POST /onboarding/verify/check`, and webhook `POST /webhooks/sms-gateway`. Removes `/otp/send`, `/otp/verify` and the Twilio sender.

**DONE WHEN**
- PR merged into `main`
- Migration 027 applied on Supabase (screenshot on this card)
- Evidence video: unit tests `ALL 12 TESTS PASSED` + e2e `ALL 17 CHECKS PASSED`

All code, commands and checks are on the Docmost page. Follow it exactly.

### Checklist — 17 items, in WORK order

Planka displays them in a strange visual order (Step 1, Evidence video, Step 16, 15 … 2). Ignore that display order. Do the Docmost steps 1 → 16 top to bottom and tick each one as you finish it.

- [ ] 1. Step 1 – Create branch `s4/b1-reverse-sms`
- [ ] 2. Step 2 – Migration 027 + README line
- [ ] 3. Step 3 – Drizzle schema + `schema.ts` export
- [ ] 4. Step 4 – `verification/reverse-sms.ts`
- [ ] 5. Step 5 – Unit tests: `ALL 12 TESTS PASSED`
- [ ] 6. Step 6 – `routes/sms-gateway-webhook.ts`
- [ ] 7. Step 7 – `onboarding.ts` edits 7a + 7b
- [ ] 8. Step 8 – `app.ts` edits 8a + 8b (webhook ABOVE body parser)
- [ ] 9. Step 9 – `git rm` the 3 OTP files
- [ ] 10. Step 10 – `.env.example` updated
- [ ] 11. Step 11 – typecheck + lint: no errors
- [ ] 12. Step 12 – DB rebuild check: `ALL MIGRATIONS OK`
- [ ] 13. Step 13 – Backend running on local DB
- [ ] 14. Step 14 – e2e: `ALL 17 CHECKS PASSED` (twice)
- [ ] 15. Step 15 – Commit, push, PR merged by teammate
- [ ] 16. Step 16 – Migration 027 on Supabase + deployed env vars
- [ ] 17. Evidence video uploaded to Attachments

## DOCMOST PAGE 1 of 3 — `Sprint 4 – Helping Docs` › **READ FIRST**

---

# Sprint 4 — READ FIRST

**Deadline: Monday, 7 December 2026, 11:59 PM.** This is the final sprint of the internship.

## How Sprint 4 works
Every task has its own page in Docmost with **everything you need**: the exact files, the exact code, and the exact commands. **Your job is to execute the steps in order, exactly as written.** You do not need to design or invent anything.

1. Open your card on Planka. Read the WHAT and the DONE WHEN.
2. Open the card's Docmost page and do the steps **in order, top to bottom**.
3. Tick each step on the card's checklist as you finish it.
4. If a step fails, look at **IF IT FAILS** at the end of the page first.
5. Still stuck after 20 minutes? Write a comment on the Planka card with: the step number, the exact command, and a screenshot of the error. Then move to your next card that doesn't depend on this one.

## Golden rules
- **Copy code exactly.** Use the copy button on each code block. Do not retype it, "improve" it, rename things or reformat it.
- **One card = one branch = one PR.** The branch name is given on each page.
- **Never push to `main` directly.** Every change goes through a PR.
- **PR approval:** your teammate on the same team reviews and approves. Twice a day an automatic check reviews every merge into `main`; anything wrong is reported on your card and you fix it.
- **Never put real secrets in git.** `.env` files stay on your machine. Only `.env.example` (no values) goes into git.
- **Never run test scripts against the live Supabase database** unless a step says so. Tests use your **local** Postgres.
- **Evidence:** every card needs a short screen recording (1–3 min) showing the VERIFY step passing. Upload it to the card's **Attachments** on Planka.
- **Done means merged.** A card is done only when its PR is merged into `main` and the evidence video is on the card.

## Order of work
Each team does its cards **from top to bottom**. Two cards come first because others depend on them:
- **S4-B1** (Team Beta): reverse-SMS backend. **S4-C2** (Team Charlie) needs it.
- **S4-C1** (Team Charlie): crypto interface. **S4-B7** (Team Beta) needs it.

## Before your first card (once)
Open a terminal in the repo folder and run:
```
git checkout main
git pull origin main
pnpm install
```
Check that you have:
- Node.js 20 or newer: `node -v`
- pnpm: `pnpm -v`
- A **local** Postgres running (the same one used for `db-rebuild-check` in Sprint 3.5)

## Words used in the pages
- **Repo root**: the top folder of the project (it contains `pnpm-workspace.yaml`).
- **"Replace the whole file"**: select everything in the file (Ctrl+A), delete it, then paste the new content.
- **"Create a new file"**: create it at exactly that path. Folders that don't exist yet must be created.

Contact for the company: contactus@whitepixeltechnologies.in · www.whitepixeltechnologies.in
## DOCMOST PAGE 2 of 3 — `Sprint 4 – Helping Docs` › Team Beta › **S4-B1** (part 1 of 3, paste all three parts into ONE page, in order)

---

# S4-B1 — Reverse-SMS verification (backend)

**Team:** Beta (Pravan & Jenslin) · **Priority:** Must have · **Do this FIRST** (S4-C2 depends on it)
**Branch:** `s4/b1-reverse-sms` · **Due:** 7 Dec 2026

## WHAT
Replace OTP phone verification with **reverse SMS**: the user's phone sends an SMS like `SEALINE VERIFY 7KQ2M9XA` to our gateway phone. The gateway forwards it to our backend. The backend checks the code **and** that the SMS came from the number the user typed. If both match, the user is logged in exactly like a successful OTP before.

This card builds the backend only: a new table, two routes (`/onboarding/verify/start`, `/onboarding/verify/check`), one webhook (`/webhooks/sms-gateway`), and tests. It removes `/otp/send`, `/otp/verify` and the paid Twilio sender.

## WHY THIS MATTERS
Sending OTP SMS costs money for every user, forever. Receiving SMS is free, so WPT pays nothing to verify numbers. It is also stronger than OTP: the network itself sets the sender number, so it proves the SIM is in that phone.

## REFERENCE
- Decision: Sprint 4 planning, 3 Dec 2026 (replaces the OTP flow in PRD/TAD onboarding; documents are updated separately)
- Kept from LOGIN-3.6: 30 s lockout and 30 s resend cooldown, same error names (`LOCKED_OUT`, `RESEND_COOLDOWN_ACTIVE`)
- Success response is the same shape as the old `/otp/verify` success, so the mobile session code does not change
- Gateway app: "SMS Gateway for Android" (open source). Webhook signature = HMAC-SHA256 of (raw body + `X-Timestamp`), hex, in `X-Signature`

## HOW IT WORKS (read once)
```
App                         Backend                          Gateway phone
 |-- POST verify/start ----->|  makes code, stores HMAC only
 |<-- smsText, gatewayNumber,|
 |    verificationId, pollToken
 |  opens Messages app, user taps Send  ----- SMS ------------>|
 |                           |<-- POST webhooks/sms-gateway ---|  (signed)
 |                           |  code ok + sender == typed number -> "verified"
 |-- POST verify/check ----->|  (every 2 s)
 |<-- status: success + tokens (only once)
```
Statuses from `verify/check`: `waiting`, `wrong_number` (with `attemptsRemaining`), `too_many_attempts` (with `secondsRemaining`), `expired`, `success`. Unknown id, wrong token or already used → **404** `NO_ACTIVE_VERIFICATION`.

## DEPENDS ON
Nothing. Start now.

## STEPS

### Step 1 — Branch
From the repo root:
```
git checkout main
git pull origin main
git checkout -b s4/b1-reverse-sms
```

### Step 2 — New migration
**Create a new file** `apps/backend/src/db/migrations/027_phone_verifications.sql`:
```sql
-- ============================================================
-- 027: phone_verifications (Sprint 4, card S4-B1)
--
-- Reverse-SMS number verification replaces the OTP flow.
-- The user's phone SENDS an SMS ("SEALINE VERIFY <code>") to our
-- gateway number. The gateway forwards it to the backend, which
-- checks the code AND that the sender number is the number the
-- user typed.
--
-- One row per verification attempt.
--   code_hash        HMAC-SHA256 of the 8-character code (raw code never stored)
--   poll_token_hash  SHA-256 of the secret the app uses to ask for the result
--   status           pending -> verified -> consumed
--                    pending -> failed   (3 SMS from a wrong number)
--                    pending -> expired  (10 minutes passed)
--
-- otp_verifications and sms_outbox are NOT dropped here. They stay
-- unused until the TAD is updated.
--
-- Safe to run twice.
-- ============================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.phone_verifications (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    phone_number     varchar(20) NOT NULL,
    code_hash        text        NOT NULL,
    poll_token_hash  text        NOT NULL,
    platform         public.platform NOT NULL,
    status           varchar(20) NOT NULL DEFAULT 'pending',
    mismatch_count   integer     NOT NULL DEFAULT 0,
    locked_until     timestamptz,
    created_at       timestamptz NOT NULL DEFAULT now(),
    expires_at       timestamptz NOT NULL,
    verified_at      timestamptz,
    CONSTRAINT phone_verifications_status_check
        CHECK (status IN ('pending', 'verified', 'consumed', 'failed', 'expired')),
    CONSTRAINT phone_verifications_platform_check
        CHECK (platform IN ('android', 'ios'))
);

CREATE INDEX IF NOT EXISTS phone_verifications_phone_number_idx
    ON public.phone_verifications (phone_number);

CREATE INDEX IF NOT EXISTS phone_verifications_expires_at_idx
    ON public.phone_verifications (expires_at);

-- Only one PENDING row may hold a given code.
CREATE UNIQUE INDEX IF NOT EXISTS phone_verifications_pending_code_uidx
    ON public.phone_verifications (code_hash)
    WHERE status = 'pending';

COMMIT;
```
Then open `apps/backend/src/db/migrations/README.md` and add this line at the very end:
```
027: Team Beta, card S4-B1 (phone_verifications, reverse-SMS)
```

### Step 3 — Drizzle schema
**Create a new file** `apps/backend/src/db/phone-verifications-schema.ts`:
```ts
/**
 * S4-B1 — phone_verifications table (reverse-SMS number verification).
 *
 * Matches migration 027_phone_verifications.sql exactly.
 * The raw 8-character code is NEVER stored — only its HMAC.
 */

import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  integer,
  index,
} from "drizzle-orm/pg-core";
import { platformEnum } from "./devices-schema.js";

export const phoneVerifications = pgTable(
  "phone_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** Number the user typed, E.164. */
    phoneNumber: varchar("phone_number", { length: 20 }).notNull(),

    /** HMAC-SHA256 hex of the code. */
    codeHash: text("code_hash").notNull(),

    /** SHA-256 hex of the poll token the app holds. */
    pollTokenHash: text("poll_token_hash").notNull(),

    /** "android" or "ios" — the phone being verified. */
    platform: platformEnum("platform").notNull(),

    /** pending | verified | consumed | failed | expired */
    status: varchar("status", { length: 20 }).notNull().default("pending"),

    /** SMS received with the right code but from a different number. */
    mismatchCount: integer("mismatch_count").notNull().default(0),

    /** Set when status becomes "failed": no new start until this time. */
    lockedUntil: timestamp("locked_until", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),

    verifiedAt: timestamp("verified_at", { withTimezone: true }),
  },
  (table) => [
    index("phone_verifications_phone_number_idx").on(table.phoneNumber),
    index("phone_verifications_expires_at_idx").on(table.expiresAt),
  ],
);
```
Open `apps/backend/src/db/schema.ts`. Find this line:
```ts
export { smsOutbox } from "./sms-outbox-schema.js";
```
Add this new line **right below it**:
```ts
export { phoneVerifications } from "./phone-verifications-schema.js";
```

### Step 4 — Helper functions
**Create a new file** `apps/backend/src/verification/reverse-sms.ts` (the `verification` folder is new):
```ts
/**
 * S4-B1 — Reverse-SMS verification helpers (pure functions, no database).
 *
 * Flow:
 *   1. App calls POST /onboarding/verify/start. Server makes a code.
 *   2. The user's phone sends "SEALINE VERIFY <code>" to our gateway number.
 *   3. The gateway (SMS Gateway for Android app) POSTs the SMS to our webhook.
 *   4. Server checks the code AND that the sender is the number the user typed.
 *
 * Everything here is deterministic and unit-tested in reverse-sms.test.ts.
 */

import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

/** Text in front of the code. Change here only if the app is renamed. */
export const VERIFY_SMS_PREFIX = "SEALINE VERIFY";

/** Code length. 31 possible characters per position -> 31^8 ≈ 8.5 x 10^11 codes. */
export const VERIFY_CODE_LENGTH = 8;

/** No 0/O, 1/I/L — easy to read if the user ever has to check it. */
export const VERIFY_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

/** How long a verification stays open. */
export const VERIFY_TTL_MS = 10 * 60_000;

/** SMS from a wrong number allowed before the attempt fails. */
export const VERIFY_MAX_MISMATCHES = 3;

/** Lockout after a failed attempt (same as LOGIN-3.6). */
export const VERIFY_LOCKOUT_MS = 30_000;

/** Wait between two starts for the same number (same as the old OTP resend). */
export const VERIFY_RESEND_COOLDOWN_MS = 30_000;

/** Webhook timestamps older/newer than this are rejected (replay protection). */
export const WEBHOOK_MAX_SKEW_SECONDS = 5 * 60;

/** Make a random code, uniform over the alphabet. */
export function generateVerifyCode(): string {
  let code = "";
  for (let i = 0; i < VERIFY_CODE_LENGTH; i++) {
    code += VERIFY_CODE_ALPHABET[randomInt(0, VERIFY_CODE_ALPHABET.length)];
  }
  return code;
}

/** The exact SMS text the app pre-fills. */
export function buildVerifySmsText(code: string): string {
  return `${VERIFY_SMS_PREFIX} ${code}`;
}

/**
 * Find the code inside a received SMS.
 * Accepts extra spaces, lower case, and text before/after (some phones add a signature).
 * Returns the code in upper case, or null.
 */
export function parseVerifyCode(smsText: string): string | null {
  const prefix = VERIFY_SMS_PREFIX.split(/\s+/).join("\\s+");
  const re = new RegExp(`${prefix}\\s+([A-Za-z0-9]{${VERIFY_CODE_LENGTH}})(?![A-Za-z0-9])`, "i");
  const m = re.exec(smsText);
  const raw = m?.[1];
  if (!raw) return null;
  const code = raw.toUpperCase();
  for (const ch of code) {
    if (!VERIFY_CODE_ALPHABET.includes(ch)) return null;
  }
  return code;
}

/** HMAC of the code, keyed by OTP_HMAC_SECRET (same key the OTP flow used). */
export function hashVerifyCode(code: string, secret: string): string {
  return createHmac("sha256", secret).update(code.toUpperCase()).digest("hex");
}

/**
 * Key for hashing verify codes. Same env var the OTP flow used, so existing
 * deployments need no new secret for this part.
 */
export function verifyCodeSecret(): string {
  const secret = process.env.OTP_HMAC_SECRET;
  if (!secret) {
    throw new Error("OTP_HMAC_SECRET is not set. Generate one with: openssl rand -base64 32");
  }
  if (new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error("OTP_HMAC_SECRET must be at least 32 bytes. Generate one with: openssl rand -base64 32");
  }
  return secret;
}

/** A random secret only the app knows. Used to ask for the result. */
export function generatePollToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashPollToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Constant-time compare of two hex strings. */
export function hexEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "hex");
  const bBuf = Buffer.from(b, "hex");
  if (aBuf.length === 0 || aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

/**
 * Normalize the SENDER number the gateway reports.
 * Carriers sometimes drop the "+" or the country code, so if the plain parse
 * fails we retry using the country of the number the user typed.
 */
export function normalizeSender(sender: string, claimedE164: string): string | null {
  const claimed = parsePhoneNumberFromString(claimedE164);
  const country: CountryCode | undefined = claimed?.country;

  const tries: Array<() => ReturnType<typeof parsePhoneNumberFromString>> = [
    () => parsePhoneNumberFromString(sender),
    () => (country ? parsePhoneNumberFromString(sender, country) : undefined),
    () => (/^\d{8,15}$/.test(sender) ? parsePhoneNumberFromString(`+${sender}`) : undefined),
  ];

  for (const attempt of tries) {
    const parsed = attempt();
    if (parsed && parsed.isValid()) return parsed.format("E.164");
  }
  return null;
}

/** True only if the sender is exactly the claimed number. */
export function senderMatches(sender: string, claimedE164: string): boolean {
  const normalized = normalizeSender(sender, claimedE164);
  return normalized !== null && normalized === claimedE164;
}

/**
 * Check the gateway webhook signature.
 * SMS Gateway for Android signs: HMAC-SHA256(signingKey, rawBody + X-Timestamp), hex.
 */
export function verifyWebhookSignature(args: {
  rawBody: Buffer;
  signatureHex: string | undefined;
  timestamp: string | undefined;
  secret: string;
  nowSeconds?: number;
}): boolean {
  const { rawBody, signatureHex, timestamp, secret } = args;
  if (!signatureHex || !timestamp || !/^\d{1,12}$/.test(timestamp)) return false;
  if (!/^[0-9a-fA-F]{64}$/.test(signatureHex)) return false;

  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > WEBHOOK_MAX_SKEW_SECONDS) return false;

  const expected = createHmac("sha256", secret)
    .update(Buffer.concat([rawBody, Buffer.from(timestamp, "utf8")]))
    .digest("hex");
  return hexEqual(expected, signatureHex.toLowerCase());
}
```

### Step 5 — Unit tests for the helpers
**Create a new file** `apps/backend/src/verification/reverse-sms.test.ts`:
```ts
/**
 * S4-B1 — unit tests for the reverse-SMS helpers. No database needed.
 * Run: pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms.test.ts
 */

import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import {
  VERIFY_CODE_ALPHABET,
  VERIFY_CODE_LENGTH,
  buildVerifySmsText,
  generatePollToken,
  generateVerifyCode,
  hashPollToken,
  hashVerifyCode,
  hexEqual,
  normalizeSender,
  parseVerifyCode,
  senderMatches,
  verifyWebhookSignature,
} from "./reverse-sms.js";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

console.log("S4-B1 reverse-SMS helpers");

test("code has the right length and alphabet", () => {
  for (let i = 0; i < 500; i++) {
    const c = generateVerifyCode();
    assert.equal(c.length, VERIFY_CODE_LENGTH);
    for (const ch of c) assert.ok(VERIFY_CODE_ALPHABET.includes(ch));
  }
});

test("SMS text round-trips through the parser", () => {
  const c = generateVerifyCode();
  assert.equal(parseVerifyCode(buildVerifySmsText(c)), c);
});

test("parser accepts lower case, extra spaces and extra text", () => {
  assert.equal(parseVerifyCode("sealine   verify   abcd2345"), "ABCD2345");
  assert.equal(parseVerifyCode("Hi! SEALINE VERIFY ABCD2345\nSent from my phone"), "ABCD2345");
});

test("parser rejects wrong length, banned characters and missing prefix", () => {
  assert.equal(parseVerifyCode("SEALINE VERIFY ABC2345"), null); // 7 chars
  assert.equal(parseVerifyCode("SEALINE VERIFY ABCD23456"), null); // 9 chars
  assert.equal(parseVerifyCode("SEALINE VERIFY ABCD2340"), null); // 0 not allowed
  assert.equal(parseVerifyCode("VERIFY ABCD2345"), null);
  assert.equal(parseVerifyCode(""), null);
});

test("code hash is stable and case-insensitive", () => {
  const s = "x".repeat(40);
  assert.equal(hashVerifyCode("abcd2345", s), hashVerifyCode("ABCD2345", s));
  assert.notEqual(hashVerifyCode("ABCD2345", s), hashVerifyCode("ABCD2346", s));
});

test("poll tokens are random and hash consistently", () => {
  const a = generatePollToken();
  const b = generatePollToken();
  assert.notEqual(a, b);
  assert.ok(hexEqual(hashPollToken(a), hashPollToken(a)));
  assert.ok(!hexEqual(hashPollToken(a), hashPollToken(b)));
});

test("sender normalization handles carrier formats (India)", () => {
  const claimed = "+919876543210";
  assert.equal(normalizeSender("+919876543210", claimed), claimed);
  assert.equal(normalizeSender("919876543210", claimed), claimed);
  assert.equal(normalizeSender("09876543210", claimed), claimed);
  assert.equal(normalizeSender("9876543210", claimed), claimed);
  assert.equal(normalizeSender("+91 98765 43210", claimed), claimed);
});

test("sender match is exact", () => {
  assert.ok(senderMatches("9876543210", "+919876543210"));
  assert.ok(!senderMatches("9876543211", "+919876543210"));
  assert.ok(!senderMatches("AD-SEALIN", "+919876543210"));
  assert.ok(!senderMatches("", "+919876543210"));
});

test("sender match works outside India too (US)", () => {
  assert.ok(senderMatches("+14155550123", "+14155550123"));
  assert.ok(senderMatches("4155550123", "+14155550123"));
});

const secret = "webhook-test-secret";
const body = Buffer.from(JSON.stringify({ event: "sms:received", payload: { message: "x" } }));
const ts = "1765000000";
const sig = createHmac("sha256", secret).update(body.toString("utf8") + ts).digest("hex");

test("valid webhook signature passes", () => {
  assert.ok(verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 }));
  assert.ok(verifyWebhookSignature({ rawBody: body, signatureHex: sig.toUpperCase(), timestamp: ts, secret, nowSeconds: 1765000100 }));
});

test("bad webhook signatures fail", () => {
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret: "other", nowSeconds: 1765000000 }));
  assert.ok(!verifyWebhookSignature({ rawBody: Buffer.from("changed"), signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: undefined, timestamp: ts, secret }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: undefined, secret }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: "zz", timestamp: ts, secret, nowSeconds: 1765000000 }));
});

test("old or future timestamps fail (replay protection)", () => {
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 + 301 }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 - 301 }));
});

console.log(`\nALL ${passed} TESTS PASSED`);
```
Run it from the repo root:
```
pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms.test.ts
```
✅ Expected: 12 lines starting with `ok`, then `ALL 12 TESTS PASSED`.

## S4-B1 (part 2 of 3) — continue on the SAME Docmost page

### Step 6 — The webhook route
**Create a new file** `apps/backend/src/routes/sms-gateway-webhook.ts`:
```ts
/**
 * S4-B1 — Webhook for the SMS gateway phone ("SMS Gateway for Android" app).
 *
 * The gateway POSTs every SMS it receives here:
 *   { event: "sms:received", payload: { message, phoneNumber, ... }, ... }
 * signed with headers X-Signature (hex HMAC-SHA256 of rawBody + X-Timestamp)
 * and X-Timestamp (unix seconds).
 *
 * Mounted in app.ts with express.raw() BEFORE the JSON body parser, because
 * the signature is over the exact raw bytes.
 *
 * Answers:
 *   401 — signature missing/wrong/too old (gateway will retry; that is fine)
 *   503 — SMS_GATEWAY_WEBHOOK_SECRET not set
 *   200 — everything else, including "not a verify SMS" and "unknown code".
 *         Returning 200 stops the gateway from retrying for 2 days.
 */

import type { Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { phoneVerifications } from "../db/phone-verifications-schema.js";
import {
  VERIFY_LOCKOUT_MS,
  VERIFY_MAX_MISMATCHES,
  hashVerifyCode,
  parseVerifyCode,
  senderMatches,
  verifyCodeSecret,
  verifyWebhookSignature,
} from "../verification/reverse-sms.js";

type GatewayEvent = {
  event?: unknown;
  payload?: { message?: unknown; phoneNumber?: unknown };
};

export async function smsGatewayWebhook(req: Request, res: Response): Promise<void> {
  try {
    const secret = process.env.SMS_GATEWAY_WEBHOOK_SECRET;
    if (!secret) {
      console.error("SMS webhook: SMS_GATEWAY_WEBHOOK_SECRET is not set");
      res.status(503).json({ error: "WEBHOOK_NOT_CONFIGURED" });
      return;
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const ok = verifyWebhookSignature({
      rawBody,
      signatureHex: req.get("X-Signature") ?? undefined,
      timestamp: req.get("X-Timestamp") ?? undefined,
      secret,
    });
    if (!ok) {
      res.status(401).json({ error: "INVALID_SIGNATURE" });
      return;
    }

    let event: GatewayEvent;
    try {
      event = JSON.parse(rawBody.toString("utf8")) as GatewayEvent;
    } catch {
      res.status(200).json({ ok: true, ignored: "bad_json" });
      return;
    }

    if (event.event !== "sms:received") {
      res.status(200).json({ ok: true, ignored: "event" });
      return;
    }

    const message = event.payload?.message;
    const sender = event.payload?.phoneNumber;
    if (typeof message !== "string" || typeof sender !== "string") {
      res.status(200).json({ ok: true, ignored: "payload" });
      return;
    }

    const code = parseVerifyCode(message);
    if (!code) {
      // Not a verification SMS (spam, carrier message...). Never log its text.
      res.status(200).json({ ok: true, ignored: "not_verify_sms" });
      return;
    }

    const db = getDb();
    const now = new Date();
    const codeHash = hashVerifyCode(code, verifyCodeSecret());

    const [row] = await db
      .select()
      .from(phoneVerifications)
      .where(and(eq(phoneVerifications.codeHash, codeHash), eq(phoneVerifications.status, "pending")))
      .limit(1);

    if (!row) {
      res.status(200).json({ ok: true, ignored: "unknown_code" });
      return;
    }

    if (now > row.expiresAt) {
      await db
        .update(phoneVerifications)
        .set({ status: "expired" })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
      res.status(200).json({ ok: true, ignored: "expired" });
      return;
    }

    if (senderMatches(sender, row.phoneNumber)) {
      await db
        .update(phoneVerifications)
        .set({ status: "verified", verifiedAt: now })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
      res.status(200).json({ ok: true });
      return;
    }

    // Right code, wrong number (other SIM, or someone else). Atomic +1.
    const [updated] = await db
      .update(phoneVerifications)
      .set({ mismatchCount: sql`${phoneVerifications.mismatchCount} + 1` })
      .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")))
      .returning({ mismatchCount: phoneVerifications.mismatchCount });

    if (updated && updated.mismatchCount >= VERIFY_MAX_MISMATCHES) {
      await db
        .update(phoneVerifications)
        .set({ status: "failed", lockedUntil: new Date(now.getTime() + VERIFY_LOCKOUT_MS) })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
    }

    res.status(200).json({ ok: true });
  } catch {
    console.error("SMS webhook error");
    // 500 makes the gateway retry later — right for a real server fault.
    res.status(500).json({ error: "Internal server error" });
  }
}
```

### Step 7 — Update onboarding routes (two edits)
Open `apps/backend/src/routes/onboarding.ts`.

**Edit 7a.** Scroll down to this comment block (about line 545):
```ts
// ──────────────────────────────────────────────────
// POST /onboarding/check-existing-user
```
Select **everything from line 1 down to the line just ABOVE that block**. The selection ends right after the closing `);` of the `/otp/verify` route. Delete it, and paste this in its place:
```ts
/**
 * ONB — Onboarding API routes.
 *
 * S4-B1: phone numbers are verified by REVERSE SMS (the user's phone sends
 * "SEALINE VERIFY <code>" to our gateway number). The old OTP send/verify
 * routes and the Twilio sender are removed.
 *
 * Security hardening applied:
 *   - Verify code stored only as HMAC (raw code never stored or logged)
 *   - Sender number must equal the typed number (checked in the webhook)
 *   - Only the app that started a verification can collect its result (poll token)
 *   - Phone numbers validated against E.164 format
 *   - Rate limiting per phone and per IP on start and check
 *   - session/check requires valid JWT (prevents session enumeration)
 *   - login/handoff requires valid refresh token (prevents account takeover)
 */

import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { eq, and, isNull, lt, desc } from "drizzle-orm";
import {
  recordLegalAcceptance,
  requireLegalAcceptance,
  LegalAcceptanceRequiredError,
  issueAccessToken,
  issueRefreshToken,
  validateRefreshToken,

  rotateRefreshToken,
  CURRENT_LEGAL_VERSION,

} from "../auth/index.js";
import { getDb } from "../db/index.js";
import { sessions } from "../db/sessions-schema.js";
import { users } from "../db/users-schema.js";
import { devices } from "../db/devices-schema.js";
import { phoneVerifications } from "../db/phone-verifications-schema.js";
import { contactHashes } from "../db/contact-hashes-schema.js";
import { pushForceLogout } from "../ws/socket-registry.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { phoneHash } from "../utils/phone-hash.js";
import { normalizePhoneNumber } from "../utils/phone-normalize.js";
import { buildOtpVerifySuccessResponse } from "./otp-verify-response.js";
import {
  VERIFY_MAX_MISMATCHES,
  VERIFY_RESEND_COOLDOWN_MS,
  VERIFY_TTL_MS,
  buildVerifySmsText,
  generatePollToken,
  generateVerifyCode,
  hashPollToken,
  hashVerifyCode,
  hexEqual,
  verifyCodeSecret,
} from "../verification/reverse-sms.js";

const router: Router = Router();

// ── S4-B1: reverse-SMS verification config ──

/** The gateway phone's number, E.164. Null when not configured. */
function gatewayNumber(): string | null {
  const raw = process.env.SMS_GATEWAY_NUMBER?.trim();
  if (!raw) return null;
  return normalizePhoneNumber(raw);
}

/**
 * Normalize/validate the phone number in the body ahead of rate limiting,
 * so the rate-limit key is the canonical E.164 form (not attacker-varable
 * formatting). Stores the result in res.locals.normalizedPhone.
 */
function withNormalizedPhone(req: Request, res: Response, next: () => void): void {
  const raw = (req.body as { phoneNumber?: unknown } | null)?.phoneNumber;
  if (typeof raw !== "string") {
    res.status(400).json({ error: "phoneNumber is required" });
    return;
  }
  const normalized = normalizePhoneNumber(raw);
  if (!normalized) {
    res.status(400).json({ error: "INVALID_PHONE" });
    return;
  }
  res.locals.normalizedPhone = normalized;
  next();
}

/** Rate-limit key from the normalized phone stored by withNormalizedPhone. */
function normalizedPhoneKey(prefix: string) {
  return (req: Request) => {
    const locals = (req.res?.locals ?? {}) as { normalizedPhone?: string };
    return locals.normalizedPhone ? `${prefix}:${locals.normalizedPhone}` : req.ip ?? req.socket.remoteAddress ?? "unknown";
  };
}

/**
 * Rate-limit key by CALLER IP, independent of the phone number.
 *
 * The per-phone limits alone let anyone who knows a victim's number hold that
 * victim in permanent lockout: `attempts` is monotonic, so once it reaches the
 * threshold every further wrong guess re-arms the 30s lockout, and the check
 * runs before the code comparison — so even a correct code is refused. The
 * attacker only has to keep guessing; the victim can never get in.
 *
 * Capping per IP bounds that regardless of how many numbers one caller targets.
 * Note the underlying store is per-process, so N instances allow N times the
 * limit; that limitation is recorded, not solved here.
 */
function callerIpKey(prefix: string) {
  return (req: Request) => `${prefix}:ip:${req.ip ?? req.socket.remoteAddress ?? "unknown"}`;
}

/**
 * LOGIN-3.4 + §7.3 — Atomic new-device handoff transaction.
 *
 * Called by:
 *   - POST /verify/check  (reverse-SMS success path, S4-B1)
 *   - POST /login/handoff (new-device login, requires valid refresh token)
 */
async function executeHandoffTransaction({
  userId,
  deviceId,
  phoneNumber,
  platform = "android",
}: {
  userId: string;
  deviceId: string;
  phoneNumber?: string;
  /** S4-B1: the real platform of the phone (was always "android" before). */
  platform?: "android" | "ios";
}): Promise<{
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  revokedCount: number;
  userId: string;
  routing?: "chats" | "profile_setup";
}> {
  const db = getDb();

  const result = await db.transaction(async (tx) => {
    let routing: "chats" | "profile_setup" | undefined;

    if (phoneNumber) {
      const [, [existingUser]] = await Promise.all([
        // S4-B1: the verification is finished — remove its rows (privacy).
        tx
          .delete(phoneVerifications)
          .where(eq(phoneVerifications.phoneNumber, phoneNumber)),
        tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.phoneNumber, phoneNumber))
          .limit(1),
      ]);

      if (existingUser) {
        userId = existingUser.id;
        routing = "chats";
      } else {
        // New user registration — create user + contact_hashes row in same transaction (Tech Arch §14.4)
        userId = randomUUID();
        const hash = phoneHash(phoneNumber);

        await Promise.all([
          tx.insert(users).values({
            id: userId,
            phoneNumber,
            name: "",
          }),
          tx.insert(contactHashes).values({
            phoneHash: hash,
            userId,
          }),
        ]);

        routing = "profile_setup";
      }
    }

    // Ensure a matching device row exists so relay/send (pending_messages
    // sender_device_id uuid FK) works with the device id minted for this session.
    await tx
      .insert(devices)
      .values({
        id: deviceId,
        userId,
        deviceType: "phone",
        platform,
        identityPublicKey: `pf_${deviceId}`,
      })
      .onConflictDoNothing();

    const revokeResult = await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
        ),
      );
    const revokedCount = revokeResult.rowCount ?? 0;

    const { refreshToken, sessionId } = await issueRefreshToken({
      userId,
      deviceId,

      db: tx,

    });
    const accessToken = await issueAccessToken({
      userId,
      deviceId,
      sessionId,
    });

    return { sessionId, accessToken, refreshToken, revokedCount, userId, routing };
  });

  pushForceLogout(userId, deviceId);

  return result;
}

// ──────────────────────────────────────────────────
// POST /onboarding/accept-legal
// ──────────────────────────────────────────────────
router.post("/accept-legal", async (req: Request, res: Response) => {
  try {
    const { phoneNumber: rawPhoneNumber } = req.body as { phoneNumber?: string };

    if (!rawPhoneNumber || typeof rawPhoneNumber !== "string") {
      res.status(400).json({ error: "phoneNumber is required" });
      return;
    }

    // Normalize and validate — without this, an arbitrary string would be
    // stored and later fail to match the E.164 form used by verification
    // (causing a self-DoS) and opens the door to garbage rows.
    const phoneNumber = normalizePhoneNumber(rawPhoneNumber);
    if (!phoneNumber) {
      res.status(400).json({ error: "INVALID_PHONE" });
      return;
    }

    await recordLegalAcceptance({
      phoneNumber,
      legalVersion: CURRENT_LEGAL_VERSION,
    });

    res.json({ success: true });

  } catch {

    console.error("POST /accept-legal error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// POST /onboarding/verify/start            (S4-B1)
//
// Body:  { phoneNumber: string, platform: "android" | "ios" }
// 200:   { verificationId, pollToken, smsText, gatewayNumber, expiresInSeconds }
// 400:   INVALID_PHONE | INVALID_PLATFORM | LEGAL_ACCEPTANCE_REQUIRED-style errors
// 429:   LOCKED_OUT | RESEND_COOLDOWN_ACTIVE (with secondsRemaining) | RATE_LIMITED
// 503:   VERIFICATION_UNAVAILABLE (gateway number not configured)
// ──────────────────────────────────────────────────
router.post(
  "/verify/start",
  withNormalizedPhone,
  rateLimit({
    maxRequests: 3,
    windowMs: 60_000,
    keyFn: normalizedPhoneKey("verify-start"),
    message: "Too many verification requests. Please wait before retrying.",
  }),
  rateLimit({
    maxRequests: 10,
    windowMs: 60_000,
    keyFn: callerIpKey("verify-start"),
    message: "Too many verification requests from this network. Please wait before retrying.",
  }),
  async (req: Request, res: Response) => {
    try {
      const phoneNumber = (res.locals as { normalizedPhone?: string }).normalizedPhone as string;
      const { platform } = req.body as { platform?: unknown };

      if (platform !== "android" && platform !== "ios") {
        res.status(400).json({ error: "INVALID_PLATFORM" });
        return;
      }

      const gateway = gatewayNumber();
      if (!gateway) {
        console.error("POST /verify/start: SMS_GATEWAY_NUMBER is not set or invalid");
        res.status(503).json({ error: "VERIFICATION_UNAVAILABLE" });
        return;
      }

      // Legal gate first — same rule the OTP flow had (fail early).
      try {
        await requireLegalAcceptance(phoneNumber);
      } catch (err) {
        if (err instanceof LegalAcceptanceRequiredError) {
          res.status(err.statusCode).json({ error: err.code });
          return;
        }
        throw err;
      }

      const db = getDb();
      const now = new Date();

      // Housekeeping: rows expired more than an hour ago are useless.
      await db
        .delete(phoneVerifications)
        .where(lt(phoneVerifications.expiresAt, new Date(now.getTime() - 60 * 60_000)));

      const [latest] = await db
        .select({
          status: phoneVerifications.status,
          createdAt: phoneVerifications.createdAt,
          lockedUntil: phoneVerifications.lockedUntil,
        })
        .from(phoneVerifications)
        .where(eq(phoneVerifications.phoneNumber, phoneNumber))
        .orderBy(desc(phoneVerifications.createdAt))
        .limit(1);

      // LOGIN-3.6 rule kept: a locked number cannot start again until the lock ends.
      if (latest?.lockedUntil && now < latest.lockedUntil) {
        res.status(429).json({
          error: "LOCKED_OUT",
          secondsRemaining: Math.ceil((latest.lockedUntil.getTime() - now.getTime()) / 1000),
        });
        return;
      }

      // Resend cooldown: 30 s between two starts for the same number.
      if (latest && latest.status === "pending") {
        const elapsed = now.getTime() - latest.createdAt.getTime();
        if (elapsed < VERIFY_RESEND_COOLDOWN_MS) {
          res.status(429).json({
            error: "RESEND_COOLDOWN_ACTIVE",
            secondsRemaining: Math.ceil((VERIFY_RESEND_COOLDOWN_MS - elapsed) / 1000),
          });
          return;
        }
      }

      const code = generateVerifyCode();
      const pollToken = generatePollToken();
      const expiresAt = new Date(now.getTime() + VERIFY_TTL_MS);
      const verificationId = randomUUID();

      // Only the newest attempt for a number is valid: remove older rows, insert the new one.
      await db.transaction(async (tx) => {
        await tx
          .delete(phoneVerifications)
          .where(eq(phoneVerifications.phoneNumber, phoneNumber));
        await tx.insert(phoneVerifications).values({
          id: verificationId,
          phoneNumber,
          codeHash: hashVerifyCode(code, verifyCodeSecret()),
          pollTokenHash: hashPollToken(pollToken),
          platform,
          status: "pending",
          createdAt: now,
          expiresAt,
        });
      });

      res.json({
        verificationId,
        pollToken,
        smsText: buildVerifySmsText(code),
        gatewayNumber: gateway,
        expiresInSeconds: Math.floor(VERIFY_TTL_MS / 1000),
      });
    } catch {
      console.error("POST /verify/start error");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ──────────────────────────────────────────────────
// POST /onboarding/verify/check            (S4-B1)
//
// The app calls this every 2 seconds after the user taps Send.
// Body:  { verificationId: string, pollToken: string }
// 200 one of:
//   { status: "waiting" }                                   no SMS yet
//   { status: "wrong_number", attemptsRemaining }           SMS came from another number
//   { status: "too_many_attempts", secondsRemaining }       3 wrong-number SMS — start again later
//   { status: "expired" }                                   10 minutes passed — start again
//   { status: "success", routing, accessToken, refreshToken, userId, sessionId, deviceId }
// 404:   NO_ACTIVE_VERIFICATION  (unknown id, wrong poll token, or already used)
// ──────────────────────────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.post(
  "/verify/check",
  rateLimit({
    maxRequests: 60,
    windowMs: 60_000,
    keyFn: (req) => {
      const id = (req.body as { verificationId?: unknown } | null)?.verificationId;
      return `verify-check:${typeof id === "string" ? id : "none"}`;
    },
    message: "Checking too often. Please wait.",
  }),
  rateLimit({
    maxRequests: 120,
    windowMs: 60_000,
    keyFn: callerIpKey("verify-check"),
    message: "Too many checks from this network. Please wait.",
  }),
  async (req: Request, res: Response) => {
    try {
      const { verificationId, pollToken } = req.body as {
        verificationId?: unknown;
        pollToken?: unknown;
      };

      if (
        typeof verificationId !== "string" ||
        !UUID_RE.test(verificationId) ||
        typeof pollToken !== "string" ||
        pollToken.length < 20 ||
        pollToken.length > 100
      ) {
        res.status(400).json({ error: "verificationId and pollToken are required" });
        return;
      }

      const db = getDb();
      const now = new Date();

      const [row] = await db
        .select()
        .from(phoneVerifications)
        .where(eq(phoneVerifications.id, verificationId))
        .limit(1);

      // Same answer for "no such row" and "wrong token" — nothing to learn by guessing.
      if (!row || !hexEqual(row.pollTokenHash, hashPollToken(pollToken))) {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      if (row.status === "failed") {
        const secondsRemaining =
          row.lockedUntil && now < row.lockedUntil
            ? Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000)
            : 0;
        res.json({ status: "too_many_attempts", secondsRemaining });
        return;
      }

      if (row.status === "consumed") {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      if (row.status === "expired" || (row.status === "pending" && now > row.expiresAt)) {
        if (row.status === "pending") {
          await db
            .update(phoneVerifications)
            .set({ status: "expired" })
            .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
        }
        res.json({ status: "expired" });
        return;
      }

      if (row.status === "pending") {
        if (row.mismatchCount > 0) {
          res.json({
            status: "wrong_number",
            attemptsRemaining: VERIFY_MAX_MISMATCHES - row.mismatchCount,
          });
          return;
        }
        res.json({ status: "waiting" });
        return;
      }

      // status === "verified": claim it exactly once (two parallel checks -> only one wins).
      const claimed = await db
        .update(phoneVerifications)
        .set({ status: "consumed" })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "verified")))
        .returning({ id: phoneVerifications.id });

      if (claimed.length === 0) {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      const deviceId = randomUUID();
      const result = await executeHandoffTransaction({
        userId: "",
        deviceId,
        phoneNumber: row.phoneNumber,
        platform: row.platform === "ios" ? "ios" : "android",
      });

      res.json(
        buildOtpVerifySuccessResponse({
          routing: result.routing!,
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          userId: result.userId,
          sessionId: result.sessionId,
          deviceId,
        }),
      );
    } catch {
      console.error("POST /verify/check error");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

```
After pasting, the line right after the pasted part must be `// ──────────────────────────────────────────────────` followed by `// POST /onboarding/check-existing-user`.

**Edit 7b.** In the same file, find this (inside `/login/handoff`):
```ts
    const handoff = await executeHandoffTransaction({
      userId: session.userId,
      deviceId,
    });
```
Replace it with:
```ts
    const handoff = await executeHandoffTransaction({
      userId: session.userId,
      deviceId,
      platform: deviceInfo.platform === "ios" ? "ios" : "android",
    });
```

## S4-B1 (part 3 of 3) — continue on the SAME Docmost page

### Step 8 — Register the webhook in app.ts (two edits)
Open `apps/backend/src/app.ts`.

**Edit 8a.** Find:
```ts
import linkingRoutes from "./routes/linking.js";
```
Add this line right below it:
```ts
import { smsGatewayWebhook } from "./routes/sms-gateway-webhook.js";
```
**Edit 8b.** Find:
```ts
  // ── Body parsing with size limit (100 KB max) ──
```
Paste this block **right ABOVE** that line. It must come before the JSON body parser:
```ts
  // ── S4-B1: SMS gateway webhook ──
  // Registered BEFORE the JSON parser: the signature covers the exact raw bytes.
  app.post(
    `/api/${API_VERSION}/webhooks/sms-gateway`,
    express.raw({ type: "*/*", limit: "16kb" }),
    smsGatewayWebhook,
  );

```

### Step 9 — Remove the OTP leftovers
From the repo root:
```
git rm apps/backend/src/sms/sender.ts apps/backend/src/db/otp-e2e-test.ts apps/backend/src/db/test-existing-account-flow.ts
```
(These are the Twilio sender and two old OTP test scripts. S4-A4 writes the new tests.)

### Step 10 — .env.example
Open `apps/backend/.env.example`. Delete these lines at the end:
```
# SMS delivery (optional). If unset, the OTP is printed to the server console
# as a dev fallback instead of being sent as a real SMS.
SMS_TWILIO_ACCOUNT_SID=
SMS_TWILIO_AUTH_TOKEN=
SMS_TWILIO_FROM=
```
Paste this in their place:
```
# S4-B1: reverse-SMS verification (replaces OTP + Twilio).
# The gateway phone's own number in E.164, e.g. +919876543210.
# Users' phones send "SEALINE VERIFY <code>" to this number.
# Required - /onboarding/verify/start answers 503 without it.
SMS_GATEWAY_NUMBER=
# Signing Key from the SMS Gateway app: Settings > Webhooks > Signing Key.
# Required - the webhook answers 503 without it.
SMS_GATEWAY_WEBHOOK_SECRET=
```
Keep `OTP_HMAC_SECRET` as it is. The new code still uses it to hash codes.

### Step 11 — Typecheck and lint
From the repo root:
```
pnpm run typecheck
pnpm run lint
```
✅ Expected: both end with `Tasks: … successful`. Warnings are OK; **errors are not**.

### Step 12 — Build the database from empty (local Postgres)
**PowerShell:**
```
$env:REBUILD_ADMIN_URL="postgres://postgres:postgres@localhost:5432/postgres"
pnpm --filter @wpt/backend exec node scripts/db-rebuild-check.mjs
```
✅ Expected: `ok   027_phone_verifications.sql` and then `ALL MIGRATIONS OK`.
(Use your own local Postgres user/password if they're not `postgres`/`postgres`.)

This leaves a local database called `wpt_rebuild_check` with every table. The next step uses it.

### Step 13 — Run the backend against the LOCAL database
Open **terminal 1** (PowerShell) in the repo root and paste all of it. Each line sets a variable only for this terminal. Your `.env` file is not changed, and these values win over it.
```
$env:DATABASE_URL="postgres://postgres:postgres@localhost:5432/wpt_rebuild_check"
$env:JWT_SECRET="local_test_secret_at_least_32_bytes_long_xx"
$env:DASHBOARD_JWT_SECRET="local_dash_secret_at_least_32_bytes_long_x"
$env:OTP_HMAC_SECRET="local_otp_secret_at_least_32_bytes_long_zzz"
$env:GLOBAL_SALT="0123456789abcdef0123456789abcdef"
$env:SMS_GATEWAY_NUMBER="+919000000001"
$env:SMS_GATEWAY_WEBHOOK_SECRET="local_gateway_signing_key"
$env:NODE_ENV="development"
pnpm --filter @wpt/backend dev
```
✅ Expected: `@wpt/backend listening on :4000`. Leave it running.

### Step 14 — End-to-end test
**Create a new file** `apps/backend/src/verification/reverse-sms-e2e-test.ts`:
```ts
/**
 * S4-B1 — end-to-end test of reverse-SMS verification against a RUNNING backend.
 *
 * It plays the gateway phone: it signs fake "sms:received" webhooks exactly
 * like the SMS Gateway app does, so no real SMS is needed.
 *
 * Needs (same values the backend runs with):
 *   BASE_URL                    default http://localhost:4000/api/v1
 *   DATABASE_URL                to read results from the database
 *   SMS_GATEWAY_WEBHOOK_SECRET  to sign the fake webhooks
 *
 * Run: pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms-e2e-test.ts
 * NEVER point DATABASE_URL at the live Supabase database for this test —
 * it creates test users. Use your local database.
 */

import "dotenv/config";
import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import pg from "pg";

const BASE = process.env.BASE_URL ?? "http://localhost:4000/api/v1";
const SECRET = process.env.SMS_GATEWAY_WEBHOOK_SECRET ?? "";
const DB_URL = process.env.DATABASE_URL ?? "";

if (!SECRET || !DB_URL) {
  console.error("Set SMS_GATEWAY_WEBHOOK_SECRET and DATABASE_URL first.");
  process.exit(2);
}
if (/supabase\.(co|com)/i.test(DB_URL)) {
  console.error("STOP: DATABASE_URL points at Supabase. Run this against your LOCAL database only.");
  process.exit(2);
}

// Random test numbers each run, so the test can be repeated.
function randomIndianMobile(): string {
  return "+9198" + String(Math.floor(10_000_000 + Math.random() * 89_999_999));
}

async function post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
}

/** Send a webhook signed exactly like the SMS Gateway app. */
async function gatewaySms(sender: string, message: string, secret = SECRET): Promise<number> {
  const body = JSON.stringify({
    deviceId: "test-gateway",
    event: "sms:received",
    id: "evt-" + Math.random().toString(36).slice(2),
    webhookId: "wpt-verify",
    payload: {
      messageId: "msg-" + Math.random().toString(36).slice(2),
      message,
      phoneNumber: sender,
      simNumber: 1,
      receivedAt: new Date().toISOString(),
    },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", secret).update(body + ts).digest("hex");
  const r = await fetch(`${BASE}/webhooks/sms-gateway`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": sig, "X-Timestamp": ts },
    body,
  });
  return r.status;
}

let step = 0;
function ok(name: string) {
  step++;
  console.log(`  ok ${String(step).padStart(2, " ")}  ${name}`);
}

async function startFor(phone: string, platform: "android" | "ios") {
  const legal = await post("/onboarding/accept-legal", { phoneNumber: phone });
  assert.equal(legal.status, 200, "accept-legal failed: " + JSON.stringify(legal.json));
  const start = await post("/onboarding/verify/start", { phoneNumber: phone, platform });
  assert.equal(start.status, 200, "verify/start failed: " + JSON.stringify(start.json));
  return start.json as {
    verificationId: string;
    pollToken: string;
    smsText: string;
    gatewayNumber: string;
    expiresInSeconds: number;
  };
}

async function main() {
  const db = new pg.Client({ connectionString: DB_URL });
  await db.connect();
  console.log("S4-B1 reverse-SMS end-to-end test");

  // ── Happy path (Android, sender written without +91) ──
  const phoneA = randomIndianMobile();
  const a = await startFor(phoneA, "android");
  assert.match(a.smsText, /^SEALINE VERIFY [23456789A-HJKMNP-Z]{8}$/);
  assert.ok(a.gatewayNumber.startsWith("+"));
  assert.equal(a.expiresInSeconds, 600);
  ok("start returns SMS text, gateway number and 10-minute expiry");

  const raw = await db.query("SELECT code_hash, poll_token_hash FROM phone_verifications WHERE id = $1", [a.verificationId]);
  assert.equal(raw.rowCount, 1);
  assert.ok(!JSON.stringify(raw.rows[0]).includes(a.smsText.split(" ")[2]!), "raw code must not be stored");
  assert.ok(!JSON.stringify(raw.rows[0]).includes(a.pollToken), "raw poll token must not be stored");
  ok("database stores only hashes (no raw code, no raw poll token)");

  let c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.deepEqual(c.json, { status: "waiting" });
  ok("check before SMS -> waiting");

  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: "x".repeat(43) });
  assert.equal(c.status, 404);
  ok("check with wrong poll token -> 404");

  assert.equal(await gatewaySms("+919000000999", a.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.deepEqual(c.json, { status: "wrong_number", attemptsRemaining: 2 });
  ok("SMS from another number -> wrong_number, 2 attempts left");

  assert.equal(await gatewaySms(phoneA.replace("+91", ""), a.smsText.toLowerCase()), 200);
  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.equal(c.json.status, "success", JSON.stringify(c.json));
  assert.equal(c.json.routing, "profile_setup");
  for (const k of ["accessToken", "refreshToken", "userId", "sessionId", "deviceId"]) {
    assert.equal(typeof c.json[k], "string", k);
  }
  ok("SMS from the right number (no +91, lower case) -> success with tokens, new user -> profile_setup");

  const dev = await db.query("SELECT platform FROM devices WHERE id = $1", [c.json.deviceId]);
  assert.equal(dev.rows[0]?.platform, "android");
  const left = await db.query("SELECT 1 FROM phone_verifications WHERE phone_number = $1", [phoneA]);
  assert.equal(left.rowCount, 0);
  ok("device saved as android; verification rows deleted after success");

  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.equal(c.status, 404);
  ok("result can be collected only once");

  assert.equal(await gatewaySms(phoneA, a.smsText), 200);
  ok("late duplicate SMS is ignored with 200 (gateway will not retry)");

  // ── Existing user signs in again on iPhone ──
  const b = await startFor(phoneA, "ios");
  assert.equal(await gatewaySms(phoneA, b.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: b.verificationId, pollToken: b.pollToken });
  assert.equal(c.json.status, "success");
  assert.equal(c.json.routing, "chats");
  const dev2 = await db.query("SELECT platform FROM devices WHERE id = $1", [c.json.deviceId]);
  assert.equal(dev2.rows[0]?.platform, "ios");
  ok("existing user -> routing chats; device saved as ios");

  // ── Cooldown, wrong-number lockout ──
  const phoneC = randomIndianMobile();
  const d = await startFor(phoneC, "android");
  const again = await post("/onboarding/verify/start", { phoneNumber: phoneC, platform: "android" });
  assert.equal(again.status, 429);
  assert.equal(again.json.error, "RESEND_COOLDOWN_ACTIVE");
  ok("second start within 30 s -> RESEND_COOLDOWN_ACTIVE");

  for (let i = 0; i < 3; i++) assert.equal(await gatewaySms("+919000000888", d.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: d.verificationId, pollToken: d.pollToken });
  assert.equal(c.json.status, "too_many_attempts");
  ok("3 SMS from a wrong number -> too_many_attempts");

  // The right number is now too late for this attempt.
  assert.equal(await gatewaySms(phoneC, d.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: d.verificationId, pollToken: d.pollToken });
  assert.equal(c.json.status, "too_many_attempts");
  const locked = await post("/onboarding/verify/start", { phoneNumber: phoneC, platform: "android" });
  assert.equal(locked.status, 429);
  assert.equal(locked.json.error, "LOCKED_OUT");
  ok("failed attempt stays failed; new start -> LOCKED_OUT for 30 s");

  // ── Expiry (forced in the DB) ──
  const phoneE = randomIndianMobile();
  const e = await startFor(phoneE, "android");
  await db.query("UPDATE phone_verifications SET expires_at = now() - interval '1 second' WHERE id = $1", [e.verificationId]);
  assert.equal(await gatewaySms(phoneE, e.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: e.verificationId, pollToken: e.pollToken });
  assert.deepEqual(c.json, { status: "expired" });
  ok("SMS after 10 minutes -> expired");

  // ── Webhook security ──
  assert.equal(await gatewaySms(phoneE, e.smsText, "wrong-secret"), 401);
  const noSig = await fetch(`${BASE}/webhooks/sms-gateway`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(noSig.status, 401);
  assert.equal(await gatewaySms(phoneE, "hello, not a verify sms"), 200);
  ok("unsigned / wrongly signed webhooks -> 401; normal SMS ignored");

  // ── Input checks ──
  const badPlatform = await post("/onboarding/verify/start", { phoneNumber: randomIndianMobile(), platform: "web" });
  assert.equal(badPlatform.status, 400);
  const badPhone = await post("/onboarding/verify/start", { phoneNumber: "12345", platform: "ios" });
  assert.equal(badPhone.status, 400);
  ok("bad platform / bad phone -> 400");

  const oldOtp = await fetch(`${BASE}/onboarding/otp/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneNumber: randomIndianMobile() }),
  });
  assert.equal(oldOtp.status, 404);
  ok("old /otp/send route is gone");

  await db.end();
  console.log(`\nALL ${step} CHECKS PASSED`);
}

main().catch((err) => {
  console.error("\nFAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
```
Open **terminal 2** (PowerShell) in the repo root:
```
$env:DATABASE_URL="postgres://postgres:postgres@localhost:5432/wpt_rebuild_check"
$env:SMS_GATEWAY_WEBHOOK_SECRET="local_gateway_signing_key"
$env:BASE_URL="http://localhost:4000/api/v1"
pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms-e2e-test.ts
```
✅ Expected: 17 lines `ok 1` … `ok 17`, then `ALL 17 CHECKS PASSED`. **Record this run for the evidence video.**

**Wait 1 full minute** (the rate limits reset), then run it a second time. It must pass again; it uses new random numbers each run. Then stop the backend in terminal 1 (Ctrl+C).

### Step 15 — Run Step 11 again, then commit and open the PR
```
pnpm run typecheck
pnpm run lint
git add -A
git status
```
Check that `git status` lists **only** these:
- new: `027_phone_verifications.sql`, `phone-verifications-schema.ts`, `verification/reverse-sms.ts`, `verification/reverse-sms.test.ts`, `verification/reverse-sms-e2e-test.ts`, `routes/sms-gateway-webhook.ts`
- modified: `onboarding.ts`, `app.ts`, `schema.ts`, `.env.example`, `migrations/README.md`
- deleted: `sms/sender.ts`, `db/otp-e2e-test.ts`, `db/test-existing-account-flow.ts`

If you see a `.env` file in the list, **stop** and remove it from the commit: `git restore --staged <file>`.
```
git commit -m "S4-B1: reverse-SMS verification replaces OTP and Twilio"
git push -u origin s4/b1-reverse-sms
```
Open the PR on GitHub: **base `main`** ← compare `s4/b1-reverse-sms`. Title: `S4-B1: reverse-SMS verification (backend)`. Your teammate approves and merges.

### Step 16 — After merge: apply migration 027 to Supabase
In the Supabase dashboard → **SQL Editor** → New query → paste the **whole** content of `027_phone_verifications.sql` → **Run**. Expected: `Success. No rows returned`. Running it twice is safe.

Then set the two new variables wherever the backend is deployed. If you don't have access to the hosting dashboard, write on the card: *"Deployed backend needs SMS_GATEWAY_NUMBER and SMS_GATEWAY_WEBHOOK_SECRET"*. Card S4-A2 supplies their real values.

## ALLOWED
- Only the files listed in Step 15.

## NOT ALLOWED
- Changing any code from this page, the code lengths, the timers or the messages.
- Logging the SMS text, the code, the poll token or phone numbers to the console.
- Dropping the `otp_verifications` or `sms_outbox` tables. They stay until the TAD is updated.
- Running the e2e test against Supabase. The script refuses to, on purpose.

## EDGE CASES (already handled in the code — just know them)
- The carrier reports the sender as `9876543210`, `09876543210`, `919876543210` or `+91 98765 43210`: all of these match `+919876543210`.
- The user sends from the other SIM: `wrong_number`. After 3 times: `too_many_attempts` and a 30 s lock.
- The gateway sends the same SMS twice (retry): the second one is ignored with 200.
- Two checks arrive at the same moment after success: only one gets the tokens; the other gets 404.
- A normal SMS (spam, carrier message) reaches the gateway: ignored, never logged.

## COMMON MISTAKE
Pasting the webhook block in Step 8b **below** the body parser. Then the signature check always fails (401), because the body is already parsed. It must be **above** `// ── Body parsing`.

## IF IT FAILS
| Problem | Fix |
|---|---|
| `Cannot find module '../verification/reverse-sms.js'` | The file is in the wrong folder. It must be `apps/backend/src/verification/reverse-sms.ts`. Keep `.js` in the import; that's correct for this project. |
| Typecheck: `'sql' is declared but never used` or similar in onboarding.ts | Edit 7a was not pasted completely. Redo Edit 7a from line 1. |
| Rebuild check fails on 027 | Make sure you copied the whole SQL, including `BEGIN;` and `COMMIT;`. |
| Backend exits with `[db] transport check failed` | `DATABASE_URL` in terminal 1 is wrong, or Postgres isn't running. |
| e2e: `accept-legal failed` | The backend in terminal 1 is not running or not on port 4000. |
| e2e: a check fails with `503` | `SMS_GATEWAY_NUMBER` or `SMS_GATEWAY_WEBHOOK_SECRET` is not set in terminal 1. |
| e2e: webhook checks get `401` | The secret in terminal 2 is different from terminal 1. They must be identical. |
| e2e: `429 RATE_LIMITED` or `verify/start failed` with 429 | You ran it twice within a minute. Wait 60 s and run again. |

## VERIFY
1. Step 5: `ALL 12 TESTS PASSED`
2. Step 12: `ALL MIGRATIONS OK`, including 027
3. Step 14: `ALL 17 CHECKS PASSED`, twice
4. Step 11: typecheck and lint have no errors

## DONE WHEN
- PR merged into `main`
- Migration 027 applied on Supabase (screenshot of "Success" on the card)
- Evidence video on the card: Step 5 and Step 14 output
