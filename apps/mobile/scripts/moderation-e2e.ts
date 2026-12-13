/**
 * S4-C7 — Block / unblock and report from a conversation, end-to-end against
 * a RUNNING backend (LOCAL database). Uses the same calls as lib/moderation.ts
 * and the phone's own evidence builder (lib/report-evidence.ts).
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/moderation-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { getMessageCrypto } from '@wpt/crypto/message-crypto';
import { buildEvidence } from '../lib/report-evidence';
import type { ChatMessage } from '../lib/conversation-store';
import { check, finish, phoneLogin, post, randomPhone, requireSecret } from '../../web/scripts/e2e-helpers';

const crypto = getMessageCrypto();

async function send(from: { accessToken: string }, toUserId: string, text: string) {
  return post(
    '/relay/send',
    {
      clientMessageId: randomUUID(),
      recipientUserId: toUserId,
      ciphertext: await crypto.encryptForDevice({ recipientDeviceId: toUserId, plaintext: text }),
      messageType: 'text',
    },
    from.accessToken,
  );
}

async function main() {
  requireSecret();
  console.log('S4-C7 block / report end-to-end test\n');
  const me = await phoneLogin(randomPhone(), 'Mervin Tester');
  const spammer = await phoneLogin(randomPhone(), 'Spam Tester');

  let r = await post('/blocks/check', { blockedPhone: spammer.phone }, me.accessToken);
  check('not blocked at first', r.status === 200 && r.json.isBlocked === false, r);

  r = await post('/blocks/block', { blockedPhone: spammer.phone }, me.accessToken);
  check('block -> ok', r.status === 200 || r.status === 201, r);
  r = await post('/blocks/check', { blockedPhone: spammer.phone }, me.accessToken);
  check('check -> blocked (the chat shows "You blocked …")', r.json.isBlocked === true, r);

  r = await send(spammer, me.userId, 'buy now');
  check('they cannot message me -> 403 BLOCKED', r.status === 403 && r.json.error === 'BLOCKED', r);
  r = await send(me, spammer.userId, 'stop');
  check('I cannot message them either (two-way, TAD §15.1) -> 403', r.status === 403, r);

  r = await post('/blocks/unblock', { blockedPhone: spammer.phone }, me.accessToken);
  check('unblock -> ok', r.status === 200, r);
  r = await send(spammer, me.userId, 'hello again');
  check('after unblock they can message again', r.status === 200, r);

  // Report a message with the phone's own evidence builder
  const now = Date.now();
  const chat: ChatMessage[] = Array.from({ length: 25 }, (_, i) => ({
    id: `m${i}`,
    mine: i % 3 === 0,
    text: `line ${i}`,
    at: now - (25 - i) * 60_000,
  }));
  const evidence = buildEvidence(chat, 'm24', 'Spam Tester', now);
  check('evidence: 20 messages ending at the reported one', evidence.length === 20 && evidence.at(-1)?.content === 'Me: line 24' && evidence[0]?.content === 'Spam Tester: line 5');
  r = await post('/reports/file', { reportedPhone: spammer.phone, messages: evidence }, me.accessToken);
  check('report -> filed', (r.status === 200 || r.status === 201) && typeof r.json.reportId === 'string', r);
  r = await post('/reports/get', { reportId: r.json.reportId }, me.accessToken);
  const snap = r.json?.decryptedMessageSnapshot;
  check('the server kept at most 20 messages of evidence', Array.isArray(snap) && snap.length > 0 && snap.length <= 20, snap?.length);

  r = await post('/reports/file', { reportedPhone: me.phone, messages: [] }, me.accessToken);
  check('cannot report yourself -> 400', r.status === 400, r);

  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
