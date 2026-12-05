// lib/chat-store.ts
//
// S4-C3 — The list of chats the Chats tab shows, kept in memory.
// Screens read it with hooks/useChatList.ts. Other code changes it only
// through the functions below, so every change re-draws the list.
//
// S4-C5 calls upsertChat() when a message is sent or received, and decides
// how the list is saved on the phone between app starts.

import { sortChats, type ChatSummary } from './chat-list';

let chats: ChatSummary[] = [];
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/** The current list, newest first. The same array is returned until something changes. */
export function getChats(): ChatSummary[] {
  return chats;
}

export function getChat(id: string): ChatSummary | undefined {
  return chats.find((c) => c.id === id);
}

/** Add a chat, or replace the chat with the same id. */
export function upsertChat(chat: ChatSummary): void {
  chats = sortChats([chat, ...chats.filter((c) => c.id !== chat.id)]);
  emit();
}

/** Replace the whole list (for example, after loading it from storage). */
export function setChats(next: readonly ChatSummary[]): void {
  chats = sortChats(next);
  emit();
}

export function removeChat(id: string): void {
  if (!chats.some((c) => c.id === id)) return;
  chats = chats.filter((c) => c.id !== id);
  emit();
}

/** Empty the list (log out). */
export function clearChats(): void {
  if (chats.length === 0) return;
  chats = [];
  emit();
}

/** Call the listener after every change. Returns a function that stops listening. */
export function subscribeChats(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
