// lib/contact-hash.test.ts — S4-C4
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/contact-hash.test.ts
//
// The phone's hash must equal the backend's hash, byte for byte (TAD §14.1).

import { createHash } from 'node:crypto';
import { batches, countryOf, hashE164, normalizeContacts, toE164 } from './contact-hash';

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) {
    console.error(`FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const SALT = 'test_salt_0123456789';
// Exactly what apps/backend/src/utils/phone-hash.ts does.
const backendHash = (e164: string) => createHash('sha256').update(SALT + e164).digest('hex');

check('India, no country code', toE164('98765 43210', 'IN') === '+919876543210');
check('India, with 0 prefix', toE164('098765-43210', 'IN') === '+919876543210');
check('India, +91 with spaces', toE164('+91 98765 43210', 'IN') === '+919876543210');
check('US number written with +1 on an Indian phone', toE164('+1 (650) 253-0000', 'IN') === '+16502530000');
check('short code is rejected', toE164('121', 'IN') === null);
check('letters are rejected', toE164('call me', 'IN') === null);
check('empty is rejected', toE164('   ', 'IN') === null);

check('own country from own number (+91)', countryOf('+919876543210') === 'IN');
check('own country from own number (+1)', countryOf('+16502530000') === 'US');
check('own country falls back to IN', countryOf(null) === 'IN');

check('hash equals the backend hash', hashE164('+919876543210', SALT) === backendHash('+919876543210'));
check('hash is 64 lowercase hex', /^[0-9a-f]{64}$/.test(hashE164('+16502530000', SALT)));
check('different salt -> different hash', hashE164('+919876543210', 'other') !== backendHash('+919876543210'));

let threw = false;
try {
  hashE164('+919876543210', '');
} catch {
  threw = true;
}
check('empty salt throws (never send unsalted hashes)', threw);

const normalized = normalizeContacts(
  [
    { name: 'Amma', numbers: ['98765 43210', '+91 98765 43210'] },
    { name: 'Amma (work)', numbers: ['098765 43210'] },
    { name: 'Bank', numbers: ['121'] },
    { name: '  ', numbers: ['+16502530000'] },
  ],
  'IN',
);
check('duplicates merged, first name wins', normalized.length === 2 && normalized[0]?.name === 'Amma', normalized);
check('blank name falls back to the number', normalized[1]?.name === '+16502530000', normalized);

const b = batches(Array.from({ length: 2501 }, (_, i) => i));
check('2,501 items -> batches of 1000, 1000, 501', b.length === 3 && b[2]?.length === 501);

console.log(`\ncontact-hash.test.ts: ${passed} checks passed`);