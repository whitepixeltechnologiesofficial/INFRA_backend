/**
 * Every chat of this account on this device. History exists ONLY here: the
 * server deletes a message as soon as it is delivered (PRD 5.17).
 *
 * The state is immutable (a changed chat is a new object), so React redraws
 * only what changed. Every change is also written to the database the app
 * passes in; `saved()` waits until everything so far is on disk.
 */
import type { Chat, ChatState, ChatWithMessages, Message } from "./types.js";

export type DbOp =
  | { op: "chat"; chat: Chat }
  | { op: "message"; chatId: string; message: Message }
  | { op: "dropMessage"; chatId: string; id: string }
  | { op: "dropChat"; chatId: string };

/** The app's database. `write` must do all operations or none. */
export interface ChatDb {
  load(): Promise<{ chats: Chat[]; messages: { chatId: string; message: Message }[] }>;
  write(ops: DbOp[]): Promise<void>;
  clear(): Promise<void>;
}

const EMPTY: ChatState = { chats: {} };
const RANK = { failed: 0, sent: 1, delivered: 2, read: 3 } as const;
const byTime = (a: Message, b: Message): number => a.at - b.at || (a.id < b.id ? -1 : 1);

export class ChatStore {
  private state: ChatState = EMPTY;
  private readonly listeners = new Set<() => void>();
  private ops: DbOp[] = [];
  private writing: Promise<void> = Promise.resolve();
  private scheduled = false;
  /** message id -> chat id, so a status update does not search every chat. */
  private where = new Map<string, string>();

  constructor(
    private readonly db: ChatDb,
    private readonly onSaveError: (err: unknown) => void = () => undefined,
  ) {}

