// lib/messaging.ts
//
// S4-C5 — Wires the messaging engine (lib/messaging-engine.ts) into the app:
//   - the conversations are saved per account in AsyncStorage
//     (`sealine.chats.v1.<userId>`) and wiped on logout;
//   - every change is mirrored into lib/chat-store.ts, which the Chats tab draws;
//   - the engine listens on the app's one live connection (lib/realtime.ts).
//
// Screens use: useConversation(), openChat(), closeChat(), sendText().

import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { authPost } from './api';
import { setChats, clearChats } from './chat-store';
import { contactFor } from './contacts-sync';
import { createConversationStore, toSummaries, type Conversation, type ConversationState } from './conversation-store';
import { getMessageCrypto } from './message-crypto';
import { createMessagingEngine, type SendResult, type SocketLike } from './messaging-engine';

/** TAD §9.1 — same as MAX_TEXT_LENGTH in packages/shared and on Web. */
export const MAX_TEXT_LENGTH = 65536;

const KEY_PREFIX = 'sealine.chats.v1.';

const store = createConversationStore();
let userId: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let loading = false;

store.subscribe(() => {
  setChats(toSummaries(store.get()));
  if (!userId || loading) return;
  if (saveTimer) clearTimeout(saveTimer);
  const key = KEY_PREFIX + userId;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    AsyncStorage.setItem(key, JSON.stringify(store.get())).catch(() => undefined);
  }, 300);
});

const engine = createMessagingEngine(
  {
    api: authPost,
    encrypt: (recipientId, text) =>
      // STUB crypto ignores the id. With real Signal crypto this becomes one
      // ciphertext per recipient device (known issue).
      getMessageCrypto().encryptForDevice({ recipientDeviceId: recipientId, plaintext: text }),
    decrypt: (senderDeviceId, hex) => getMessageCrypto().decryptFromDevice({ senderDeviceId, ciphertextHex: hex }),
    newId: () => Crypto.randomUUID(),
    now: () => Date.now(),
    nameFor: (id) => contactFor(id)?.name,
    maxTextLength: MAX_TEXT_LENGTH,
  },
  store,
);

/** Load this account's chats and start listening. Returns the stop function. */
export async function startMessaging(forUserId: string, socket: SocketLike): Promise<() => void> {
  if (userId !== forUserId) {
    userId = forUserId;
    loading = true;
    try {
      const raw = await AsyncStorage.getItem(KEY_PREFIX + forUserId);
      const saved = raw ? (JSON.parse(raw) as ConversationState) : null;
      store.reset(saved && typeof saved.chats === 'object' && saved.chats ? saved : { chats: {} });
    } catch {
      store.reset();
    } finally {
      loading = false;
    }
  }
  return engine.start(socket);
}

/** Log out: forget every conversation on this phone. */
export async function clearConversations(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  userId = null;
  store.reset();
  clearChats();
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(KEY_PREFIX)));
  } catch {
    /* ignore */
  }
}

/** The conversation is on screen: create it if new, clear its unread badge. */
export function openChat(partnerUserId: string, name: string | undefined): void {
  store.ensure(partnerUserId, contactFor(partnerUserId)?.name || name || '', Date.now());
  engine.setOpenChat(partnerUserId);
}

export function closeChat(): void {
  engine.setOpenChat(null);
}

export function sendText(partnerUserId: string, text: string): SendResult {
  return engine.sendText(partnerUserId, text);
}

/** React: one conversation, re-drawn on every change. */
export function useConversation(partnerUserId: string): Conversation | undefined {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get().chats[partnerUserId],
    () => store.get().chats[partnerUserId],
  );
}