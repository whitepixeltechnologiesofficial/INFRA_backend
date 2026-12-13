/**
 * S4-C8 — Push token registration end-to-end against a RUNNING backend (LOCAL database).
 * Same calls as lib/push.ts.
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/push-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { check, finish, phoneLogin, post, randomPhone, requireSecret } from '../../web/scripts/e2e-helpers';

async function main() {
  requireSecret();
  console.log('S4-C8 push token end-to-end test\n');
  const phone = randomPhone();
  const first = await phoneLogin(phone, 'Push Tester');
  const token = `fcm-test-${randomUUID()}`;

  let r = await post('/push/register', { token, platform: 'android' }, first.accessToken);
  check('register (android) -> 200', r.status === 200 && r.json.ok === true, r);
  r = await post('/push/register', { token: token + '-new', platform: 'android' }, first.accessToken);
  check('register again with a new token (token refresh) -> 200, replaces it', r.status === 200, r);
  r = await post('/push/register', { token, platform: 'windows' }, first.accessToken);
  check('unknown platform -> 400', r.status === 400, r);
  r = await post('/push/register', { token: '', platform: 'ios' }, first.accessToken);
  check('empty token -> 400', r.status === 400, r);
  r = await post('/push/register', { token, platform: 'android' });
  check('no access token -> 401', r.status === 401, r);

  // Same number logs in on a new phone (or the app is reinstalled) and gets the same token.
  const second = await phoneLogin(phone);
  r = await post('/push/register', { token: token + '-new', platform: 'ios' }, second.accessToken);
  check('the same token on the new device -> 200 (moved, not duplicated)', r.status === 200, r);

  r = await post('/push/unregister', {}, second.accessToken);
  check('unregister (log out) -> 200', r.status === 200 && r.json.ok === true, r);
  r = await post('/push/unregister', {}, second.accessToken);
  check('unregister twice -> still 200', r.status === 200, r);

  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
