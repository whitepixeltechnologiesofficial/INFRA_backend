// lib/messaging-engine.ts
//
// S4-C5 — Sending and receiving 1:1 text messages. Pure TypeScript: the
// phone-only parts (storage, socket, crypto, API) are passed in, so the
// same engine is tested against a real backend with tsx
// (scripts/messaging-e2e.ts). lib/messaging.ts wires it into the app.
//
// Message format — the SAME as Sealine Web (S4-B6), so phone <-> web works:
//   POST /relay/send { clientMessageId (v4 uuid), recipientUserId, ciphertext, messageType: "text" }
//   ciphertext = encryptForDevice() of the plain text (@wpt/crypto, via lib/message-crypto.ts)
//   the receiver gets socket "message" { id, senderDeviceId, senderUserId, ciphertext, clientMessageId, ... }
//
// Send (TAD §9.2): saved at once with a GREEN CLOCK, online or offline, then
// sent from the outbox. Every retry reuses the same clientMessageId, so the
// server never stores it twice. While the connection is down the message
// stays green and waits (TAD §9.3).
//
// Receive: decrypt, save, THEN acknowledge (/relay/ack). If the ack is lost
// the backend sends the message again on the next connect, and the store
// ignores the duplicate. Messages queued while the phone was offline arrive
// on the socket as soon as it connects.
//
// S4-C6 — the 4 status states (PRD §5.5):
//   green clock  sent: written, not delivered yet (also while offline, TAD §9.3)
//   grey circle  delivered: one of the other person's devices acknowledged it
//   blue circle  read: the other person had the chat open
//   red clock    failed: refused by the server (blocked, too long) or 5 tries
//                failed WHILE CONNECTED. Tap it to try again (same id).
// Updates arrive live (socket "message_status") and are re-checked on every
// connect (/relay/status/sync). Read receipts go out (/relay/status/read)
// for messages in the chat on screen while the app is in the foreground.

import type { MessageStatus } from './chat-list';
import type { ConversationStore, ChatMessage } from './conversation-store';

export type SocketLike = {
  readonly connected: boolean;
  on(event: string, fn: (...args: any[]) => void): unknown;
  off(event: string, fn: (...args: any[]) => void): unknown;
};

export type EngineDeps = {
  /** authPost from lib/api.ts. Throws an error with a numeric `status` for non-2xx answers. */
  api: <T>(path: string, body?: unknown) => Promise<T>;
  encrypt: (recipientId: string, text: string) => Promise<string>;
  decrypt: (senderDeviceId: string, ciphertextHex: string) => Promise<string>;
  newId: () => string;
  now: () => number;
  /** Name for a user id: the address-book name when this phone knows them. */
  nameFor: (userId: string) => string | undefined;
  maxTextLength: number;
};

type IncomingMessage = {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ciphertext: string | null;
  messageType: string;
  clientMessageId: string | null;
  groupId: string | null;
  createdAt?: string;
};

type StatusEvent = { clientMessageId: string; state: MessageStatus };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const UNKNOWN_NAME = 'Sealine user';
export const MAX_ATTEMPTS = 5;
const RANK: Record<Exclude<MessageStatus, 'failed'>, number> = { sent: 1, delivered: 2, read: 3 };

function statusOf(err: unknown): number | null {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
}

export type SendResult = 'ok' | 'empty' | 'too_long';

