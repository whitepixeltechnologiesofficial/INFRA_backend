// S4-B6 — Sending and receiving 1:1 text messages on Web.
//
// Send (TAD §9.2): the message is saved in this browser with a GREEN CLOCK
// at once (online or offline), then sent from the outbox:
// POST /relay/send { clientMessageId, recipientUserId, ciphertext, messageType:
// "text" }
// The same clientMessageId is used for every retry, so the server never
// stores a message twice.
//
// Status (PRD §5.5): red clock = failed, green clock = sent, grey circle =
// delivered, blue circle = read. Updates come live on the socket
// ("message_status") and are re-checked on every connect (/relay/status/sync).
//
// Failure (TAD §9.3): while the connection is DOWN the message stays green
// and waits. Only when the connection is up and 5 attempts fail (or the
// server refuses it, e.g. blocked) does it turn into a red clock. Tapping the
// red clock sends it again.
//
// Receive: messages arrive on the socket ("message"), including everything
// queued while this browser was closed (the backend sends those on connect).
// Each one is decrypted, saved, then acknowledged (/relay/ack -> grey circle
// for the sender). When the chat is open on screen, a read receipt is sent
// (/relay/status/read -> blue circle).
import { useSyncExternalStore } from "react";
import { MAX_TEXT_LENGTH } from "@wpt/shared";
import { ApiError, apiPost } from "./api-client";
import {
addMessage,
ensureChat,
findMyMessage,
getChatState,
updateMessage,
type ChatMessage,
type MessageStatus,
} from "./chat-store";
import { CryptoDecodeError, decryptText, encryptText } from "./message-crypto";
import { connectMainSocket, onSocketEvent } from "./socket";
/** What the backend pushes for each message (relay.ts / offline-drain.ts). */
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
export const MAX_ATTEMPTS = 5;
const RANK: Record<Exclude<MessageStatus, "failed">, number> = { sent: 1,
delivered: 2, read: 3 };
const UNKNOWN_NAME = "Sealine user";
const names = new Map<string, string>();
const attempts = new Map<string, number>();
let openChatId: string | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;

