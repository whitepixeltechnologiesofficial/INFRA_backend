/**
 * The messaging client: everything between the screens and the server, the
 * same code on the phone and in the browser. The app passes in what differs
 * (storage, HTTP, socket, files), so the whole thing is also tested with Node
 * against the real backend (e2e/).
 *
 * Sending    shown at once with a green clock, then sent from the outbox. One
 *            ciphertext per device of the other person, plus a copy for my own
 *            other device. Every retry keeps the id, so nothing arrives twice.
 * Receiving  decrypt -> inbox on disk -> show -> acknowledge. A crash anywhere
 *            in between loses nothing.
 */
import {
  DecryptError, SignalEngine, encryptMedia, decryptMedia, newSecretKey, openText, sealText,
  type CryptoStorage, type KeyTransport,
} from "@wpt/crypto";
import { APP_NAME, MAX_TEXT_LENGTH } from "@wpt/shared";
import { parseEnvelope, safeFileName, type CallEnvelope, type Envelope, type HistoryChat, type MsgEnvelope } from "./envelope.js";
import { ChatStore, type ChatDb } from "./store.js";
import {
  MEDIA_LIMITS,
  type Account, type ChatWithMessages, type GroupEventKind, type GroupMember, type MediaInfo, type MediaKind, type Message,
  type MessageStatus, type Presence, type ReplyRef,
} from "./types.js";

export interface KeyValueStore extends CryptoStorage {
  keys(prefix: string): Promise<string[]>;
  clear(): Promise<void>;
}
export type SocketLike = {
  readonly connected: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, fn: (...args: any[]) => void): unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  off(event: string, fn: (...args: any[]) => void): unknown;
  emit(event: string, payload: unknown): unknown;
};
export type FileLink = { url: string; method: "PUT" | "GET"; headers: Record<string, string> };
export interface FileStore {
  read(uri: string): Promise<Uint8Array>;
  save(id: string, bytes: Uint8Array, info: { mime: string; name?: string }): Promise<string>;
  remove(uri: string): Promise<void>;
  put(link: FileLink, data: Uint8Array, progress: (done: number) => void): Promise<void>;
  get(link: FileLink, progress: (done: number) => void): Promise<Uint8Array>;
}
export type ClientDeps = {
  userId: string;
  deviceId: string;
  deviceType: "phone" | "web";
  /** Call the backend. Errors carry a numeric `status`, a `code` and the `body`. No status = no connection. */
  post: <T>(path: string, body?: unknown) => Promise<T>;
  get: <T>(path: string) => Promise<T>;
  db: ChatDb;
  kv: KeyValueStore;
  files: FileStore;
  /** The name in this phone's address book, if any. */
  contactName?: (userId: string) => string | undefined;
  newId: () => string;
  now?: () => number;
  yieldToUi?: () => Promise<void>;
  /** A message for the user arrived (sound, badge, browser notification). */
  onIncoming?: (chat: ChatWithMessages, message: Message) => void;
  onCall?: (from: { userId: string; deviceId: string }, env: CallEnvelope, sentAt: number) => void;
  onAccount?: (account: Account) => void;
  log?: (text: string) => void;
};

type Incoming = {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ciphertext: string | null;
  messageType: string;
  clientMessageId: string | null;
  groupId?: string | null;
  createdAt?: string;
};
type Inbox = { env: string; from: string; device: string; group: string | null; outer: string | null; at: number };
type ApiFailure = { status: number | null; code: string; body: Record<string, unknown> };
export type SendResult = "ok" | "empty" | "too_long" | "too_big" | "not_allowed";
type Outcome = "done" | "wait" | "retry" | "stop";
type Device = { id: string; userId: string };

export const MAX_ATTEMPTS = 5;
const MAX_FIX_ROUNDS = 4;
const DAY = 86_400_000;
const RELAY_TYPE: Record<MsgEnvelope["kind"], string> = { text: "text", image: "image", video: "video", voice: "audio", file: "file" };
const PREVIEW: Record<MediaKind, string> = { image: "Photo", video: "Video", voice: "Voice message", file: "File" };

/** One line for the chat list, reply quotes and notifications inside the app. */
export function previewOf(m: Message, nameOf: (userId: string) => string = () => "Someone"): string {
  if (m.deleted) return "This message was deleted";
  if (m.waiting) return "Waiting for this message";
  if (m.kind === "system" && m.system) return systemText(m.system, nameOf);
  if (m.kind === "call" && m.call) return callText(m);
  if (m.kind === "file") return m.media?.name ?? "File";
  if (m.kind !== "text") return PREVIEW[m.kind as MediaKind];
  return m.text;
}
export function callText(m: Message): string {
  const c = m.call!;
  const what = c.video ? "video call" : "voice call";
  const s = Math.round(c.seconds);
  const time = s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const Cap = what[0]!.toUpperCase() + what.slice(1);
  switch (c.outcome) {
    case "answered": return `${Cap}, ${time}`;
    case "declined": return `${Cap} declined`;
    case "busy": return m.mine ? `${Cap}: busy` : `Missed ${what}`;
    case "failed": return `${Cap} could not connect`;
    case "elsewhere": return `${Cap} answered on your other device`;
    default: return m.mine ? `${Cap}: no answer` : `Missed ${what}`;
  }
}
export function systemText(s: { event: GroupEventKind; actor: string | null; target: string | null }, nameOf: (id: string) => string): string {
  const a = s.actor ? nameOf(s.actor) : "";
  const t = s.target ? nameOf(s.target) : "";
  const is = t === "You" ? "are" : "is";
  switch (s.event) {
    case "created": return `${a} created the group`;
    case "added": return `${a} added ${t}`;
    case "removed": return `${a} removed ${t}`;
    case "left": return `${t} left`;
    case "promoted": return a ? `${a} made ${t} an admin` : `${t} ${is} now in charge of the group`;
    case "demoted": return `${t} ${is} no longer an admin`;
    case "settings": return `${a} changed who can send messages`;
    case "info": return `${a} changed the group info`;
    case "security": return `${t} uses a new phone or browser. Compare the security code again.`;
  }
}

const failure = (err: unknown): ApiFailure => {
  const e = err as { status?: unknown; code?: unknown; body?: unknown } | null;
  return {
    status: typeof e?.status === "number" ? e.status : null,
    code: typeof e?.code === "string" ? e.code : "",
    body: (e?.body as Record<string, unknown> | null) ?? {},
  };
};

export class MessagingClient {
  readonly store: ChatStore;
  readonly engine: SignalEngine;
  private readonly d: ClientDeps;
  private readonly now: () => number;
  private socket: SocketLike | null = null;
  private stopped = true;
  private stopFns: (() => void)[] = [];

  private openChatId: string | null = null;
  private onScreen = true;
  private attempts = new Map<string, number>();
  private flushing = false;
  private flushAgain = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private devices = new Map<string, string[]>();
  private groupDevices = new Map<string, Device[]>();
  private inboxTail: Promise<void> = Promise.resolve();
  private groupsTail: Promise<void> = Promise.resolve();
  private profileNames = new Map<string, string>();
  private presence = new Map<string, Presence>();
  private typing = new Map<string, Map<string, ReturnType<typeof setTimeout>>>();
  private liveListeners = new Set<() => void>();
  private liveVersion = 0;
  private lastTyping = { chat: "", at: 0 };
  private keyReplies = new Set<string>();

  constructor(d: ClientDeps) {
    this.d = d;
    this.now = d.now ?? (() => Date.now());
    this.store = new ChatStore(d.db, () => d.log?.("could not save chats"));
    const transport: KeyTransport = {
      upload: async (k) => void (await d.post("/prekeys/upload", k)),
      countOneTimePreKeys: async () => (await d.get<{ oneTimePreKeysRemaining: number }>("/prekeys/count")).oneTimePreKeysRemaining,
      fetchBundle: async (id) => {
        const b = await d.get<Record<string, unknown>>(`/prekeys/bundle/${id}`);
        return {
          identityKey: b.identityKey as string,
          signingPublicKey: b.signingKey as string,
          signedPreKey: { keyId: b.signedPreKeyId as number, publicKey: b.signedPreKey as string, signature: b.signedPreKeySignature as string },
          oneTimePreKey: b.oneTimePreKey ? { keyId: b.oneTimePreKeyId as number, publicKey: b.oneTimePreKey as string } : null,
        };
      },
    };
    this.engine = new SignalEngine({ storage: d.kv, transport, now: this.now, ...(d.yieldToUi ? { yieldToUi: d.yieldToUi } : {}) });
  }

  get selfId(): string {
    return this.d.userId;
  }

  // ── Life ──

