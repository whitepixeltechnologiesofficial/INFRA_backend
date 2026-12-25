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

/**
 * The exact SMS text the app pre-fills. The warning is part of the security:
 * somebody could send a victim a link that opens Messages with THEIR code in
 * it, and a sent SMS would log the attacker in. Fits in one SMS (160).
 */
export const VERIFY_SMS_WARNING = "Send only if YOU are signing in now. Never send this for someone else.";
export function buildVerifySmsText(code: string): string {
  return `${VERIFY_SMS_PREFIX} ${code}\n${VERIFY_SMS_WARNING}`;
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
