/**
 * S4-C5 — The phone's REAL messaging engine (lib/messaging-engine.ts +
 * lib/conversation-store.ts) end-to-end against a RUNNING backend (LOCAL database).
 *
 * Two "phones" run the engine over real sockets with the real stub crypto:
 *   1. A sends -> green clock at once -> accepted by the server
 *   2. B receives it live, decrypted, under A's name, unread 1
 *   3. B opens the chat -> unread 0
 *   4. B offline: A sends; B reconnects -> gets it (offline queue)
 *   5. A offline: A writes -> stays green and queued; A reconnects -> sent
 *   6. Sealine Web (S4-B6 format) -> phone: received like any other message
 *   7. B blocks A -> A's next message turns into a red clock
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/messaging-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { getMessageCrypto } from '@wpt/crypto/message-crypto';
import { createConversationStore, toSummaries } from '../lib/conversation-store';
import { createMessagingEngine } from '../lib/messaging-engine';
import {
  API,
  check,
  finish,
  linkBrowser,
  mainSocket,
  phoneLogin,
  post,
  randomPhone,
  requireSecret,
  sleep,
  type Phone,
} from '../../web/scripts/e2e-helpers';

const crypto = getMessageCrypto();

function apiFor(token: string) {
  return async <T>(path: string, body: unknown = {}): Promise<T> => {
    const r = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error ?? `HTTP_${r.status}`), { status: r.status });
    return data as T;
  };
}

async function phoneApp(p: Phone, names: Record<string, string>) {
  const store = createConversationStore();
  const engine = createMessagingEngine(
    {
      api: apiFor(p.accessToken),
      encrypt: (id, text) => crypto.encryptForDevice({ recipientDeviceId: id, plaintext: text }),
      decrypt: (dev, hex) => crypto.decryptFromDevice({ senderDeviceId: dev, ciphertextHex: hex }),
      newId: () => randomUUID(),
      now: () => Date.now(),
      nameFor: (id) => names[id],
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

async function until(ok: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ok()) return true;
    await sleep(100);
  }
  return ok();
}

async function main() {
  requireSecret();
  console.log('S4-C5 phone messaging engine end-to-end test\n');

  const pa = await phoneLogin(randomPhone(), 'Mervin Tester');
  const pb = await phoneLogin(randomPhone(), 'Krisha Tester');
  const A = await phoneApp(pa, { [pb.userId]: 'Krisha (college)' });
  const B = await phoneApp(pb, { [pa.userId]: 'Mervin' });

  // 1-2
  check('send -> ok', A.engine.sendText(pb.userId, '  வணக்கம் Krisha 👋  ') === 'ok');
  const mine = () => A.store.get().chats[pb.userId]?.messages.at(-1);
  check('shown at once with a green clock, in the outbox', mine()?.status === 'sent' && mine()?.queued === true, mine());
  check('text is trimmed', mine()?.text === 'வணக்கம் Krisha 👋');
  check('accepted by the server -> leaves the outbox', await until(() => mine()?.queued === false), mine());
  // S4-C6: B is online, so the green clock may already have turned grey.
  check('chat list row: preview, my message, status icon', (() => {
    const row = toSummaries(A.store.get())[0];
    return row?.lastMessagePreview === 'வணக்கம் Krisha 👋' && row.lastMessageFromMe && (row.lastMessageStatus === 'sent' || row.lastMessageStatus === 'delivered') && row.name === 'Krisha (college)';
  })());
  const got = () => B.store.get().chats[pa.userId];
  check('B receives it live, decrypted, under the address-book name', await until(() => got()?.messages.length === 1) && got()?.messages[0]?.text === 'வணக்கம் Krisha 👋' && got()?.name === 'Mervin', got());
  check('same message id on both phones (clientMessageId)', got()?.messages[0]?.id === mine()?.id);
  check('unread 1 while the chat is closed', got()?.unread === 1);

  // 3
  B.engine.setOpenChat(pa.userId);
  check('B opens the chat -> unread 0', got()?.unread === 0);
  B.engine.sendText(pa.userId, 'Hi Mervin!');
  check('A receives the reply', await until(() => (A.store.get().chats[pb.userId]?.messages.length ?? 0) === 2));
  check('reply counts as unread on A (A has no chat open)', A.store.get().chats[pb.userId]?.unread === 1);
  B.engine.setOpenChat(null);

  // 4
  await B.offline();
  A.engine.sendText(pb.userId, 'Are you there?');
  await until(() => mine()?.queued === false);
  check('sent while B was offline', mine()?.text === 'Are you there?' && mine()?.queued === false);
  await B.online();
  check('B gets it when it comes back online', await until(() => got()?.messages.at(-1)?.text === 'Are you there?'), got()?.messages.map((m) => m.text));
  const count = got()?.messages.length;
  await B.offline();
  await B.online();
  await sleep(800);
  check('reconnecting again does not duplicate it (ack worked)', got()?.messages.length === count, got()?.messages.length);

  // 5
  await A.offline();
  A.engine.sendText(pb.userId, 'written offline');
  await sleep(600);
  check('offline: stays green and queued (not red)', mine()?.status === 'sent' && mine()?.queued === true, mine());
  await A.online();
  check('back online: the outbox sends it', await until(() => mine()?.queued === false));
  check('B receives the offline message', await until(() => got()?.messages.at(-1)?.text === 'written offline'));

  // 6
  const web = await linkBrowser(pa);
  const r = await post(
    '/relay/send',
    {
      clientMessageId: randomUUID(),
      recipientUserId: pb.userId,
      ciphertext: await crypto.encryptForDevice({ recipientDeviceId: pb.userId, plaintext: 'from Sealine Web' }),
      messageType: 'text',
    },
    web.accessToken,
  );
  check('Sealine Web sends (S4-B6 format)', r.status === 200, r);
  check('the phone shows the web message in the same chat', await until(() => got()?.messages.at(-1)?.text === 'from Sealine Web'));

  // 7
  const b = await post('/blocks/block', { blockedPhone: pa.phone }, pb.accessToken);
  check('B blocks A', b.status === 200 || b.status === 201, b);
  A.engine.sendText(pb.userId, 'blocked one');
  check('A: red clock (BLOCKED is not retried)', await until(() => mine()?.status === 'failed' && mine()?.queued === false), mine());

  check('too long -> refused before sending', A.engine.sendText(pb.userId, 'a'.repeat(65537)) === 'too_long');
  check('only spaces -> nothing sent', A.engine.sendText(pb.userId, '   ') === 'empty');

  A.close();
  B.close();
  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});