  /** Load the saved chats. Call before drawing. */
  async load(): Promise<void> {
    await this.store.load();
    // Uploads and downloads that were running when the app closed.
    for (const c of Object.values(this.store.get().chats)) {
      for (const m of c.messages) {
        if (m.media?.state === "uploading") this.store.update(m.id, { media: { ...m.media, state: "local" } });
        if (m.media?.state === "downloading") this.store.update(m.id, { media: { ...m.media, state: "remote" } });
      }
    }
    await this.drainInbox();
  }

  start(socket: SocketLike): () => void {
    this.socket = socket;
    this.stopped = false;
    const on = <T>(event: string, fn: (p: T) => void) => {
      socket.on(event, fn);
      this.stopFns.push(() => socket.off(event, fn));
    };
    on<Incoming>("message", (m) => void this.queueIncoming(m));
    on<Record<string, unknown>>("message_status", (e) => this.applyStatus(e));
    on<Presence & { userId: string; lastSeenAt: string | null }>("presence", (p) => {
      this.presence.set(p.userId, { online: p.online, lastSeenAt: p.lastSeenAt ? Date.parse(p.lastSeenAt) : null });
      this.bumpLive();
    });
    on<{ userId: string; groupId?: string; on: boolean }>("typing", (t) => this.setTyping(t.groupId ?? t.userId, t.userId, t.on));
    on("group_changed", () => void this.syncGroups());
    on("account_changed", () => void this.syncAccount());
    on("queue_more", () => void this.poll());
    on("connect", () => void this.onConnect());
    on("disconnect", () => {
      this.presence.clear();
      this.typing.clear();
      this.bumpLive();
    });
    // Waiting for someone who has no device right now, or for a slow network.
    const again = setInterval(() => void this.flush(), 60_000);
    this.stopFns.push(() => clearInterval(again));
    if (socket.connected) void this.onConnect();
    this.bumpLive();
    return () => this.stop();
  }

  stop(): void {
    this.stopped = true;
    for (const f of this.stopFns.splice(0)) f();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.socket = null;
    this.bumpLive();
  }

  /** Log out: forget everything on this device, keys included. */
  async wipe(): Promise<void> {
    this.stop();
    for (const c of Object.values(this.store.get().chats)) {
      for (const m of c.messages) if (m.media?.uri) await this.d.files.remove(m.media.uri).catch(() => undefined);
    }
    await this.store.clear();
    await this.d.kv.clear();
  }