export function createMessagingEngine(deps: EngineDeps, store: ConversationStore) {
  let socket: SocketLike | null = null;
  let openChatId: string | null = null;
  let appActive = true;
  const attempts = new Map<string, number>();
  let flushing = false;
  let flushAgain = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const nameFor = (userId: string) => deps.nameFor(userId) || store.get().chats[userId]?.name || UNKNOWN_NAME;

  function scheduleFlush(ms: number): void {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void flush();
    }, ms);
  }

  // ── Status (S4-C6) ──
  function applyStatus(ev: StatusEvent): void {
    if (!ev || typeof ev.clientMessageId !== 'string') return;
    const found = store.findMine(ev.clientMessageId);
    if (!found) return;
    const { partnerUserId, message } = found;
    const cur = message.status;
    let next: MessageStatus | null = null;
    if (ev.state === 'failed') {
      if (cur === 'sent') next = 'failed';
    } else if (ev.state in RANK) {
      if (!cur || cur === 'failed' || RANK[ev.state] > RANK[cur]) next = ev.state;
    }
    if (next || message.queued) store.update(partnerUserId, message.id, { ...(next ? { status: next } : {}), queued: false });
  }

  async function syncStatuses(): Promise<void> {
    const ids: string[] = [];
    for (const c of Object.values(store.get().chats)) {
      for (const m of c.messages) if (m.mine && !m.queued && (m.status === 'sent' || m.status === 'delivered')) ids.push(m.id);
    }
    if (ids.length === 0) return;
    try {
      const r = await deps.api<{ statuses?: StatusEvent[] }>('/relay/status/sync', { clientMessageIds: ids.slice(-200) });
      for (const st of r.statuses ?? []) applyStatus(st);
    } catch {
      /* the next connect tries again */
    }
  }

  /** Read receipts for everything not yet reported in this chat. */
  function markChatRead(partnerUserId: string): void {
    const c = store.get().chats[partnerUserId];
    if (!c) return;
    for (const m of c.messages) {
      if (m.mine || m.readReported || !m.senderDeviceId) continue;
      store.update(partnerUserId, m.id, { readReported: true });
      deps.api('/relay/status/read', { senderDeviceId: m.senderDeviceId, clientMessageId: m.id }).catch((err: unknown) => {
        // 404 = the sender's status already expired: nothing more to do.
        if (statusOf(err) !== 404) store.update(partnerUserId, m.id, { readReported: false });
      });
    }
  }

  const viewing = (partnerUserId: string) => appActive && openChatId === partnerUserId;

  function markFailed(partnerUserId: string, id: string): void {
    attempts.delete(id);
    store.update(partnerUserId, id, { status: 'failed', queued: false });
    // If the server did accept it (only the answer was lost), record the failure there too.
    deps.api('/relay/status/failed', { clientMessageId: id, reason: 'RETRIES_EXHAUSTED' }).catch(() => undefined);
  }

  async function sendOne(partnerUserId: string, m: ChatMessage): Promise<'done' | 'retry' | 'stop'> {
    let ciphertext: string;
    try {
      ciphertext = await deps.encrypt(partnerUserId, m.text);
    } catch {
      markFailed(partnerUserId, m.id);
      return 'done';
    }
    try {
      const r = await deps.api<{ status?: StatusEvent }>('/relay/send', {
        clientMessageId: m.id,
        recipientUserId: partnerUserId,
        ciphertext,
        messageType: 'text',
      });
      attempts.delete(m.id);
      store.update(partnerUserId, m.id, { queued: false });
      if (r?.status) applyStatus(r.status); // a retried message may already be delivered
      return 'done';
    } catch (err) {
      const status = statusOf(err);
      if (status === 401) return 'stop'; // session over: the app is logging out
      if (status === null || status === 429 || status >= 500) return 'retry';
      // 400 / 403 BLOCKED / 404 no active devices / 413 too long: retrying won't help.
      markFailed(partnerUserId, m.id);
      return 'done';
    }
  }

  async function flush(): Promise<void> {
    if (flushing) {
      flushAgain = true;
      return;
    }
    flushing = true;
    try {
      do {
        flushAgain = false;
        for (const { partnerUserId, message } of store.queued()) {
          if (!socket?.connected) return; // offline gap: stay green, wait for "connect"
          const outcome = await sendOne(partnerUserId, message);
          if (outcome === 'stop') return;
          if (outcome === 'retry') {
            const n = (attempts.get(message.id) ?? 0) + 1;
            attempts.set(message.id, n);
            if (n >= MAX_ATTEMPTS) {
              markFailed(partnerUserId, message.id);
              continue;
            }
            scheduleFlush(1000 * 2 ** n); // keep the order: later messages wait behind this one
            return;
          }
        }
      } while (flushAgain);
    } finally {
      flushing = false;
    }
  }

  async function receive(m: IncomingMessage): Promise<void> {
    if (!m || typeof m.id !== 'string') return;
    if (m.groupId) return; // groups are not built yet (known issue)
    const partner = m.senderUserId;
    if (!partner) return;

    const hasClientId = typeof m.clientMessageId === 'string' && UUID_RE.test(m.clientMessageId);
    let text: string;
    if (m.messageType !== 'text' || !m.ciphertext) {
      text = "This kind of message can't be shown yet.";
    } else {
      try {
        text = await deps.decrypt(m.senderDeviceId, m.ciphertext);
      } catch {
        text = "This message couldn't be decrypted.";
      }
    }
    const created = m.createdAt ? Date.parse(m.createdAt) : NaN;
    store.add(
      partner,
      nameFor(partner),
      {
        id: hasClientId ? (m.clientMessageId as string) : m.id,
        mine: false,
        text,
        at: Number.isFinite(created) ? created : deps.now(),
        senderDeviceId: m.senderDeviceId,
        readReported: !hasClientId,
      },
      !viewing(partner),
    );
    try {
      await deps.api('/relay/ack', { messageId: m.id });
    } catch {
      /* the backend re-sends it on the next connect */
    }
    if (viewing(partner)) markChatRead(partner);
  }

  const onMessage = (m: IncomingMessage) => {
    void receive(m);
  };
  const onConnect = () => {
    void syncStatuses();
    void flush();
  };

  return {
    /** Start listening on the live connection. Returns the stop function. */
    start(s: SocketLike): () => void {
      socket = s;
      s.on('message', onMessage);
      s.on('message_status', applyStatus);
      s.on('connect', onConnect);
      if (s.connected) void syncStatuses();
      void flush();
      return () => {
        s.off('message', onMessage);
        s.off('message_status', applyStatus);
        s.off('connect', onConnect);
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = null;
        socket = null;
      };
    },

    /** Write a message: shown at once with a green clock, sent from the outbox. */
    sendText(partnerUserId: string, raw: string): SendResult {
      const text = raw.trim();
      if (!text) return 'empty';
      if (text.length > deps.maxTextLength) return 'too_long';
      store.add(
        partnerUserId,
        nameFor(partnerUserId),
        { id: deps.newId(), mine: true, text, at: deps.now(), status: 'sent', queued: true },
        false,
      );
      void flush();
      return 'ok';
    },

    /** The conversation on screen (null when none): its messages don't count as unread. */
    setOpenChat(partnerUserId: string | null): void {
      openChatId = partnerUserId;
      if (partnerUserId) {
        store.clearUnread(partnerUserId);
        if (appActive) markChatRead(partnerUserId);
      }
    },

    /** S4-C6: app in the foreground (AppState "active")? Read receipts only go out then. */
    setAppActive(active: boolean): void {
      appActive = active;
      if (active && openChatId) markChatRead(openChatId);
    },

    /** S4-C6: tap on a red clock — send the same message (same id) again. */
    retry(partnerUserId: string, id: string): void {
      attempts.delete(id);
      store.update(partnerUserId, id, { status: 'sent', queued: true });
      void flush();
    },

    /** For tests: wait until the outbox has been tried. */
    flush,
  };
}

export type MessagingEngine = ReturnType<typeof createMessagingEngine>;