  get = (): ChatState => this.state;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };

  async load(): Promise<void> {
    const { chats, messages } = await this.db.load();
    const next: Record<string, ChatWithMessages> = {};
    for (const c of chats) next[c.id] = { ...c, messages: [] };
    for (const { chatId, message } of messages) {
      next[chatId]?.messages.push(message);
      this.where.set(message.id, chatId);
    }
    for (const c of Object.values(next)) c.messages.sort(byTime);
    this.state = { chats: next };
    this.emit();
  }

  /** Everything changed so far is on disk. Throws when it could not be saved. */
  async saved(): Promise<void> {
    this.flush();
    await this.writing;
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }
  private flush(): void {
    this.scheduled = false;
    if (this.ops.length === 0) return;
    const ops = this.ops;
    this.ops = [];
    this.writing = this.writing.catch(() => undefined).then(() => this.db.write(ops));
    this.writing.catch(this.onSaveError);
  }
  private commit(chat: ChatWithMessages, ops: DbOp[]): void {
    this.state = { chats: { ...this.state.chats, [chat.id]: chat } };
    this.ops.push(...ops);
    if (!this.scheduled) {
      this.scheduled = true;
      setTimeout(() => this.flush(), 50);
    }
    this.emit();
  }
  private meta({ messages: _m, ...chat }: ChatWithMessages): DbOp {
    return { op: "chat", chat };
  }

  chat(id: string): ChatWithMessages | undefined {
    return this.state.chats[id];
  }
  message(id: string): { chatId: string; message: Message } | null {
    const chatId = this.where.get(id);
    const message = chatId ? this.state.chats[chatId]?.messages.find((m) => m.id === id) : undefined;
    return chatId && message ? { chatId, message } : null;
  }

  ensure(id: string, kind: Chat["kind"], name: string, now: number): ChatWithMessages {
    const have = this.state.chats[id];
    if (have) return have;
    const made: ChatWithMessages = { id, kind, name, unread: 0, updatedAt: now, messages: [] };
    this.commit(made, [this.meta(made)]);
    return made;
  }
  patchChat(id: string, patch: Partial<Chat>): void {
    const c = this.state.chats[id];
    if (!c) return;
    if (Object.entries(patch).every(([k, v]) => c[k as keyof Chat] === v)) return;
    const next = { ...c, ...patch };
    this.commit(next, [this.meta(next)]);
  }
  /** False (and nothing changes) when the id is already there. */
  add(chatId: string, message: Message, countUnread: boolean): boolean {
    const c = this.state.chats[chatId];
    if (!c || this.where.has(message.id)) return false;
    this.where.set(message.id, chatId);
    const last = c.messages[c.messages.length - 1];
    const messages = !last || byTime(last, message) <= 0 ? [...c.messages, message] : [...c.messages, message].sort(byTime);
    const next = {
      ...c,
      messages,
      unread: countUnread ? c.unread + 1 : c.unread,
      updatedAt: message.kind === "system" ? c.updatedAt : Math.max(c.updatedAt, message.at),
    };
    this.commit(next, [{ op: "message", chatId, message }, this.meta(next)]);
    return true;
  }
  /** `quiet`: progress numbers are shown but not written to disk. */
  update(id: string, patch: Partial<Message> | ((m: Message) => Partial<Message> | null), quiet = false): boolean {
    const found = this.message(id);
    if (!found) return false;
    const p = typeof patch === "function" ? patch(found.message) : patch;
    if (!p) return false;
    const message = { ...found.message, ...p };
    const c = this.state.chats[found.chatId]!;
    const next = { ...c, messages: c.messages.map((m) => (m.id === id ? message : m)) };
    this.commit(next, quiet ? [] : [{ op: "message", chatId: c.id, message }]);
    return true;
  }
  remove(id: string): void {
    const found = this.message(id);
    if (!found) return;
    this.where.delete(id);
    const c = this.state.chats[found.chatId]!;
    this.commit({ ...c, messages: c.messages.filter((m) => m.id !== id) }, [{ op: "dropMessage", chatId: c.id, id }]);
  }
  removeChat(id: string): void {
    const c = this.state.chats[id];
    if (!c) return;
    for (const m of c.messages) this.where.delete(m.id);
    const { [id]: _gone, ...chats } = this.state.chats;
    this.state = { chats };
    this.ops.push({ op: "dropChat", chatId: id });
    this.flush();
    this.emit();
  }
  clearUnread(id: string): void {
    this.patchChat(id, { unread: 0 });
  }
  /** Move a status forward; never backwards (a late "delivered" after "read"). */
  escalate(id: string, to: keyof typeof RANK, who?: { userId: string; group: boolean; members: string[] }, at?: number): void {
    this.update(id, (m) => {
      if (!m.mine) return null;
      const times = { ...(to === "delivered" && !m.deliveredAt ? { deliveredAt: at } : {}), ...(to === "read" && !m.readAt ? { readAt: at } : {}) };
      const better = (cur: Message["status"], next: Message["status"]) =>
        next === "failed" ? (cur === "sent" ? "failed" : cur) : !cur || cur === "failed" || RANK[next!] > RANK[cur] ? next : cur;
      if (!who?.group) {
        const status = better(m.status, to);
        return status === m.status && !m.queued ? null : { status, queued: false, ...times };
      }
      const receipts = { ...m.receipts, [who.userId]: better(m.receipts?.[who.userId], to)! };
      // A group message is "read" when every member read it.
      const all = who.members.map((u) => receipts[u] ?? "sent");
      const status = all.length === 0 ? "sent" : all.reduce((a, b) => (RANK[a] <= RANK[b] ? a : b));
      return { receipts, status: status === "failed" ? "sent" : status, queued: false };
    });
  }
  /** My messages the server has not accepted yet, oldest first. */
  queued(): { chatId: string; message: Message }[] {
    const out: { chatId: string; message: Message }[] = [];
    for (const c of Object.values(this.state.chats)) for (const m of c.messages) if (m.mine && m.queued) out.push({ chatId: c.id, message: m });
    return out.sort((a, b) => byTime(a.message, b.message));
  }
  async clear(): Promise<void> {
    this.ops = [];
    this.where.clear();
    this.state = EMPTY;
    this.emit();
    await this.writing.catch(() => undefined);
    await this.db.clear();
  }
}

/** For tests and as a last resort when the device refuses storage. */
export function memoryChatDb(): ChatDb {
  const chats = new Map<string, Chat>();
  const messages = new Map<string, { chatId: string; message: Message }>();
  return {
    load: async () => structuredClone({ chats: [...chats.values()], messages: [...messages.values()] }),
    write: async (ops) => {
      for (const o of ops) {
        if (o.op === "chat") chats.set(o.chat.id, o.chat);
        else if (o.op === "message") messages.set(o.message.id, o);
        else if (o.op === "dropMessage") messages.delete(o.id);
        else {
          chats.delete(o.chatId);
          for (const [k, v] of messages) if (v.chatId === o.chatId) messages.delete(k);
        }
      }
    },
    clear: async () => (chats.clear(), messages.clear()),
  };
}

/** Newest first; chats without messages by when they were opened. */
export const sortedChats = (s: ChatState): ChatWithMessages[] => Object.values(s.chats).sort((a, b) => b.updatedAt - a.updatedAt);
