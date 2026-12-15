// lib/device-otp.test.ts
// OTPmethod — run from the repo root:
//   pnpm --filter sealine-mobile exec tsx lib/device-otp.test.ts
//
// The vector is the same one in apps/backend/src/verification/device-otp.test.ts.
// If either side changes the derivation, one of the two tests fails.

import assert from 'node:assert/strict';
import { deriveDeviceOtp } from './device-otp';

const PHONE = '+919876543210';
const CHALLENGE = 'test-challenge-fixed-value';

const code = deriveDeviceOtp(CHALLENGE, PHONE);
assert.match(code, /^\d{6}$/);
assert.equal(code, '594045', 'phone derivation drifted from the backend');
assert.equal(deriveDeviceOtp(CHALLENGE, PHONE), code);
assert.notEqual(deriveDeviceOtp('another-challenge', PHONE), code);
assert.notEqual(deriveDeviceOtp(CHALLENGE, '+919876543211'), code);

console.log('device-otp.test.ts: all checks passed');
