/**
 * S4-C4 — Contact sync end-to-end test against a RUNNING backend (LOCAL database).
 *
 * Runs the phone's OWN code (lib/contact-hash.ts) on a fake address book with
 * numbers written the way people save them, sends the hashes to
 * POST /contacts/match exactly like lib/contacts-sync.ts, and checks the result.
 *
 * Run from the repo root (same values as apps/backend/.env):
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."; $env:GLOBAL_SALT="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/contacts-e2e.ts
 */
import { batches, countryOf, hashE164, normalizeContacts } from '../lib/contact-hash';
import { check, finish, linkBrowser, phoneLogin, post, randomPhone, requireSecret } from '../../web/scripts/e2e-helpers';

const SALT = process.env.GLOBAL_SALT ?? '';

/** "+919612345678" -> "96123 45678" (how an Indian contact is usually saved). */
function local(e164: string): string {
  const d = e164.slice(3);
  return `${d.slice(0, 5)} ${d.slice(5)}`;
}

async function main() {
  requireSecret();
  if (!SALT) {
    console.error('Set GLOBAL_SALT first (same value as the backend).');
    process.exit(2);
  }
  console.log('S4-C4 contact sync end-to-end test\n');

  const me = await phoneLogin(randomPhone(), 'Mervin Tester');
  const friend = await phoneLogin(randomPhone(), 'Krisha Tester');
  const stranger = randomPhone(); // not on Sealine

  const addressBook = [
    { name: 'Krisha (college)', numbers: [local(friend.phone)] },
    { name: 'Krisha again', numbers: ['+91 ' + local(friend.phone)] },
    { name: 'Uncle', numbers: [stranger] },
    { name: 'Me', numbers: [me.phone] },
    { name: 'Bank', numbers: ['121'] },
  ];
  const all = normalizeContacts(addressBook, countryOf(me.phone)).filter((c) => c.e164 !== me.phone);
  check('address book -> 2 distinct valid numbers (own number and short code dropped)', all.length === 2, all);

  const byHash = new Map(all.map((c) => [hashE164(c.e164, SALT), c]));
  const found: { userId: string; name: string }[] = [];
  for (const batch of batches([...byHash.keys()])) {
    const r = await post('/contacts/match', { phoneHashes: batch }, me.accessToken);
    check('match -> 200', r.status === 200, r);
    for (const m of r.json.matches ?? []) {
      const localEntry = byHash.get(m.phoneHash);
      if (localEntry) found.push({ userId: m.userId, name: localEntry.name });
    }
  }
  check('the friend is found (phone hash == server hash)', found.length === 1 && found[0]?.userId === friend.userId, found);
  check('shown under the ADDRESS-BOOK name, not the profile name', found[0]?.name === 'Krisha (college)', found);

  // Manual entry: the stranger
  let r = await post('/contacts/match', { phoneHashes: [hashE164(stranger, SALT)] }, me.accessToken);
  check('manual entry of a number not on Sealine -> no match (invite case)', r.status === 200 && r.json.matches.length === 0, r);

  // Sealine Web sees the same people (S4-B5)
  const web = await linkBrowser(me);
  r = await post('/contacts/synced', {}, web.accessToken);
  check('the linked browser lists the friend', r.status === 200 && r.json.contacts?.[0]?.userId === friend.userId, r);

  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});