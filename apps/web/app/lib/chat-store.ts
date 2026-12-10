// S4-B5 — This browser's chats and messages, kept ONLY in this browser.
//
// The server deletes a message as soon as it is delivered (TAD §9.2, PRD
// §5.17), so chat history can never be read back from the backend. Web keeps
// its own copy in localStorage, one key per account:
// sealine.chats.v1.<userId>
// It is wiped when this browser logs out or is logged out (shared
// computers). Only what THIS browser sent or received is here; it is not a
// copy of the phone's history (known issue, see the web README).
//
// React screens read it with useChats() (useSyncExternalStore).
import { useSyncExternalStore } from "react";
/** PRD §5.5: red clock, green clock, grey circle, blue circle. */
export type MessageStatus = "failed" | "sent" | "delivered" | "read";
export type ChatMessage = {
/** clientMessageId (uuid) — the same id on the sender and the receiver. */
id: string;
mine: boolean;
text: string;
/** ISO time the message was written (mine) or created on the server (theirs). */
time: string;
/** Only for my messages. */
status?: MessageStatus;
/** S4-B6 — only for my messages: written here but not accepted by the server yet
(the outbox). */
queued?: boolean;
/** Only for their messages: needed to send the read receipt. */
senderDeviceId?: string;
/** Only for their messages: the read receipt was accepted by the server. */
readReported?: boolean;
};
export type Chat = {
partnerUserId: string;
name: string;
messages: ChatMessage[];
unread: number;
/** ISO time of the last message, or of when the chat was opened. */
updatedAt: string;
};
export type ChatState = { chats: Record<string, Chat> };
const PREFIX = "sealine.chats.v1.";
const EMPTY: ChatState = { chats: {} };
let ownerUserId: string | null = null;
let state: ChatState = EMPTY;
const listeners = new Set<() => void>();
function storageKey(userId: string): string {
return `${PREFIX}${userId}`;
}
function isChatState(v: unknown): v is ChatState {
return !!v && typeof v === "object" && typeof (v as ChatState).chats === "object"
&& (v as ChatState).chats !== null;
}
function persist(): void {
if (!ownerUserId) return;
try {
window.localStorage.setItem(storageKey(ownerUserId), JSON.stringify(state));
} catch {
 /* storage full or blocked: the chats still work until the tab closes */
}
}
function emit(): void {
for (const l of [...listeners]) l();
}
function commit(next: ChatState): void {
state = next;
persist();
emit();
}
/** Load the chats of the account this browser is linked to. Call once after
linking. */
export function openChatStore(userId: string): void {
if (ownerUserId === userId) return;
ownerUserId = userId;
let loaded: ChatState = EMPTY;
try {
const raw = window.localStorage.getItem(storageKey(userId));
const parsed: unknown = raw ? JSON.parse(raw) : null;
if (isChatState(parsed)) loaded = parsed;
} catch {
 /* corrupt or blocked: start empty */
}
state = loaded;
emit();
}
/** Forget every account's chats on this browser (log out / logged out). */
export function clearAllChats(): void {
ownerUserId = null;
state = EMPTY;
try {
const keys: string[] = [];
for (let i = 0; i < window.localStorage.length; i++) {
const k = window.localStorage.key(i);
if (k && k.startsWith(PREFIX)) keys.push(k);
}
for (const k of keys) window.localStorage.removeItem(k);
} catch {
 /* ignore */
}
emit();
}
export function getChatState(): ChatState {
return state;
}
export function subscribeChats(listener: () => void): () => void {
listeners.add(listener);
return () => {
listeners.delete(listener);
};
}
/** React hook: the current chats, re-rendering on every change. */
export function useChats(): ChatState {
return useSyncExternalStore(subscribeChats, getChatState, () => EMPTY);
}
/** Create the chat if it does not exist yet; update the name if it is known now.
*/
export function ensureChat(partnerUserId: string, name: string): Chat {
const existing = state.chats[partnerUserId];
if (existing) {
if (name && existing.name !== name) {
const updated = { ...existing, name };
commit({ chats: { ...state.chats, [partnerUserId]: updated } });
return updated;
}
return existing;
}
const chat: Chat = { partnerUserId, name, messages: [], unread: 0, updatedAt: new
Date().toISOString() };
commit({ chats: { ...state.chats, [partnerUserId]: chat } });
return chat;
}
/** Add a message (ignored if a message with the same id is already there). */
export function addMessage(partnerUserId: string, fallbackName: string, message:
ChatMessage, countAsUnread: boolean): boolean {
const chat = state.chats[partnerUserId] ?? ensureChat(partnerUserId,
fallbackName);
if (chat.messages.some((m) => m.id === message.id)) return false;
const messages = [...chat.messages, message].sort((a, b) =>
a.time.localeCompare(b.time));
const updated: Chat = {
...chat,
messages,
unread: countAsUnread ? chat.unread + 1 : chat.unread,
updatedAt: message.time > chat.updatedAt ? message.time : chat.updatedAt,
};
commit({ chats: { ...state.chats, [partnerUserId]: updated } });
return true;
}
/** Change fields of one message. Returns false if it does not exist. */
export function updateMessage(partnerUserId: string, messageId: string, patch:
Partial<ChatMessage>): boolean {
const chat = state.chats[partnerUserId];
if (!chat) return false;
let found = false;
const messages = chat.messages.map((m) => {
if (m.id !== messageId) return m;
found = true;
return { ...m, ...patch };
});
if (!found) return false;
commit({ chats: { ...state.chats, [partnerUserId]: { ...chat, messages } } });
return true;
}
/** Find one of MY messages by id, in any chat. */
export function findMyMessage(messageId: string): { partnerUserId: string; message:
ChatMessage } | null {
for (const chat of Object.values(state.chats)) {
const message = chat.messages.find((m) => m.mine && m.id === messageId);
if (message) return { partnerUserId: chat.partnerUserId, message };
}
return null;
}
/** PRD 6.3: the unread badge clears when the chat is opened. */
export function clearUnread(partnerUserId: string): void {
const chat = state.chats[partnerUserId];
if (!chat || chat.unread === 0) return;
commit({ chats: { ...state.chats, [partnerUserId]: { ...chat, unread: 0 } } });
}
/** Chats for the list, newest first. */
export function sortedChats(s: ChatState): Chat[] {
return Object.values(s.chats).sort((a, b) =>
b.updatedAt.localeCompare(a.updatedAt));
}