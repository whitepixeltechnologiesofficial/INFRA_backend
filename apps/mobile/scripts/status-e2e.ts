/**
 * S4-C6 — The 4 message states, end-to-end with the phone's REAL engine
 * against a RUNNING backend (LOCAL database).
 *
 *   1. green clock -> grey circle when the other phone receives it
 *   2. grey -> blue when the other phone has the chat open (app in front)
 *   3. app in the background with the chat open -> stays grey until it comes back
 *   4. sender offline while it is read -> blue after reconnect (status sync)
 *   5. blocked -> red clock; tap to retry -> red again; unblocked + retry -> delivered
 *   6. server unreachable while "connected" -> red clock after 5 tries (~30 s)
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/status-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { getMessageCrypto } from '@wpt/crypto/message-crypto';
import { createConversationStore } from '../lib/conversation-store';
import { createMessagingEngine } from '../lib/messaging-engine';
import { API, check, finish, mainSocket, phoneLogin, post, randomPhone, requireSecret, sleep, type Phone } from '../../web/scripts/e2e-helpers';

const crypto = getMessageCrypto();

async function phoneApp(p: Phone, opts: { breakApi?: () => boolean } = {}) {
  const store = createConversationStore();
  const api = async <T>(path: string, body: unknown = {}): Promise<T> => {
    if (opts.breakApi?.() && path === '/relay/send') throw new Error('network down'); // no status = network error
    const r = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.accessToken}` },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error ?? `HTTP_${r.status}`), { status: r.status });
    return data as T;
  };
  const engine = createMessagingEngine(
    {
      api,
      encrypt: (id, text) => crypto.encryptForDevice({ recipientDeviceId: id, plaintext: text }),
      decrypt: (dev, hex) => crypto.decryptFromDevice({ senderDeviceId: dev, ciphertextHex: hex }),
      newId: () => randomUUID(),
      now: () => Date.now(),
      nameFor: () => undefined,
      maxTextLength: 65536,
    },
    store,
  );
  let socket = await mainSocket(p);
  let stop = engine.start(socket);
  return {
    store,
    engine,
    async offline() {
      stop();
      socket.disconnect();
      await sleep(300);
    },
    async online() {
      socket = await mainSocket(p);
      stop = engine.start(socket);
    },
    close() {
      stop();
      socket.disconnect();
    },
  };
}

async function until(ok: () => boolean, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ok()) return true;
    await sleep(100);
  }
  return ok();
}

async function main() {
  requireSecret();
  console.log('S4-C6 message status end-to-end test\n');
  const pa = await phoneLogin(randomPhone(), 'Mervin Tester');
  const pb = await phoneLogin(randomPhone(), 'Krisha Tester');
  let apiBroken = false;
  const A = await phoneApp(pa, { breakApi: () => apiBroken });
  const B = await phoneApp(pb);
  const last = () => A.store.get().chats[pb.userId]?.messages.at(-1);

  // 1
  A.engine.sendText(pb.userId, 'one');
  check('green clock first', last()?.status === 'sent');
  check('grey circle once B has it', await until(() => last()?.status === 'delivered'), last());

  // 2
  B.engine.setOpenChat(pa.userId);
  check('blue circle once B opens the chat', await until(() => last()?.status === 'read'), last());
  A.engine.sendText(pb.userId, 'two (B has the chat open)');
  check('next message goes straight to blue', await until(() => last()?.status === 'read'), last());

  // 3
  B.engine.setAppActive(false);
  A.engine.sendText(pb.userId, 'three (B in background)');
  await until(() => last()?.status === 'delivered');
  await sleep(800);
  check('B in the background: grey, not blue', last()?.status === 'delivered', last());
  B.engine.setAppActive(true);
  check('B back in front: blue', await until(() => last()?.status === 'read'), last());
  B.engine.setOpenChat(null);

  // 4
  A.engine.sendText(pb.userId, 'four');
  await until(() => last()?.status === 'delivered');
  await A.offline();
  B.engine.setOpenChat(pa.userId);
  await sleep(800);
  B.engine.setOpenChat(null);
  check('A offline: still grey on A', last()?.status === 'delivered');
  await A.online();
  check('A back online: blue from the status sync', await until(() => last()?.status === 'read'), last());

  // 5
  let r = await post('/blocks/block', { blockedPhone: pa.phone }, pb.accessToken);
  check('B blocks A', r.status === 200 || r.status === 201, r);
  A.engine.sendText(pb.userId, 'five (blocked)');
  check('blocked: red clock', await until(() => last()?.status === 'failed'), last());
  const failedId = last()!.id;
  A.engine.retry(pb.userId, failedId);
  check('retry -> green clock again at once', last()?.status === 'sent');
  check('still blocked -> red again', await until(() => last()?.status === 'failed'), last());
  r = await post('/blocks/unblock', { blockedPhone: pa.phone }, pb.accessToken);
  check('B unblocks A', r.status === 200, r);
  A.engine.retry(pb.userId, failedId);
  check('retry after unblock -> delivered (same message, same id)', await until(() => last()?.id === failedId && last()?.status === 'delivered'), last());
  const ids = B.store.get().chats[pa.userId]?.messages.filter((m) => m.id === failedId).length;
  check('B has it exactly once', ids === 1, ids);

  // 6
  apiBroken = true;
  A.engine.sendText(pb.userId, 'six (server unreachable)');
  await sleep(1500);
  check('first failures: still green', last()?.status === 'sent' && last()?.queued === true, last());
  console.log('        (waiting ~30 s for 5 tries with back-off)');
  check('after 5 tries while connected: red clock', await until(() => last()?.status === 'failed', 40000), last());
  apiBroken = false;
  A.engine.retry(pb.userId, last()!.id);
  check('tap to retry -> delivered', await until(() => last()?.status === 'delivered'), last());

  A.close();
  B.close();
  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
