/**
 * S4 — "OTPmethod" onboarding: device-generated OTP.
 *
 * The user types their number. The app confirms the SIM in THIS phone has that
 * number. Then both sides make the same one-time code:
 *
 *   1. App calls POST /onboarding/otp/start.
 *      Server makes a random `challenge`, stores only HMAC-SHA256(code), and
 *      returns the challenge (never the code).
 *   2. App derives the 6-digit code itself from challenge + phone number.
 *   3. App calls POST /onboarding/otp/confirm with that code.
 *   4. Server derives the same code, compares in constant time, and logs in.
 *
 * Nothing is typed by the user and no SMS is sent.
 *
 * WHAT THIS PROVES: that the app that started the challenge is the app that
 * completed it, inside the challenge lifetime, and that the phone asserted the
 * typed number belongs to its own SIM (checked on-device in the app).
 *
 * WHAT THIS DOES NOT PROVE: that the number really belongs to that SIM. The
 * SIM check runs on the phone; a modified app could skip it. Number ownership
 * still needs an out-of-band check (SMS/call) before it can be trusted against
 * an attacker who controls the client. Recorded here, not hidden.
 *
 * Pure functions only — unit-tested in device-otp.test.ts.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Digits the app sends back. */
export const DEVICE_OTP_LENGTH = 6;

/** How long a challenge stays valid. */
export const DEVICE_OTP_TTL_MS = 5 * 60_000;

/** Wrong codes allowed before the attempt fails. */
export const DEVICE_OTP_MAX_ATTEMPTS = 5;

/** Lockout after too many wrong codes (same 30 s as LOGIN-3.6). */
export const DEVICE_OTP_LOCKOUT_MS = 30_000;

/** Minimum wait between two starts for the same number. */
export const DEVICE_OTP_RESEND_COOLDOWN_MS = 30_000;

/** Bounds accepted by the confirm route before touching the database. */
export const DEVICE_OTP_RE = /^\d{6}$/;

/** Random value that seeds the code. 32 bytes -> 43 base64url chars. */
export function generateChallenge(): string {
  return randomBytes(32).toString("base64url");
}

/**
 * Derive the 6-digit code from the challenge and the phone number.
 *
 * Must stay byte-for-byte identical to apps/mobile/lib/device-otp.ts:
 * SHA-256 over `${challenge}:${phoneNumber}`, first 8 hex chars, mod 1e6.
 */
export function deriveDeviceOtp(challenge: string, phoneNumber: string): string {
  const hex = createHash("sha256")
    .update(`${challenge}:${phoneNumber}`)
    .digest("hex");
  const value = parseInt(hex.slice(0, 8), 16) % 1_000_000;
  return value.toString().padStart(DEVICE_OTP_LENGTH, "0");
}

/** True only for exactly six ASCII digits. */
export function isValidDeviceOtp(code: unknown): code is string {
  return typeof code === "string" && DEVICE_OTP_RE.test(code);
}

/** Key for hashing codes at rest. Same env var the earlier OTP flows used. */
export function deviceOtpSecret(): string {
  const secret = process.env.OTP_HMAC_SECRET;
  if (!secret) {
    throw new Error("OTP_HMAC_SECRET is not set. Generate one with: openssl rand -base64 32");
  }
  if (new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error("OTP_HMAC_SECRET must be at least 32 bytes. Generate one with: openssl rand -base64 32");
  }
  return secret;
}

/** Store only this — the raw code never touches the database. */
export function hashDeviceOtp(code: string, secret: string): string {
  return createHmac("sha256", secret).update(code).digest("hex");
}

/** Constant-time compare of two hex strings. */
export function hexEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "hex");
  const bBuf = Buffer.from(b, "hex");
  if (aBuf.length === 0 || aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}