  private async onConnect(): Promise<void> {
    if (this.stopped) return;
    this.bumpLive();
    this.socket?.emit("active", { active: this.onScreen });
    this.watchPeople();
    const step = async (name: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        this.d.log?.(`${name}: ${failure(e).code || (e instanceof Error ? e.message : "failed")}`);
      }
    };
    await step("keys", () => this.engine.ensureKeys());
    await step("inbox", () => (this.inboxTail = this.inboxTail.then(() => this.drainInbox()).catch(() => undefined)));
    await step("groups", () => this.syncGroups());
    await step("account", () => this.syncAccount());
    await step("status", () => this.syncStatuses());
    await step("people", () => this.syncPeople());
    if (this.d.deviceType === "web") await step("history", () => this.askHistory());
    await this.flush();
    if (this.openChatId && this.onScreen) this.markRead(this.openChatId);
  }

  // ── Names, presence, typing ──

  nameOf = (userId: string): string =>
    userId === this.d.userId ? "You" : this.d.contactName?.(userId) || this.profileNames.get(userId) || this.store.chat(userId)?.name || `${APP_NAME} user`;

  subscribeLive = (l: () => void): (() => void) => {
    this.liveListeners.add(l);
    return () => void this.liveListeners.delete(l);
  };
  /** Changes whenever presence, typing or the connection changes (for useSyncExternalStore). */
  liveSnapshot = (): number => this.liveVersion;
  private bumpLive(): void {
    this.liveVersion++;
    for (const l of [...this.liveListeners]) l();
  }
  get connected(): boolean {
    return !!this.socket?.connected;
  }
  presenceOf(userId: string): Presence | undefined {
    return this.presence.get(userId);
  }
  /** User ids typing in this chat right now. */
  typingIn(chatId: string): string[] {
    return [...(this.typing.get(chatId)?.keys() ?? [])];
  }
  private setTyping(chatId: string, userId: string, on: boolean): void {
    const m = this.typing.get(chatId) ?? new Map<string, ReturnType<typeof setTimeout>>();
    clearTimeout(m.get(userId));
    m.delete(userId);
    // A lost "stopped typing" must not leave it on for ever.
    if (on) m.set(userId, setTimeout(() => this.setTyping(chatId, userId, false), 6000));
    if (m.size > 0) this.typing.set(chatId, m);
    else this.typing.delete(chatId);
    this.bumpLive();
  }
  /** Call on every key press; sends at most one event every 3 seconds. */
  sendTyping(chatId: string, on: boolean): void {
    const c = this.store.chat(chatId);
    if (!c || !this.connected || c.group?.left) return;
    if (on && this.lastTyping.chat === chatId && this.now() - this.lastTyping.at < 3000) return;
    if (!on && this.lastTyping.chat !== chatId) return;
    this.lastTyping = on ? { chat: chatId, at: this.now() } : { chat: "", at: 0 };
    this.socket?.emit("typing", c.kind === "group" ? { groupId: chatId, on } : { userId: chatId, on });
  }
  private watchPeople(): void {
    const ids = Object.values(this.store.get().chats)
      .filter((c) => c.kind === "direct" && !c.gone)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => c.id);
    const first = this.openChatId && this.store.chat(this.openChatId)?.kind === "direct" ? [this.openChatId] : [];
    this.socket?.emit("watch", { userIds: [...new Set([...first, ...ids])].slice(0, 100) });
  }
  setOnScreen(on: boolean): void {
    this.onScreen = on;
    this.socket?.emit("active", { active: on });
    if (on && this.openChatId) this.markRead(this.openChatId);
  }

  async syncAccount(): Promise<Account> {
    const a = await this.d.post<Account>("/account/get");
    for (const c of Object.values(this.store.get().chats)) {
      const muted = (c.kind === "group" ? a.mutedGroupIds : a.mutedUserIds).includes(c.id);
      if (!!c.muted !== muted) this.store.patchChat(c.id, { muted });
    }
    this.d.onAccount?.(a);
    return a;
  }
  async setMuted(chatId: string, muted: boolean): Promise<void> {
    const c = this.store.chat(chatId);
    if (!c) return;
    await this.d.post("/account/mute", { ...(c.kind === "group" ? { groupId: chatId } : { userId: chatId }), muted });
    this.store.patchChat(chatId, { muted });
  }

  /** Fresh names, photos and "deleted" marks of the people I chat with. */
  async syncPeople(only?: string[]): Promise<void> {
    const ids = only ?? Object.values(this.store.get().chats).filter((c) => c.kind === "direct").map((c) => c.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { people } = await this.d.post<{ people: { userId: string; name: string; about: string; photo: string | null; deleted: boolean }[] }>(
        "/account/people", { userIds: ids.slice(i, i + 100) });
      for (const p of people) {
        if (p.name) this.profileNames.set(p.userId, p.name);
        this.store.patchChat(p.userId, {
          ...(p.deleted ? { gone: true, photo: null } : { gone: false, name: this.nameOf(p.userId), about: p.about, photo: p.photo }),
        });
      }
    }
  }
  /** The address book changed: show its names. */
  refreshNames(): void {
    for (const c of Object.values(this.store.get().chats)) if (c.kind === "direct" && !c.gone) this.store.patchChat(c.id, { name: this.nameOf(c.id) });
  }

  // ── Chats ──

  openDirect(userId: string, name?: string): ChatWithMessages {
    if (name) this.profileNames.set(userId, name);
    const isNew = !this.store.chat(userId);
    const c = this.store.ensure(userId, "direct", this.nameOf(userId), this.now());
    if (isNew) {
      this.watchPeople();
      void this.syncPeople([userId]).catch(() => undefined);
    }
    return c;
  }
  /** The chat on screen (null = none): no unread badge, read receipts go out. */
  setOpenChat(chatId: string | null): void {
    if (this.openChatId && this.openChatId !== chatId) this.sendTyping(this.openChatId, false);
    this.openChatId = chatId;
    if (!chatId) return;
    this.watchPeople();
    if (this.onScreen) this.markRead(chatId);
  }
  private viewing(chatId: string): boolean {
    return this.onScreen && this.openChatId === chatId;
  }
  private markRead(chatId: string): void {
    const c = this.store.chat(chatId);
    if (!c) return;
    const had = c.unread > 0;
    this.store.clearUnread(chatId);
    const items = c.messages.filter((m) => !m.mine && !m.readReported && m.senderDeviceId && m.kind !== "system" && m.kind !== "call").slice(-200);
    if (items.length > 0) {
      for (const m of items) this.store.update(m.id, { readReported: true });
      this.d
        .post("/relay/status/read-many", { items: items.map((m) => ({ senderDeviceId: m.senderDeviceId, clientMessageId: m.id })) })
        .catch((e: unknown) => {
          if (failure(e).status === null) for (const m of items) this.store.update(m.id, { readReported: false });
        });
    }
    if (had) void this.toOwnDevice({ t: "syncread", chat: chatId, at: this.now() }).catch(() => undefined);
  }

  /** Remove from this device only (PRD 10.4). */
  async deleteForMe(messageId: string): Promise<void> {
    const f = this.store.message(messageId);
    if (!f) return;
    if (f.message.media?.uri) await this.d.files.remove(f.message.media.uri).catch(() => undefined);
    this.store.remove(messageId);
  }
  async deleteChat(chatId: string): Promise<void> {
    const c = this.store.chat(chatId);
    if (!c || (c.kind === "group" && !c.group?.left)) return;
    for (const m of c.messages) if (m.media?.uri) await this.d.files.remove(m.media.uri).catch(() => undefined);
    this.store.removeChat(chatId);
  }
  /** Empties a chat on this device but keeps it in the list (a group I am still in). */
  async clearChat(chatId: string): Promise<void> {
    for (const m of [...(this.store.chat(chatId)?.messages ?? [])]) await this.deleteForMe(m.id);
    this.store.clearUnread(chatId);
  }
  /** Mine only, any time, works offline (PRD 10.5). */
  async deleteForEveryone(messageId: string): Promise<void> {
    const f = this.store.message(messageId);
    if (!f?.message.mine || f.message.deleted) return;
    const never = f.message.queued && !this.attempts.has(messageId);
    this.tombstone(messageId);
    if (never) return; // it never left this device
    await this.queueControl(f.chatId, { t: "del", id: messageId });
    void this.toOwnDevice({ t: "syncdel", id: messageId }).catch(() => undefined);
  }
  private tombstone(id: string): void {
    const f = this.store.message(id);
    if (!f) return;
    if (f.message.media?.uri) void this.d.files.remove(f.message.media.uri).catch(() => undefined);
    this.store.update(id, { deleted: true, text: "", kind: "text", media: undefined, replyTo: undefined, queued: false, waiting: false } as Partial<Message>);
  }

  // ── Writing ──

  canSend(c: ChatWithMessages): boolean {
    if (c.kind === "direct") return !c.gone;
    if (!c.group || c.group.left) return false;
    return c.group.whoCanSend === "everyone" || c.group.members.find((m) => m.userId === this.d.userId)?.role !== "member";
  }
  private replyRef(replyToId?: string): ReplyRef | undefined {
    const r = replyToId ? this.store.message(replyToId)?.message : undefined;
    return r && !r.deleted
      ? { id: r.id, senderUserId: r.mine ? this.d.userId : r.senderUserId ?? this.d.userId, preview: previewOf(r).slice(0, 140) }
      : undefined;
  }
  sendText(chatId: string, raw: string, replyToId?: string): SendResult {
    const c = this.store.chat(chatId);
    // Control characters other than new line and tab have no use in a message.
    // eslint-disable-next-line no-control-regex
    const text = raw.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
    if (!c || !this.canSend(c)) return "not_allowed";
    if (!text) return "empty";
    if (text.length > MAX_TEXT_LENGTH) return "too_long";
    this.sendTyping(chatId, false);
    const replyTo = this.replyRef(replyToId);
    this.write(chatId, { kind: "text", text, ...(replyTo ? { replyTo } : {}) });
    return "ok";
  }
  /** `file.uri` must be readable by FileStore.read. */
  sendMedia(chatId: string, kind: MediaKind, file: { uri: string; mime: string; size: number; name?: string; width?: number; height?: number; duration?: number; thumb?: string }): SendResult {
    const c = this.store.chat(chatId);
    if (!c || !this.canSend(c)) return "not_allowed";
    if (file.size <= 0) return "empty";
    if (file.size > MEDIA_LIMITS[kind]) return "too_big";
    const { name: rawName, ...rest } = file;
    const name = safeFileName(rawName);
    this.write(chatId, { kind, text: "", media: { ...rest, ...(name ? { name } : {}), state: "local" } });
    return "ok";
  }
  private write(chatId: string, part: Pick<Message, "kind" | "text"> & Partial<Message>): void {
    // Two messages in the same millisecond keep their order.
    const last = this.store.chat(chatId)?.messages.at(-1);
    const at = Math.max(this.now(), last && last.mine ? last.at + 1 : 0);
    this.store.add(chatId, { id: this.d.newId(), mine: true, at, status: "sent", queued: true, senderUserId: this.d.userId, ...part }, false);
    void this.flush();
  }
  /** Tap on a red clock. */
  retry(messageId: string): void {
    this.attempts.delete(messageId);
    this.store.update(messageId, (m) => ({ status: "sent", queued: true, problem: undefined, ...(m.media && m.media.state === "failed" ? { media: { ...m.media, state: "local" } } : {}) }) as Partial<Message>);
    void this.flush();
  }

  // ── Outbox ──

  private scheduleFlush(ms: number): void {
    if (this.stopped) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.flush();
    }, ms);
  }
  private fail(id: string, problem: string): void {
    this.attempts.delete(id);
    this.store.update(id, (m) => ({ status: "failed", queued: false, problem, ...(m.media && !m.media.id ? { media: { ...m.media, state: "failed" } } : {}) }) as Partial<Message>);
  }

  async flush(): Promise<void> {
    if (this.flushing) {
      this.flushAgain = true;
      return;
    }
    this.flushing = true;
    try {
      do {
        this.flushAgain = false;
        if (!this.connected || this.stopped) return; // offline: stay green and wait for "connect" (TAD 9.3)
        await this.flushControls();
        // One slow or absent person must not hold up the others.
        const held = new Set<string>();
        for (const { chatId, message } of this.store.queued()) {
          if (held.has(chatId)) continue;
          if (!this.connected || this.stopped) return;
          const out = await this.sendOne(chatId, message);
          if (out === "stop") return;
          if (out === "wait") held.add(chatId);
          if (out === "retry") {
            held.add(chatId); // later messages of this chat wait behind it
            const n = (this.attempts.get(message.id) ?? 0) + 1;
            this.attempts.set(message.id, n);
            if (n >= MAX_ATTEMPTS) this.fail(message.id, "Not sent. Tap to try again.");
            else this.scheduleFlush(1000 * 2 ** n);
          }
        }
      } while (this.flushAgain);
    } finally {
      this.flushing = false;
    }
  }

  private envelopeOf(chatId: string, m: Message): MsgEnvelope {
    const media = m.media;
    return {
      t: "msg", id: m.id, chat: chatId, kind: m.kind as MsgEnvelope["kind"], text: m.text,
      ...(media?.id && media.key
        ? {
            media: {
              id: media.id, key: media.key, mime: media.mime, size: media.size,
              ...(media.name ? { name: media.name } : {}), ...(media.width ? { width: media.width } : {}), ...(media.height ? { height: media.height } : {}),
              ...(media.duration !== undefined ? { duration: media.duration } : {}), ...(media.thumb ? { thumb: media.thumb } : {}),
            },
          }
        : {}),
      ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    };
  }

  private async sendOne(chatId: string, m: Message): Promise<Outcome> {
    const c = this.store.chat(chatId);
    if (!c) return "done";
    try {
      if (m.media && !m.media.id) {
        const media = await this.upload(m.id, m.media);
        m = { ...m, media };
      }
      const env = this.envelopeOf(chatId, m);
      this.attempts.set(m.id, this.attempts.get(m.id) ?? 0);
      const r = c.kind === "group"
        ? await this.sendGroup(chatId, env, { type: RELAY_TYPE[env.kind], id: m.id, mediaId: m.media?.id })
        : await this.sendDirect(chatId, env, { type: RELAY_TYPE[env.kind], id: m.id, mediaId: m.media?.id, copy: { t: "sync", at: m.at, group: false, env } });
      if (r === "nobody") return "wait"; // logged out everywhere: stays green until they are back
      this.attempts.delete(m.id);
      this.store.update(m.id, { queued: false });
      for (const s of r.statuses) this.applyStatus(s);
      return "done";
    } catch (err) {
      const f = failure(err);
      if (f.status === 401) return "stop"; // logged out: the app is closing the session
      if (f.status === null || f.status >= 500) return "retry";
      if (f.status === 429) {
        const wait = Number(f.body.retryAfterSeconds ?? 0);
        if (wait > 0 && wait <= 120) {
          this.scheduleFlush(wait * 1000);
          return "wait";
        }
      }
      // Its upload expired while it waited: upload it again.
      if (f.code === "MEDIA_NOT_FOUND" && m.media?.id && m.media.uri) {
        const { id: _i, key: _k, ...media } = m.media;
        this.store.update(m.id, { media: { ...media, state: "local" } });
        return "retry";
      }
      this.fail(m.id, this.reason(f));
      return "done";
    }
  }
  private reason(f: ApiFailure): string {
    switch (f.code) {
      case "BLOCKED": return "Not sent. You can't message this person.";
      case "ACCOUNT_RESTRICTED": return "Not sent. Your account can't start new chats right now.";
      case "ADMINS_ONLY": return "Not sent. Only admins can send messages here.";
      case "GROUP_NOT_FOUND": return "Not sent. You are no longer in this group.";
      case "MESSAGE_TOO_LONG": return "Not sent. The message is too long.";
      case "FILE_TOO_LARGE": return "Not sent. The file is too large.";
      case "RATE_LIMITED": return "Not sent. You reached today's limit.";
      case "PERSON_GONE": return "Not sent. This account no longer exists.";
      default: return "Not sent. Tap to try again.";
    }
  }

  private async deviceIds(userId: string, fresh = false): Promise<string[]> {
    const have = this.devices.get(userId);
    if (have && !fresh) return have;
    const r = await this.d.post<{ devices: { deviceId: string; userId: string }[] }>("/prekeys/devices", { userIds: [...new Set([userId, this.d.userId])] });
    for (const u of new Set([userId, this.d.userId])) {
      this.devices.set(u, r.devices.filter((x) => x.userId === u && x.deviceId !== this.d.deviceId).map((x) => x.deviceId));
    }
    return this.devices.get(userId)!;
  }

  // ── Security code ──

  private readonly codeShownFor = new Map<string, string[]>();
  /** 60 digits both people can compare, and whether I marked them as compared. */
  async securityCode(userId: string): Promise<{ code: string; verified: boolean }> {
    const theirs = await this.deviceIds(userId, true);
    if (theirs.length === 0) throw { status: 404, code: "NO_DEVICE", body: {} };
    await this.checkVerified(userId, theirs);
    const code = await this.engine.securityCode(await this.deviceIds(this.d.userId), theirs);
    this.codeShownFor.set(userId, theirs);
    return { code, verified: !!this.store.chat(userId)?.verified };
  }
  async setVerified(userId: string, on: boolean): Promise<void> {
    // Only the devices behind the digits that were on the screen, never one that joined meanwhile.
    const compared = this.codeShownFor.get(userId);
    if (on && !compared) return;
    await this.d.kv.set({ [`verified:${userId}`]: on ? JSON.stringify(compared) : null });
    this.store.patchChat(userId, { verified: on });
  }
  /** A device I never compared joined a person I had verified: say so, before anything goes to it. */
  private async checkVerified(userId: string, deviceIds: string[]): Promise<void> {
    if (!this.store.chat(userId)?.verified) return;
    const known = JSON.parse((await this.d.kv.get(`verified:${userId}`)) ?? "[]") as string[];
    if (deviceIds.every((id) => known.includes(id)) || !this.store.chat(userId)?.verified) return;
    await this.d.kv.set({ [`verified:${userId}`]: null });
    this.store.patchChat(userId, { verified: false });
    this.store.add(userId, { id: this.d.newId(), mine: false, kind: "system", text: "", at: this.now(), system: { event: "security", actor: null, target: userId } }, false);
  }

  /** Encrypt for every device of one person and my own other device, and send it in one request. */
  private async sendDirect(
    userId: string,
    env: Envelope,
    o: { type: string; id: string; mediaId?: string | undefined; copy?: Envelope; only?: string[] },
  ): Promise<{ statuses: Record<string, unknown>[] } | "nobody"> {
    const body = JSON.stringify(env);
    for (let round = 0; ; round++) {
      const to = o.only ?? (await this.deviceIds(userId, round > 0 && !this.devices.has(userId)));
      const own = o.copy && userId !== this.d.userId ? await this.deviceIds(this.d.userId) : [];
      if (to.length === 0) {
        // Ask the server once more before giving up on an old list.
        if (round === 0 && !o.only && (await this.deviceIds(userId, true)).length > 0) continue;
        const { people } = await this.d.post<{ people: { deleted: boolean }[] }>("/account/people", { userIds: [userId] });
        if (!people[0] || people[0].deleted) {
          this.store.patchChat(userId, { gone: true });
          throw { status: 404, code: "PERSON_GONE", body: {} };
        }
        this.devices.delete(userId);
        return "nobody";
      }
      if (!o.only) await this.checkVerified(userId, to);
      try {
        const recipients = [];
        for (const deviceId of to) recipients.push({ deviceId, ciphertext: await this.engine.encrypt(deviceId, body) });
        const selfCopies = [];
        for (const deviceId of own) selfCopies.push({ deviceId, ciphertext: await this.engine.encrypt(deviceId, JSON.stringify(o.copy)) });
        const r = await this.d.post<{ status?: Record<string, unknown> }>("/relay/send", {
          strict: true, clientMessageId: o.id, messageType: o.type, recipients, selfCopies, ...(o.mediaId ? { mediaId: o.mediaId } : {}),
        });
        return { statuses: r.status ? [r.status] : [] };
      } catch (err) {
        const f = failure(err);
        if (round >= MAX_FIX_ROUNDS || o.only) throw err;
        if (f.code === "DEVICES_CHANGED") {
          this.devices.set(userId, f.body.devices as string[]);
          this.devices.set(this.d.userId, f.body.ownDevices as string[]);
        } else if (f.code === "BUNDLE_NOT_AVAILABLE" || f.code === "RECIPIENT_DEVICE_NOT_FOUND") {
          this.devices.clear(); // a device disappeared between the list and now
        } else throw err;
      }
    }
  }

  private async sendGroup(
    groupId: string,
    env: Envelope,
    o: { type: string; id: string; mediaId?: string | undefined },
  ): Promise<{ statuses: Record<string, unknown>[] } | "nobody"> {
    const body = JSON.stringify(env);
    for (let round = 0; ; round++) {
      const g = this.store.chat(groupId)?.group;
      if (!g || g.left) throw { status: 404, code: "GROUP_NOT_FOUND", body: {} };
      let list = this.groupDevices.get(groupId);
      if (!list) {
        const r = await this.d.post<{ devices: { deviceId: string; userId: string }[] }>("/prekeys/devices", { userIds: g.members.map((m) => m.userId) });
        list = r.devices.map((x) => ({ id: x.deviceId, userId: x.userId })).filter((x) => x.id !== this.d.deviceId);
        this.groupDevices.set(groupId, list);
      }
      if (list.length === 0) return { statuses: [] }; // alone in the group: nothing to deliver
      const deviceIds = list.map((x) => x.id);
      try {
        const e = await this.engine.encryptGroup({ groupId, selfDeviceId: this.d.deviceId, epoch: g.epoch, deviceIds, plaintext: body });
        const gk = g.keyId && g.keys[g.keyId] ? { id: g.keyId, key: g.keys[g.keyId]! } : undefined;
        const skd = JSON.stringify({ t: "skd", share: e.share, ...(gk ? { gk } : {}) } satisfies Envelope);
        const keyEnvelopes = [];
        for (const deviceId of e.needKey) keyEnvelopes.push({ deviceId, ciphertext: await this.engine.encrypt(deviceId, skd) });
        const r = await this.d.post<{ statuses?: Record<string, unknown>[] }>("/relay/send", {
          strict: true, recipientGroupId: groupId, clientMessageId: o.id, messageType: o.type, ciphertext: e.ciphertext,
          epoch: g.epoch, deviceIds, keyEnvelopes, ...(o.mediaId ? { mediaId: o.mediaId } : {}),
        });
        await this.engine.markShared(groupId, e.keyId, e.needKey);
        return { statuses: r.statuses ?? [] };
      } catch (err) {
        const f = failure(err);
        if (f.code === "GROUP_HAS_NO_ACTIVE_DEVICES") return { statuses: [] };
        if (round >= MAX_FIX_ROUNDS) throw err;
        if (f.code === "GROUP_CHANGED") {
          this.groupDevices.set(groupId, f.body.devices as Device[]);
          if (f.body.epoch !== g.epoch) await this.syncGroups();
          const now = this.store.chat(groupId)?.group;
          if (now && !now.left && now.epoch !== f.body.epoch) this.patchGroup(groupId, { epoch: f.body.epoch as number });
        } else if (f.code === "BUNDLE_NOT_AVAILABLE") {
          this.groupDevices.delete(groupId);
        } else throw err;
      }
    }
  }

  /** Machine messages that must arrive even if I am offline now (delete for everyone, group key). */
  private async queueControl(chatId: string, env: Envelope): Promise<void> {
    await this.d.kv.set({ [`ctl:${this.now()}:${this.d.newId()}`]: JSON.stringify({ chatId, env }) });
    void this.flush();
  }
  private async flushControls(): Promise<void> {
    for (const key of (await this.d.kv.keys("ctl:")).sort()) {
      const raw = await this.d.kv.get(key);
      if (!raw) continue;
      const { chatId, env } = JSON.parse(raw) as { chatId: string; env: Envelope };
      const c = this.store.chat(chatId);
      try {
        const o = { type: "system", id: this.d.newId() };
        const r = !c ? { statuses: [] } : c.kind === "group" ? await this.sendGroup(chatId, env, o) : await this.sendDirect(chatId, env, o);
        if (r === "nobody") continue;
      } catch (err) {
        const f = failure(err);
        if (f.status === null || f.status >= 500 || f.status === 429 || f.status === 401) return; // later
      }
      await this.d.kv.set({ [key]: null });
    }
  }
  private async toOwnDevice(env: Envelope): Promise<void> {
    const own = await this.deviceIds(this.d.userId);
    if (own.length > 0) await this.sendDirect(this.d.userId, env, { type: "system", id: this.d.newId() });
  }

  // ── Status ──

  private applyStatus(e: Record<string, unknown>): void {
    const id = e.clientMessageId;
    const state = e.state as MessageStatus;
    if (typeof id !== "string" || !["sent", "delivered", "read", "failed"].includes(state)) return;
    const f = this.store.message(id);
    if (!f) return;
    const g = this.store.chat(f.chatId)?.group;
    const at = Date.parse(String((state === "read" ? e.readAt : e.deliveredAt) ?? "")) || this.now();
    this.store.escalate(id, state, {
      userId: String(e.recipientUserId ?? ""),
      group: !!g,
      members: (g?.members ?? []).map((m) => m.userId).filter((u) => u !== this.d.userId),
    }, at);
  }
  private async syncStatuses(): Promise<void> {
    const ids: string[] = [];
    const recent = this.now() - 30 * DAY;
    for (const c of Object.values(this.store.get().chats)) {
      for (const m of c.messages) if (m.mine && !m.queued && m.at > recent && (m.status === "sent" || m.status === "delivered") && m.kind !== "call" && m.kind !== "system") ids.push(m.id);
    }
    for (let i = 0; i < ids.length && i < 1000; i += 100) {
      const r = await this.d.post<{ statuses?: Record<string, unknown>[] }>("/relay/status/sync", { clientMessageIds: ids.slice(-1000).slice(i, i + 100) });
      for (const s of r.statuses ?? []) this.applyStatus(s);
    }
  }

  // ── Receiving ──

  /** One at a time and in order: a group key arrives just before the message it opens. */
  private queueIncoming(m: Incoming): Promise<void> {
    const next = this.inboxTail.then(() => (this.stopped ? undefined : this.receive(m))).catch((e: unknown) => this.d.log?.(`receive: ${e instanceof Error ? e.message : "failed"}`));
    this.inboxTail = next as Promise<void>;
    return next as Promise<void>;
  }
  private async poll(): Promise<void> {
    const r = await this.d.post<{ messages: Incoming[] }>("/relay/poll");
    for (const m of r.messages) await this.queueIncoming(m);
  }
  private ack(m: Incoming): void {
    // If this is lost the server sends it again, and the inbox or the store ignores it.
    this.d.post("/relay/ack", { messageId: m.id }).catch(() => undefined);
  }

  private async receive(m: Incoming): Promise<void> {
    if (!m || typeof m.id !== "string" || !m.ciphertext || !m.senderDeviceId || !m.senderUserId) return;
    const at = m.createdAt ? Date.parse(m.createdAt) || this.now() : this.now();
    const boxKey = `inbox:${at}:${m.id}`;
    if ((await this.d.kv.get(`seen:${m.id}`)) !== null) return this.ack(m);
    // The server says who a device belongs to. The first answer is kept, so it cannot be changed later.
    const owner = await this.d.kv.get(`owner:${m.senderDeviceId}`);
    if (owner === null && m.senderUserId !== this.d.userId) await this.checkVerified(m.senderUserId, [m.senderDeviceId]);
    if (owner !== null && owner !== m.senderUserId) return this.ack(m);
    const group = m.groupId ?? null;
    const box: Inbox = { env: "", from: m.senderUserId, device: m.senderDeviceId, group, outer: m.clientMessageId, at };
    const persist = (text: string) => {
      box.env = text;
      return this.d.kv.set({ [boxKey]: JSON.stringify(box), [`owner:${m.senderDeviceId}`]: m.senderUserId! });
    };
    try {
      // Type byte 3 = encrypted with a sender key; everything else is a 1:1 envelope.
      if (group && m.ciphertext.slice(2, 4) === "03") await this.engine.decryptGroup(group, m.senderDeviceId, m.ciphertext, persist);
      else await this.engine.decrypt(m.senderDeviceId, m.ciphertext, persist);
    } catch (err) {
      if (!(err instanceof DecryptError)) throw err; // storage trouble: not acknowledged, comes again
      await this.unreadable(m, at, err);
      return this.ack(m);
    }
    await this.processInbox(boxKey, box);
    await this.d.kv.set({ [`seen:${m.id}`]: String(this.now()) });
    this.ack(m);
  }
  /** Decrypted before a crash but not shown yet. */
  private async drainInbox(): Promise<void> {
    for (const key of (await this.d.kv.keys("inbox:")).sort()) {
      const raw = await this.d.kv.get(key);
      if (raw) await this.processInbox(key, JSON.parse(raw) as Inbox);
    }
    // The server never repeats an acknowledged message; keep the marks a few days for lost acks.
    const old = this.now() - 3 * DAY;
    const drop: Record<string, null> = {};
    for (const k of await this.d.kv.keys("seen:")) if (Number((await this.d.kv.get(k)) ?? 0) < old) drop[k] = null;
    if (Object.keys(drop).length > 0) await this.d.kv.set(drop);
  }
  private async processInbox(key: string, box: Inbox): Promise<void> {
    const env = parseEnvelope(box.env);
    if (env) await this.handle(env, box);
    await this.store.saved();
    await this.d.kv.set({ [key]: null });
  }

  /** Could not decrypt: show a placeholder, start a fresh session, and ask the sender to send it again. */
  private async unreadable(m: Incoming, at: number, err: DecryptError): Promise<void> {
    this.d.log?.(`unreadable: ${err.reason}`);
    const from = m.senderUserId!;
    const control = m.messageType === "system" || m.messageType === "call";
    const chatId = m.groupId ?? from;
    if (!control && m.clientMessageId && !this.store.message(m.clientMessageId) && from !== this.d.userId) {
      if (!m.groupId) this.openDirect(from);
      this.store.add(chatId, { id: m.clientMessageId, mine: false, kind: "text", text: "", at, senderUserId: from, senderDeviceId: m.senderDeviceId, waiting: true }, !this.viewing(chatId));
    }
    if (err.reason === "identity_changed") return;
    const askedKey = `asked:${m.senderDeviceId}:${m.clientMessageId ?? "session"}`;
    if ((await this.d.kv.get(askedKey)) !== null) return;
    await this.d.kv.set({ [askedKey]: "1" });
    if (!m.groupId || err.reason !== "no_sender_key") await this.engine.resetSession(m.senderDeviceId);
    const env: Envelope = !control && m.clientMessageId ? { t: "resend", id: m.clientMessageId, ...(m.groupId ? { group: m.groupId } : {}) } : { t: "noop" };
    await this.sendDirect(from, env, { type: "system", id: this.d.newId(), only: [m.senderDeviceId] }).catch(() => undefined);
  }

  private async handle(env: Envelope, box: Inbox): Promise<void> {
    const mineToo = box.from === this.d.userId; // from my own other device
    switch (env.t) {
      case "msg":
        if (mineToo) return;
        // The server cannot move a message to another chat or give it another id. The one
        // exception is a message I asked this very person to send again.
        {
          const asked = this.store.message(env.id);
          const again = !!asked?.message.waiting && asked.message.senderUserId === box.from && asked.chatId === (env.chat === this.d.userId ? box.from : env.chat);
          if (!again && (env.chat !== (box.group ?? this.d.userId) || (box.outer !== null && box.outer !== env.id))) return;
          if (again) box = { ...box, group: env.chat === this.d.userId ? null : env.chat };
        }
        await this.show(env, box);
        return;
      case "sync":
        if (mineToo) this.showOwn(env.env.chat, env.group, env.env, env.at);
        return;
      case "syncdel":
        if (mineToo) this.tombstone(env.id);
        return;
      case "syncread":
        if (!mineToo) return;
        {
          const c = this.store.chat(env.chat);
          if (!c) return;
          this.store.patchChat(env.chat, { unread: c.messages.filter((m) => !m.mine && !m.readReported && m.at > env.at).length });
          for (const m of c.messages) if (!m.mine && !m.readReported && m.at <= env.at) this.store.update(m.id, { readReported: true });
        }
        return;
      case "del": {
        const f = this.store.message(env.id);
        // Only the writer can delete, and only in the chat it belongs to (PRD 10.5).
        if (f && !f.message.mine && f.message.senderUserId === box.from && f.chatId === (box.group ?? box.from)) this.tombstone(env.id);
        return;
      }
      case "skd":
        if (box.group !== env.share.groupId) return;
        await this.engine.receiveShare(box.device, env.share);
        if (env.gk) await this.learnGroupKey(env.share.groupId, env.gk);
        return;
      case "gk":
        if (box.group) await this.learnGroupKey(box.group, env);
        return;
      case "gkreq":
        if (box.group) this.answerKeyRequest(box.group, box.device);
        return;
      case "resend":
        await this.resend(env, box);
        return;
      case "histreq":
        if (mineToo && this.d.deviceType === "phone") await this.sendHistory(box.device);
        return;
      case "hist":
        if (mineToo) this.takeHistory(env.chats);
        return;
      case "call":
        this.d.onCall?.({ userId: box.from, deviceId: box.device }, env, box.at);
        return;
      case "noop":
        return;
    }
  }

  private async show(env: MsgEnvelope, box: Inbox): Promise<void> {
    const chatId = box.group ?? box.from;
    if (box.group) {
      if (!this.store.chat(box.group)) await this.syncGroups();
      if (!this.store.chat(box.group)) this.store.ensure(box.group, "group", "Group", box.at);
    } else {
      this.openDirect(box.from);
    }
    this.setTyping(chatId, box.from, false);
    const { id: mediaId, key, ...info } = env.media ?? ({} as NonNullable<MsgEnvelope["media"]>);
    const message: Message = {
      id: env.id, mine: false, kind: env.kind, text: env.text, at: box.at, senderUserId: box.from, senderDeviceId: box.device,
      ...(env.replyTo ? { replyTo: env.replyTo } : {}),
      ...(env.media ? { media: { ...info, id: mediaId, key, state: "remote" as const } } : {}),
    };
    const waiting = this.store.message(env.id);
    if (waiting) {
      // The answer to "send it again".
      if (waiting.message.waiting && waiting.message.senderUserId === box.from && waiting.chatId === chatId) {
        this.store.update(env.id, { ...message, at: waiting.message.at, waiting: false });
      }
      return;
    }
    const viewing = this.viewing(chatId);
    if (!this.store.add(chatId, message, !viewing)) return;
    if (viewing) this.markRead(chatId);
    this.d.onIncoming?.(this.store.chat(chatId)!, message);
    // Photos and voice notes load by themselves; videos and files on a tap.
    if (env.kind === "image" || env.kind === "voice") void this.download(env.id);
  }
  private showOwn(chatId: string, group: boolean, env: MsgEnvelope, at: number): void {
    if (group && !this.store.chat(chatId)) return;
    if (!group) this.openDirect(chatId);
    const { id: mediaId, key, ...info } = env.media ?? ({} as NonNullable<MsgEnvelope["media"]>);
    this.store.add(chatId, {
      id: env.id, mine: true, kind: env.kind, text: env.text, at, senderUserId: this.d.userId, status: "sent",
      ...(env.replyTo ? { replyTo: env.replyTo } : {}),
      ...(env.media ? { media: { ...info, id: mediaId, key, state: "remote" as const } } : {}),
    }, false);
    if (env.kind === "image" || env.kind === "voice") void this.download(env.id);
  }

  /** Someone could not read a message of mine. Only that person, only that device, once. */
  private async resend(env: { id: string; group?: string }, box: Inbox): Promise<void> {
    const f = this.store.message(env.id);
    if (env.group) await this.engine.forgetShared(env.group, box.device);
    if (!f?.message.mine || f.message.deleted || f.message.queued || f.message.kind === "system" || f.message.kind === "call") return;
    const c = this.store.chat(f.chatId)!;
    const allowed = c.kind === "group" ? env.group === f.chatId && c.group?.members.some((m) => m.userId === box.from) : f.chatId === box.from;
    if (!allowed) return;
    const doneKey = `resent:${box.device}:${env.id}`;
    if ((await this.d.kv.get(doneKey)) !== null) return;
    await this.d.kv.set({ [doneKey]: "1" });
    const again = this.envelopeOf(c.kind === "group" ? f.chatId : box.from, f.message);
    if (c.kind === "group") await this.sendGroup(f.chatId, { t: "noop" }, { type: "system", id: this.d.newId() }).catch(() => undefined);
    await this.sendDirect(box.from, again, { type: "system", id: this.d.newId(), only: [box.device] }).catch(() => undefined);
  }

  // ── Files ──

  private async upload(messageId: string, media: MediaInfo): Promise<MediaInfo> {
    const show = (p: Partial<MediaInfo>, quiet = false) => this.store.update(messageId, (m) => (m.media ? { media: { ...m.media, ...p } } : null), quiet);
    show({ state: "uploading", progress: 0 }, true);
    try {
      const plain = await this.d.files.read(media.uri!);
      const { keyHex, data } = await encryptMedia(plain, async (done, total) => {
        show({ progress: (done / total) * 0.2 }, true);
        await this.d.yieldToUi?.();
      });
      const { mediaId, upload } = await this.d.post<{ mediaId: string; upload: FileLink }>("/media/create", { sizeBytes: data.length });
      let last = 0;
      await this.d.files.put(upload, data, (n) => {
        const p = 0.2 + (n / data.length) * 0.8;
        if (p - last < 0.02) return;
        last = p;
        show({ progress: p }, true);
      });
      await this.d.post("/media/uploaded", { mediaId });
      const done: MediaInfo = { ...media, id: mediaId, key: keyHex, state: "ready", progress: 1 };
      show(done);
      return done;
    } catch (err) {
      show({ state: "local", progress: 0 });
      throw err;
    }
  }
  /** Load a received file (or try again). */
  async download(messageId: string): Promise<void> {
    const m = this.store.message(messageId)?.message;
    const media = m?.media;
    if (!media?.id || !media.key || !["remote", "failed"].includes(media.state)) return;
    const show = (p: Partial<MediaInfo>, quiet = false) => this.store.update(messageId, (x) => (x.media ? { media: { ...x.media, ...p } } : null), quiet);
    show({ state: "downloading", progress: 0 }, true);
    try {
      const link = await this.d.post<FileLink>("/media/fetch", { mediaId: media.id });
      const data = await this.d.files.get(link, (n) => show({ progress: Math.min(0.8, (n / media.size) * 0.8) }, true));
      const plain = await decryptMedia(media.key, data, async (done, total) => {
        show({ progress: 0.8 + (done / total) * 0.2 }, true);
        await this.d.yieldToUi?.();
      });
      if (plain.length > 60 * 1024 * 1024) throw new Error("too large");
      const uri = await this.d.files.save(messageId, plain, { mime: media.mime, ...(media.name ? { name: media.name } : {}) });
      if (!this.store.message(messageId)?.message.media) {
        await this.d.files.remove(uri); // deleted for everyone meanwhile
        return;
      }
      show({ state: "ready", uri, progress: 1, size: plain.length });
      await this.store.saved();
      this.d.post("/media/done", { mediaId: media.id }).catch(() => undefined);
    } catch (err) {
      show({ state: failure(err).status === 404 ? "gone" : "failed", progress: 0 });
    }
  }

  // ── Groups ──

  private patchGroup(id: string, patch: Partial<NonNullable<ChatWithMessages["group"]>>): void {
    const g = this.store.chat(id)?.group;
    if (g) this.store.patchChat(id, { group: { ...g, ...patch } });
  }
  isAdmin(chatId: string): boolean {
    const role = this.store.chat(chatId)?.group?.members.find((m) => m.userId === this.d.userId)?.role;
    return role === "owner" || role === "admin";
  }

  syncGroups(): Promise<void> {
    const next = this.groupsTail.then(() => this.syncGroupsNow());
    this.groupsTail = next.catch(() => undefined);
    return next;
  }
  private async syncGroupsNow(): Promise<void> {
    const since = await this.d.kv.get("groups-since");
    type Row = {
      groupId: string; epoch: number; metadataEpoch: number; whoCanSend: "everyone" | "admins_only"; createdAt: string;
      encryptedName: string; encryptedDescription: string | null; encryptedIcon: string | null; members: GroupMember[];
      events: { id: string; kind: GroupEventKind; actorUserId: string | null; targetUserId: string | null; createdAt: string }[];
    };
    const { groups } = await this.d.post<{ groups: Row[] }>("/groups/list", since ? { since } : {});
    let newest = since ?? "";
    for (const g of groups) {
      const before = this.store.chat(g.groupId);
      for (const m of g.members) if (m.name) this.profileNames.set(m.userId, m.name);
      if (!before) this.store.ensure(g.groupId, "group", "Group", Date.parse(g.createdAt) || this.now());
      const was = this.store.chat(g.groupId)!.group;
      const keys = was?.keys ?? (JSON.parse((await this.d.kv.get(`gkeys:${g.groupId}`)) ?? "{}") as Record<string, string>);
      if (was && was.epoch !== g.epoch) this.groupDevices.delete(g.groupId);
      if (was && was.members.length !== g.members.length) this.groupDevices.delete(g.groupId);
      const keyId = g.encryptedName.slice(0, 16);
      const open = (sealed: string | null, what: string): string | null => {
        const key = sealed ? keys[sealed.slice(0, 16)] : undefined;
        try {
          return key && sealed ? openText(key, sealed.slice(16), `${g.groupId}|${what}`) : null;
        } catch {
          return null;
        }
      };
      const name = open(g.encryptedName, "name");
      const iconJson = open(g.encryptedIcon, "icon");
      let icon = was?.icon;
      if (g.encryptedIcon === null) icon = undefined;
      else if (iconJson) {
        const i = JSON.parse(iconJson) as { mediaId: string; key: string; mime: string };
        if (i.mediaId !== icon?.mediaId) icon = i;
      }
      this.store.patchChat(g.groupId, {
        ...(name ? { name } : {}),
        group: {
          epoch: g.epoch, metadataEpoch: g.metadataEpoch, whoCanSend: g.whoCanSend, members: g.members, keys,
          description: g.encryptedDescription ? open(g.encryptedDescription, "description") ?? was?.description ?? "" : "",
          ...(icon ? { icon } : {}),
          ...(keys[keyId] ? { keyId } : was?.keyId ? { keyId: was.keyId } : {}),
        },
      });
      for (const e of g.events) {
        this.store.add(g.groupId, {
          id: e.id, mine: false, kind: "system", text: "", at: Date.parse(e.createdAt), readReported: true,
          system: { event: e.kind, actor: e.actorUserId, target: e.targetUserId },
        }, false);
        if (e.createdAt > newest) newest = e.createdAt;
      }
      if (icon && !icon.uri) void this.loadIcon(g.groupId);
      if (!name) void this.askGroupKey(g.groupId);
      else if (g.metadataEpoch < g.epoch) this.planRekey(g.groupId);
    }
    // Groups that disappeared: I was removed, or left on my other device.
    for (const c of Object.values(this.store.get().chats)) {
      if (c.kind === "group" && c.group && !c.group.left && !groups.some((g) => g.groupId === c.id)) {
        this.patchGroup(c.id, { left: true });
        const id = this.d.newId();
        this.store.add(c.id, { id, mine: false, kind: "system", text: "", at: this.now(), readReported: true, system: { event: "left", actor: null, target: this.d.userId } }, false);
      }
    }
    await this.store.saved();
    if (newest) await this.d.kv.set({ "groups-since": newest });
  }

  private seal(groupId: string, keyId: string, key: string, value: string, what: string): string {
    return keyId + sealText(key, value, `${groupId}|${what}`);
  }
  async createGroup(name: string, memberIds: string[], description = ""): Promise<{ groupId: string; skipped: string[] }> {
    const groupId = this.d.newId();
    const key = newSecretKey();
    const keyId = newSecretKey().slice(0, 16);
    await this.d.kv.set({ [`gkeys:${groupId}`]: JSON.stringify({ [keyId]: key }) });
    const r = await this.d.post<{ skipped: string[] }>("/groups/create", {
      groupId, memberIds,
      encryptedName: this.seal(groupId, keyId, key, name.trim().slice(0, 100), "name"),
      ...(description.trim() ? { encryptedDescription: this.seal(groupId, keyId, key, description.trim().slice(0, 500), "description") } : {}),
    });
    await this.syncGroups();
    await this.queueControl(groupId, { t: "gk", id: keyId, key });
    return { groupId, skipped: r.skipped };
  }
  /** Name, description, icon (undefined = keep, null = remove). */
  async editGroup(groupId: string, change: { name?: string; description?: string; icon?: { bytes: Uint8Array; mime: string } | null }): Promise<void> {
    const c = this.store.chat(groupId);
    if (!c?.group?.keyId) throw new Error("NO_GROUP_KEY");
    let icon = c.group.icon ? { mediaId: c.group.icon.mediaId, key: c.group.icon.key, mime: c.group.icon.mime } : null;
    let iconMediaId: string | undefined;
    if (change.icon === null) icon = null;
    if (change.icon) {
      const { keyHex, data } = await encryptMedia(change.icon.bytes);
      const { mediaId, upload } = await this.d.post<{ mediaId: string; upload: FileLink }>("/media/create", { sizeBytes: data.length });
      await this.d.files.put(upload, data, () => undefined);
      await this.d.post("/media/uploaded", { mediaId });
      icon = { mediaId, key: keyHex, mime: change.icon.mime };
      iconMediaId = mediaId;
    }
    await this.pushInfo(groupId, { name: (change.name ?? c.name).trim().slice(0, 100), description: (change.description ?? c.group.description).trim().slice(0, 500), icon }, { iconMediaId });
    await this.syncGroups();
  }
  private async pushInfo(
    groupId: string,
    v: { name: string; description: string; icon: { mediaId: string; key: string; mime: string } | null },
    o: { iconMediaId?: string | undefined; rekey?: { id: string; key: string } },
  ): Promise<void> {
    for (let round = 0; ; round++) {
      const g = this.store.chat(groupId)?.group;
      if (!g) return;
      const k = o.rekey ?? { id: g.keyId!, key: g.keys[g.keyId!]! };
      try {
        await this.d.post("/groups/info", {
          groupId, epoch: g.epoch,
          encryptedName: this.seal(groupId, k.id, k.key, v.name, "name"),
          encryptedDescription: v.description ? this.seal(groupId, k.id, k.key, v.description, "description") : null,
          encryptedIcon: v.icon ? this.seal(groupId, k.id, k.key, JSON.stringify(v.icon), "icon") : null,
          ...(o.iconMediaId ? { iconMediaId: o.iconMediaId } : {}),
          ...(o.rekey ? { rekey: true } : {}),
        });
        return;
      } catch (err) {
        if (failure(err).code !== "GROUP_CHANGED" || round >= 2) throw err;
        this.patchGroup(groupId, { epoch: failure(err).body.epoch as number });
      }
    }
  }
  async addMembers(groupId: string, memberIds: string[]): Promise<{ added: string[]; skipped: string[] }> {
    const r = await this.d.post<{ added: string[]; skipped: string[] }>("/groups/add", { groupId, memberIds });
    this.groupDevices.delete(groupId);
    await this.syncGroups();
    const g = this.store.chat(groupId)?.group;
    // My next message brings them my key; this one brings the group's name at once.
    if (r.added.length > 0 && g?.keyId) await this.queueControl(groupId, { t: "gk", id: g.keyId, key: g.keys[g.keyId]! });
    return r;
  }
  async removeMember(groupId: string, userId: string): Promise<void> {
    await this.d.post("/groups/remove", { groupId, userId });
    await this.syncGroups();
  }
  async setRole(groupId: string, userId: string, role: "admin" | "member"): Promise<void> {
    await this.d.post("/groups/role", { groupId, userId, role });
    await this.syncGroups();
  }
  async setWhoCanSend(groupId: string, whoCanSend: "everyone" | "admins_only"): Promise<void> {
    await this.d.post("/groups/settings", { groupId, whoCanSend });
    await this.syncGroups();
  }
  /** Throws code LAST_MEMBER when I am the only one left: ask, then call with dissolve (PRD 27.9). */
  async leaveGroup(groupId: string, dissolve = false): Promise<void> {
    await this.d.post("/groups/leave", { groupId, dissolve });
    await this.syncGroups();
  }

  /** People who left know the old Group Key. One admin makes a new one (TAD 8.11). */
  private rekeying = new Set<string>();
  private planRekey(groupId: string): void {
    if (this.rekeying.has(groupId) || !this.isAdmin(groupId)) return;
    this.rekeying.add(groupId);
    const admins = this.store.chat(groupId)!.group!.members.filter((m) => m.role !== "member");
    const turn = Math.max(0, admins.findIndex((m) => m.userId === this.d.userId));
    // The first admin does it now; the others only if nobody did. The browser waits for the phone.
    const wait = turn * 15_000 + (this.d.deviceType === "web" ? 8000 : 0);
    setTimeout(() => {
      const c = this.store.chat(groupId);
      const g = c?.group;
      if (this.stopped || !c || !g || g.left || g.metadataEpoch >= g.epoch || !g.keyId) return void this.rekeying.delete(groupId);
      void (async () => {
        const fresh = { id: newSecretKey().slice(0, 16), key: newSecretKey() };
        const icon = g.icon ? { mediaId: g.icon.mediaId, key: g.icon.key, mime: g.icon.mime } : null;
        // Members get the key first, then the server gets the re-encrypted name.
        await this.learnGroupKey(groupId, fresh, false);
        await this.queueControl(groupId, { t: "gk", id: fresh.id, key: fresh.key });
        await this.pushInfo(groupId, { name: c.name, description: g.description, icon }, { rekey: fresh });
        await this.syncGroups();
      })()
        .catch((e: unknown) => this.d.log?.(`rekey: ${failure(e).code}`))
        .finally(() => this.rekeying.delete(groupId));
    }, wait);
  }
  private async learnGroupKey(groupId: string, k: { id: string; key: string }, refresh = true): Promise<void> {
    const saved = JSON.parse((await this.d.kv.get(`gkeys:${groupId}`)) ?? "{}") as Record<string, string>;
    const keys = { ...saved, ...this.store.chat(groupId)?.group?.keys, [k.id]: k.key };
    await this.d.kv.set({ [`gkeys:${groupId}`]: JSON.stringify(keys) });
    const g = this.store.chat(groupId)?.group;
    this.keyReplies.add(groupId);
    if (g?.keys[k.id] === k.key) return;
    this.patchGroup(groupId, { keys });
    if (refresh) void this.syncGroups().catch(() => undefined);
  }
  private async askGroupKey(groupId: string): Promise<void> {
    const key = `gkask:${groupId}`;
    const last = Number((await this.d.kv.get(key)) ?? 0);
    if (this.now() - last < 60_000) return;
    await this.d.kv.set({ [key]: String(this.now()) });
    await this.queueControl(groupId, { t: "gkreq" });
  }
  /** The first to answer is enough: others wait a random moment and stay quiet if they see the answer. */
  private answerKeyRequest(groupId: string, device: string): void {
    this.keyReplies.delete(groupId);
    const own = this.devices.get(this.d.userId)?.includes(device);
    setTimeout(() => {
      const g = this.store.chat(groupId)?.group;
      if (this.stopped || this.keyReplies.has(groupId) || !g?.keyId || g.left) return;
      void this.queueControl(groupId, { t: "gk", id: g.keyId, key: g.keys[g.keyId]! });
    }, own ? 0 : 500 + Math.random() * 8000);
  }
  private async loadIcon(groupId: string): Promise<void> {
    const icon = this.store.chat(groupId)?.group?.icon;
    if (!icon) return;
    try {
      const link = await this.d.post<FileLink>("/media/fetch", { mediaId: icon.mediaId });
      const bytes = await decryptMedia(icon.key, await this.d.files.get(link, () => undefined));
      const uri = await this.d.files.save(`icon-${icon.mediaId}`, bytes, { mime: icon.mime });
      if (this.store.chat(groupId)?.group?.icon?.mediaId === icon.mediaId) this.patchGroup(groupId, { icon: { ...icon, uri } });
    } catch {
      /* the next sync tries again */
    }
  }

  // ── Calls (calls.ts) ──

  /** Call set-up to every device of a person, or to one device. Not stored, not retried. */
  async sendCall(userId: string, env: CallEnvelope, only?: string): Promise<"ok" | "nobody"> {
    if (!only) this.devices.delete(userId);
    const r = await this.sendDirect(userId, env, { type: "call", id: this.d.newId(), ...(only ? { only: [only] } : {}) });
    return r === "nobody" ? "nobody" : "ok";
  }
  /** "Voice call, 2:13" in the chat. */
  logCall(userId: string, callId: string, mine: boolean, call: NonNullable<Message["call"]>, at: number): void {
    this.openDirect(userId);
    if (this.store.message(callId)) this.store.update(callId, { call });
    else this.store.add(userId, { id: callId, mine, kind: "call", text: "", at, call, readReported: true, senderUserId: mine ? this.d.userId : userId }, !mine && call.outcome !== "answered" && call.outcome !== "declined" && !this.viewing(userId));
  }

  // ── The browser shows the phone's recent chats (PRD 23.1) ──

  private async askHistory(): Promise<void> {
    if ((await this.d.kv.get("history-asked")) !== null) return;
    await this.toOwnDevice({ t: "histreq" });
    await this.d.kv.set({ "history-asked": "1" });
  }
  private async sendHistory(device: string): Promise<void> {
    const chats = Object.values(this.store.get().chats).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 60);
    let part: HistoryChat[] = [];
    let size = 0;
    const send = async () => {
      if (part.length === 0) return;
      await this.sendDirect(this.d.userId, { t: "hist", chats: part }, { type: "system", id: this.d.newId(), only: [device] }).catch(() => undefined);
      part = [];
      size = 0;
    };
    for (const c of chats) {
      const messages: HistoryChat["messages"] = [];
      let bytes = 200;
      // Newest first until about 40 messages or 30 KB of this chat.
      for (const m of [...c.messages].reverse()) {
        if (m.deleted || m.waiting || m.queued || m.kind === "system" || m.kind === "call") continue;
        if (messages.length >= 40) break;
        const { id: _i, key: _k, state: _s, progress: _p, uri: _u, thumb: _t, ...media } = m.media ?? ({} as MediaInfo);
        const h = {
          id: m.id, kind: m.kind as MsgEnvelope["kind"], text: m.text, at: m.at, mine: m.mine,
          ...(m.senderUserId ? { from: m.senderUserId } : {}), ...(m.status ? { status: m.status } : {}),
          ...(!m.mine && !m.readReported && m.senderDeviceId ? { unread: m.senderDeviceId } : {}),
          ...(m.media ? { media } : {}), ...(m.replyTo ? { replyTo: m.replyTo } : {}),
        };
        const n = JSON.stringify(h).length * 3;
        if (bytes + n > 30_000 && messages.length > 0) break;
        if (n > 60_000) continue;
        messages.unshift(h);
        bytes += n;
      }
      if (size + bytes > 60_000) await send();
      part.push({ id: c.id, kind: c.kind, name: c.name, updatedAt: c.updatedAt, messages });
      size += bytes;
    }
    await send();
  }
  private takeHistory(chats: HistoryChat[]): void {
    for (const h of chats) {
      if (h.kind === "group" && !this.store.chat(h.id)) continue; // only groups I am in (syncGroups made them)
      if (h.kind === "direct") this.openDirect(h.id, h.name);
      for (const m of h.messages) {
        const { status, media, from, unread, ...rest } = m;
        this.store.add(h.id, {
          ...rest, ...(unread ? { senderDeviceId: unread } : { readReported: true }), senderUserId: from ?? (m.mine ? this.d.userId : h.id),
          ...(status ? { status: status as MessageStatus } : {}),
          ...(media ? { media: { ...media, state: "gone" as const } } : {}),
        }, !!unread && !this.viewing(h.id));
      }
      if (this.viewing(h.id)) this.markRead(h.id);
    }
  }
}

/**
 * What goes along with a report (PRD 19.5, TAD 15.4): the last 20 messages of
 * this chat, or those of the last 7 days, whichever is less. The user is told
 * before sending. Files are named, never sent.
 */
export function reportEvidence(c: ChatWithMessages, nameOf: (id: string) => string, now = Date.now()): { content: string; createdAt: string }[] {
  return c.messages
    .filter((m) => m.kind !== "system" && m.kind !== "call" && !m.deleted && !m.waiting && m.at > now - 7 * DAY)
    .slice(-20)
    .map((m) => ({
      content: `${m.mine ? "Reporter" : c.kind === "group" ? `Member (${nameOf(m.senderUserId ?? "")})` : "Reported account"}: ${m.kind === "text" ? m.text.slice(0, 3900) : `[${previewOf(m, nameOf)}]`}`,
      createdAt: new Date(m.at).toISOString(),
    }));
}
