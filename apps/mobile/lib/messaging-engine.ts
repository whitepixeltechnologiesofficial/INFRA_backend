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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const UNKNOWN_NAME = 'Sealine user';

function statusOf(err: unknown): number | null {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
}

export type SendResult = 'ok' | 'empty' | 'too_long';

export function createMessagingEngine(deps: EngineDeps, store: ConversationStore) {
  let socket: SocketLike | null = null;
  let openChatId: string | null = null;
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

  async function sendOne(partnerUserId: string, m: ChatMessage): Promise<'done' | 'retry' | 'stop'> {
    let ciphertext: string;
    try {
      ciphertext = await deps.encrypt(partnerUserId, m.text);
    } catch {
      store.update(partnerUserId, m.id, { status: 'failed', queued: false });
      return 'done';
    }
    try {
      await deps.api('/relay/send', {
        clientMessageId: m.id,
        recipientUserId: partnerUserId,
        ciphertext,
        messageType: 'text',
      });
      store.update(partnerUserId, m.id, { queued: false });
      return 'done';
    } catch (err) {
      const status = statusOf(err);
      if (status === 401) return 'stop'; // session over: the app is logging out
      if (status === null || status === 429 || status >= 500) return 'retry';
      // 400 / 403 BLOCKED / 404 no active devices / 413 too long: retrying won't help.
      store.update(partnerUserId, m.id, { status: 'failed', queued: false });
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
            scheduleFlush(3000); // keep the order: later messages wait behind this one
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
      openChatId !== partner,
    );
    try {
      await deps.api('/relay/ack', { messageId: m.id });
    } catch {
      /* the backend re-sends it on the next connect */
    }
  }

  const onMessage = (m: IncomingMessage) => {
    void receive(m);
  };
  const onConnect = () => {
    void flush();
  };

  return {
    /** Start listening on the live connection. Returns the stop function. */
    start(s: SocketLike): () => void {
      socket = s;
      s.on('message', onMessage);
      s.on('connect', onConnect);
      void flush();
      return () => {
        s.off('message', onMessage);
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
      if (partnerUserId) store.clearUnread(partnerUserId);
    },

    /** For tests: wait until the outbox has been tried. */
    flush,
  };
}

export type MessagingEngine = ReturnType<typeof createMessagingEngine>;