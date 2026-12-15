/**
 * OTPmethod — unit tests for the pure device-OTP helpers.
 *
 * Run: pnpm --filter @wpt/backend test
 */

import assert from "node:assert/strict";
import {
  DEVICE_OTP_LENGTH,
  deriveDeviceOtp,
  generateChallenge,
  hashDeviceOtp,
  hexEqual,
  isValidDeviceOtp,
} from "./device-otp.js";

const PHONE = "+919876543210";
const CHALLENGE = "test-challenge-fixed-value";

// ── Derivation is deterministic and six digits ──
const code = deriveDeviceOtp(CHALLENGE, PHONE);
assert.match(code, /^\d{6}$/, "code must be exactly 6 digits");
assert.equal(code.length, DEVICE_OTP_LENGTH);
assert.equal(deriveDeviceOtp(CHALLENGE, PHONE), code, "same inputs -> same code");

// Known vector: locks the algorithm so the mobile implementation cannot drift.
assert.equal(
  deriveDeviceOtp("test-challenge-fixed-value", "+919876543210"),
  "594045",
  "derivation vector changed — mobile and backend would disagree",
);

// ── Different challenge or number -> different code ──
assert.notEqual(deriveDeviceOtp("another-challenge", PHONE), code);
assert.notEqual(deriveDeviceOtp(CHALLENGE, "+919876543211"), code);

// ── Challenges are random and URL-safe ──
const a = generateChallenge();
const b = generateChallenge();
assert.notEqual(a, b);
assert.match(a, /^[A-Za-z0-9_-]{40,50}$/);

// ── Format guard ──
assert.equal(isValidDeviceOtp("123456"), true);
assert.equal(isValidDeviceOtp("12345"), false);
assert.equal(isValidDeviceOtp("1234567"), false);
assert.equal(isValidDeviceOtp("12345a"), false);
assert.equal(isValidDeviceOtp(123456), false);
assert.equal(isValidDeviceOtp(null), false);

// ── Hash storage + constant-time compare ──
const secret = "x".repeat(32);
const hash = hashDeviceOtp(code, secret);
assert.match(hash, /^[0-9a-f]{64}$/);
assert.equal(hexEqual(hash, hashDeviceOtp(code, secret)), true);
assert.equal(hexEqual(hash, hashDeviceOtp("000000", secret)), false);
assert.equal(hexEqual(hash, "not-hex"), false);

console.log("device-otp.test.ts: all checks passed");