// ── Connection state, for the "Reconnecting…" strip ──
let connected = false;
const connectionListeners = new Set<() => void>();
function setConnected(value: boolean): void {
if (connected === value) return;
connected = value;
for (const l of [...connectionListeners]) l();
}
export function useConnected(): boolean {
return useSyncExternalStore(
(l) => {
connectionListeners.add(l);
return () => {
connectionListeners.delete(l);
};
},
() => connected,
() => false,
);
}
function nameFor(userId: string): string {
return names.get(userId) || getChatState().chats[userId]?.name || UNKNOWN_NAME;
}
async function loadNames(): Promise<void> {
try {
const r = await apiPost<{ contacts?: Array<{ userId: string; name: string }> }>
("/contacts/synced");
for (const c of r.contacts ?? []) {
if (!c.name) continue;
names.set(c.userId, c.name);
if (getChatState().chats[c.userId]) ensureChat(c.userId, c.name);
}
} catch {
 /* names are cosmetic; chats still work */
}
}
// ── Status ──
function applyStatus(ev: StatusEvent): void {
if (!ev || typeof ev.clientMessageId !== "string") return;
const found = findMyMessage(ev.clientMessageId);
if (!found) return;
const { partnerUserId, message } = found;
const cur = message.status;
let next: MessageStatus | null = null;
if (ev.state === "failed") {
if (cur === "sent") next = "failed";
} else if (ev.state in RANK) {
if (!cur || cur === "failed" || RANK[ev.state] > RANK[cur]) next = ev.state;
}
if (next || message.queued) {
updateMessage(partnerUserId, message.id, { ...(next ? { status: next } : {}),
queued: false });
}
}
async function syncStatuses(): Promise<void> {
const ids: string[] = [];
for (const chat of Object.values(getChatState().chats)) {
for (const m of chat.messages) {
if (m.mine && !m.queued && (m.status === "sent" || m.status === "delivered"))
ids.push(m.id);
}
}
if (ids.length === 0) return;
try {
const r = await apiPost<{ statuses?: StatusEvent[] }>("/relay/status/sync", {
clientMessageIds: ids.slice(-200) });
for (const s of r.statuses ?? []) applyStatus(s);
} catch {
 /* the next connect tries again */
}
}
// ── Outbox ──
function scheduleFlush(ms: number): void {
if (flushTimer !== null) clearTimeout(flushTimer);
flushTimer = setTimeout(() => {
flushTimer = null;
void flush();
}, ms);
}
function queuedMessages(): Array<{ partnerUserId: string; message: ChatMessage }> {
const out: Array<{ partnerUserId: string; message: ChatMessage }> = [];
for (const chat of Object.values(getChatState().chats)) {
for (const m of chat.messages) if (m.mine && m.queued) out.push({
partnerUserId: chat.partnerUserId, message: m });
}
return out.sort((a, b) => a.message.time.localeCompare(b.message.time));
}
function markFailed(partnerUserId: string, messageId: string): void {
attempts.delete(messageId);
updateMessage(partnerUserId, messageId, { status: "failed", queued: false });
// If the server did accept it (only the answer was lost), record the failure there too.
apiPost("/relay/status/failed", { clientMessageId: messageId, reason: "RETRIES_EXHAUSTED" }).catch(() => undefined);
}
type Outcome = "done" | "retry" | "stop";
async function sendOne(partnerUserId: string, m: ChatMessage): Promise<Outcome> {
let ciphertext: string;
try {
// STUB crypto ignores the id. With real Signal crypto this becomes one
// ciphertext per recipient device (the `recipients` form of /relay/send).
ciphertext = await encryptText(partnerUserId, m.text);
} catch {
markFailed(partnerUserId, m.id);
return "done";
}
try {
const r = await apiPost<{ status?: StatusEvent }>("/relay/send", {
clientMessageId: m.id,
recipientUserId: partnerUserId,
ciphertext,
messageType: "text",
});
attempts.delete(m.id);
updateMessage(partnerUserId, m.id, { queued: false });
if (r.status) applyStatus(r.status);
return "done";
} catch (err) {
if (err instanceof ApiError) {
if (err.status === 401) return "stop"; // session over: the app is going back to the QR screen
if (err.status === 429 || err.status >= 500) return "retry";
// 400 / 403 BLOCKED / 404 no active devices / 413 too long: retrying won't help.
markFailed(partnerUserId, m.id);
return "done";
}
return "retry"; // network error
}
}
async function flush(): Promise<void> {
if (flushing) return;
flushing = true;
try {
for (const { partnerUserId, message } of queuedMessages()) {
// Offline gap: stay green and wait for the "connect" event (TAD §9.3).
if (!connected) return;
const outcome = await sendOne(partnerUserId, message);
if (outcome === "stop") return;
if (outcome === "retry") {
const n = (attempts.get(message.id) ?? 0) + 1;
attempts.set(message.id, n);
if (n >= MAX_ATTEMPTS) {
markFailed(partnerUserId, message.id);
continue;
}
// Keep the order: later messages wait behind this one.
scheduleFlush(1000 * 2 ** n);
return;
}
}
} finally {
flushing = false;
}
}
export type SendResult = "ok" | "empty" | "too_long";
/** Write a message. It shows at once with a green clock and is sent from the
outbox. */
export function sendText(partnerUserId: string, raw: string): SendResult {
const text = raw.trim();
if (!text) return "empty";
if (text.length > MAX_TEXT_LENGTH) return "too_long";
addMessage(
partnerUserId,
nameFor(partnerUserId),
{ id: crypto.randomUUID(), mine: true, text, time: new Date().toISOString(),
status: "sent", queued: true },
false,
);
scheduleFlush(0);
return "ok";
}
/** Tap on a red clock: send the same message (same id) again. */
export function retryMessage(partnerUserId: string, messageId: string): void {
attempts.delete(messageId);
updateMessage(partnerUserId, messageId, { status: "sent", queued: true });
scheduleFlush(0);
}
// ── Receive ──
async function receive(m: IncomingMessage): Promise<void> {
if (!m || typeof m.id !== "string") return;
if (m.groupId) return; // groups are not on Web yet (known issue); the phone still gets them
const partner = m.senderUserId;
if (!partner) return; // backend without S4-B6
const hasClientId = typeof m.clientMessageId === "string" &&
UUID_RE.test(m.clientMessageId);
let text: string;
if (m.messageType !== "text" || !m.ciphertext) {
text = "This kind of message can't be shown on Web yet. Open it on your phone.";
} else {
try {
text = await decryptText(m.senderDeviceId, m.ciphertext);
} catch (err) {
text =
err instanceof CryptoDecodeError
? "This message couldn't be decrypted."
: "This message couldn't be opened.";
}
}
const viewing = openChatId === partner && document.visibilityState === "visible";
addMessage(
partner,
nameFor(partner),
{
id: hasClientId ? (m.clientMessageId as string) : m.id,
mine: false,
text,
time: m.createdAt ? new Date(m.createdAt).toISOString() : new Date().toISOString(),
senderDeviceId: m.senderDeviceId,
readReported: !hasClientId, // without a clientMessageId there is nothing to report
},
!viewing,
);
// Saved first, acknowledged second: if the ack is lost, the backend sends it
// again on the next connect and addMessage ignores the duplicate.
try {
await apiPost("/relay/ack", { messageId: m.id });
} catch {
 /* re-sent on next connect */
}
if (viewing) markChatRead(partner);
}
/** Send read receipts for everything unread in this chat. */
export function markChatRead(partnerUserId: string): void {
const chat = getChatState().chats[partnerUserId];
if (!chat) return;
for (const m of chat.messages) {
if (m.mine || m.readReported || !m.senderDeviceId) continue;
updateMessage(partnerUserId, m.id, { readReported: true });
apiPost("/relay/status/read", { senderDeviceId: m.senderDeviceId, clientMessageId: m.id }).catch((err: unknown) => {
// 404 = the sender's status already expired: nothing more to do.
if (!(err instanceof ApiError && err.status === 404))
updateMessage(partnerUserId, m.id, { readReported: false });
});
}
}
/** The conversation on screen (null when none). Sends read receipts for it. */
export function setOpenChat(partnerUserId: string | null): void {
openChatId = partnerUserId;
if (partnerUserId && document.visibilityState === "visible")
markChatRead(partnerUserId);
}
/** Start messaging for the linked session. Returns the stop function. */
export function startMessaging(): () => void {
const socket = connectMainSocket();
if (!socket) return () => {};
const offs = [
onSocketEvent<IncomingMessage>("message", (m) => {
void receive(m);
}),
onSocketEvent<StatusEvent>("message_status", applyStatus),
onSocketEvent("connect", () => {
setConnected(true);
void syncStatuses();
scheduleFlush(0);
}),
onSocketEvent("disconnect", () => setConnected(false)),
];
setConnected(socket.connected);
if (socket.connected) void syncStatuses();
void loadNames();
scheduleFlush(0);
const onVisible = () => {
if (document.visibilityState === "visible" && openChatId)
markChatRead(openChatId);
};
document.addEventListener("visibilitychange", onVisible);
return () => {
for (const off of offs) off();
document.removeEventListener("visibilitychange", onVisible);
if (flushTimer !== null) clearTimeout(flushTimer);
flushTimer = null;
setConnected(false);
};
}