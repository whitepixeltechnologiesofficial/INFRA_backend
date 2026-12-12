// lib/device-otp.ts
//
// OTPmethod — the phone's half of the shared one-time code.
//
// The backend creates a random `challenge` and returns it. Both sides then
// derive the same 6 digits from `challenge` + phone number:
//
//   SHA-256(`${challenge}:${phoneNumber}`) -> first 8 hex chars -> mod 1e6
//
// This MUST stay byte-for-byte identical to
// apps/backend/src/verification/device-otp.ts (locked by a test vector).

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export const DEVICE_OTP_LENGTH = 6;

export function deriveDeviceOtp(challenge: string, phoneNumber: string): string {
  const hex = bytesToHex(sha256(utf8ToBytes(`${challenge}:${phoneNumber}`)));
  const value = parseInt(hex.slice(0, 8), 16) % 1_000_000;
  return value.toString().padStart(DEVICE_OTP_LENGTH, '0');
}
