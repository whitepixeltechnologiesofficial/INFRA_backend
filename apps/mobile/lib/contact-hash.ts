// lib/contact-hash.ts
//
// S4-C4 — Turn an address-book number into the hash the server matches
// (TAD §14.1–14.2). Pure functions, no React, so they can be unit-tested.
//
//   1. normalise to E.164 with libphonenumber ("98765 43210" -> "+919876543210"),
//      using the user's own country for numbers written without +country code;
//   2. SHA-256 of (GLOBAL_SALT + E.164), lowercase hex.
//
// It MUST give byte-identical output to the backend's phoneHash()
// (apps/backend/src/utils/phone-hash.ts) or nobody would ever match.
// lib/contact-hash.test.ts checks exactly that.

import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/** E.164 ("+919876543210") or null when the text is not a valid phone number. */
export function toE164(raw: string, defaultCountry: CountryCode): string | null {
  const text = raw.trim();
  if (!text) return null;
  const parsed = parsePhoneNumberFromString(text, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

/** The user's own country, from their own E.164 number. Falls back to India. */
export function countryOf(ownE164: string | null | undefined): CountryCode {
  if (!ownE164) return 'IN';
  return parsePhoneNumberFromString(ownE164)?.country ?? 'IN';
}

/** SHA-256(salt + E.164), lowercase hex — same as the backend's phoneHash(). */
export function hashE164(e164: string, salt: string): string {
  if (!salt) throw new Error('EXPO_PUBLIC_GLOBAL_SALT is not set');
  return bytesToHex(sha256(utf8ToBytes(salt + e164)));
}

export type DeviceContact = { name: string; numbers: string[] };
export type NormalizedContact = { name: string; e164: string };

/**
 * Address book -> one entry per distinct valid number. The first name seen
 * for a number wins. Invalid numbers (short codes, typos) are dropped.
 */
export function normalizeContacts(contacts: readonly DeviceContact[], defaultCountry: CountryCode): NormalizedContact[] {
  const seen = new Map<string, string>();
  for (const c of contacts) {
    for (const n of c.numbers) {
      const e164 = toE164(n, defaultCountry);
      if (e164 && !seen.has(e164)) seen.set(e164, c.name.trim() || e164);
    }
  }
  return [...seen.entries()].map(([e164, name]) => ({ name, e164 }));
}

/** Split a list into batches of `size` (the server takes at most 1,000 hashes per call). */
export function batches<T>(items: readonly T[], size = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}