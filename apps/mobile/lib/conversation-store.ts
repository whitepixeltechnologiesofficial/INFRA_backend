// lib/conversation-store.ts
//
// S4-C5 — Every 1:1 conversation on this phone, with its messages.
// No React and no React Native here, so it can be unit-tested with tsx.
//
// The server deletes a message as soon as it is delivered (TAD §9.2, PRD
// §5.17): chat history lives ONLY on the phone. lib/messaging.ts saves this
// state in AsyncStorage per account and mirrors a summary of every chat into
// lib/chat-store.ts, which the Chats tab (S4-C3) draws.

import type { ChatSummary, MessageStatus } from './chat-list';

export type ChatMessage = {
  /** clientMessageId (v4 uuid): the same id on the sender and the receiver. */
  id: string;
  mine: boolean;
  text: string;
  /** ms since 1970: written (mine) or created on the server (theirs). */
  at: number;
  /** Mine only: PRD §5.5 red clock / green clock / grey circle / blue circle. */
  status?: MessageStatus;
  /** Mine only: written but not accepted by the server yet (the outbox). */
  queued?: boolean;
  /** Theirs only: needed for the read receipt (S4-C6). */
  senderDeviceId?: string;
  /** Theirs only: the read receipt was sent (S4-C6). */
  readReported?: boolean;
};

export type Conversation = {
  partnerUserId: string;
  name: string;
  messages: ChatMessage[];
  unread: number;
  /** ms since 1970 of the last message, or when the chat was opened. */
  updatedAt: number;
};

export type ConversationState = { chats: Record<string, Conversation> };

export const EMPTY_STATE: ConversationState = { chats: {} };

type Listener = () => void;

export function createConversationStore(initial: ConversationState = EMPTY_STATE) {
  let state = initial;
  const listeners = new Set<Listener>();

  const commit = (next: ConversationState) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  const put = (c: Conversation) => commit({ chats: { ...state.chats, [c.partnerUserId]: c } });

  return {
    get: () => state,
    /** Replace everything (loaded from storage, or logout). */
    reset(next: ConversationState = EMPTY_STATE) {
      commit(next);
    },
    subscribe(l: Listener): () => void {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },

    /** Create the chat if needed; update the name when a better one is known. */
    ensure(partnerUserId: string, name: string, now: number): Conversation {
      const c = state.chats[partnerUserId];
      if (c) {
        if (name && c.name !== name) {
          const updated = { ...c, name };
          put(updated);
          return updated;
        }
        return c;
      }
      const created: Conversation = { partnerUserId, name, messages: [], unread: 0, updatedAt: now };
      put(created);
      return created;
    },

    /** Add a message. Returns false (and changes nothing) for a duplicate id. */
    add(partnerUserId: string, name: string, m: ChatMessage, countUnread: boolean): boolean {
      const c = state.chats[partnerUserId] ?? this.ensure(partnerUserId, name, m.at);
      if (c.messages.some((x) => x.id === m.id)) return false;
      const messages = [...c.messages, m].sort((a, b) => a.at - b.at);
      put({ ...c, messages, unread: countUnread ? c.unread + 1 : c.unread, updatedAt: Math.max(c.updatedAt, m.at) });
      return true;
    },

    update(partnerUserId: string, id: string, patch: Partial<ChatMessage>): boolean {
      const c = state.chats[partnerUserId];
      if (!c) return false;
      let found = false;
      const messages = c.messages.map((m) => {
        if (m.id !== id) return m;
        found = true;
        return { ...m, ...patch };
      });
      if (found) put({ ...c, messages });
      return found;
    },

    /** PRD 6.3: the unread badge clears when the chat is opened. */
    clearUnread(partnerUserId: string): void {
      const c = state.chats[partnerUserId];
      if (c && c.unread > 0) put({ ...c, unread: 0 });
    },

    findMine(id: string): { partnerUserId: string; message: ChatMessage } | null {
      for (const c of Object.values(state.chats)) {
        const message = c.messages.find((m) => m.mine && m.id === id);
        if (message) return { partnerUserId: c.partnerUserId, message };
      }
      return null;
    },

    /** Outbox, oldest first. */
    queued(): { partnerUserId: string; message: ChatMessage }[] {
      const out: { partnerUserId: string; message: ChatMessage }[] = [];
      for (const c of Object.values(state.chats)) {
        for (const m of c.messages) if (m.mine && m.queued) out.push({ partnerUserId: c.partnerUserId, message: m });
      }
      return out.sort((a, b) => a.message.at - b.message.at);
    },
  };
}

export type ConversationStore = ReturnType<typeof createConversationStore>;

/** One Chats-list row per conversation (the shape S4-C3's list draws). */
export function toSummaries(state: ConversationState): ChatSummary[] {
  return Object.values(state.chats).map((c) => {
    const last = c.messages[c.messages.length - 1];
    return {
      id: c.partnerUserId,
      name: c.name,
      lastMessagePreview: last ? last.text : '',
      lastMessageAt: last ? last.at : null,
      lastMessageFromMe: !!last?.mine,
      lastMessageStatus: last?.mine ? last.status ?? 'sent' : null,
      unreadCount: c.unread,
    };
  });
}