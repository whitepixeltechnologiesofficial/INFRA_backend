/**
 * Browser storage: IndexedDB, everything encrypted at rest with a key the page
 * can use but nobody can read out (WebCrypto, extractable: false; TAD 8.7).
 *
 * One database per account. Two stores: "kv" (keys and sessions) and "chat"
 * (chats and messages).
 */
import type { KeyValueStore } from "./client.js";
import type { ChatDb, DbOp } from "./store.js";
import type { Chat, Message } from "./types.js";

const enc = new TextEncoder();
const dec = new TextDecoder();
type Sealed = { iv: Uint8Array<ArrayBuffer>; ct: ArrayBuffer };

const done = (tx: IDBTransaction): Promise<void> =>
  new Promise((ok, no) => {
    tx.oncomplete = () => ok();
    tx.onerror = () => no(tx.error);
    tx.onabort = () => no(tx.error ?? new Error("aborted"));
  });
const ask = <T>(r: IDBRequest<T>): Promise<T> =>
  new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });

export type BrowserStorage = { kv: KeyValueStore; db: ChatDb; close(): void; destroy(): Promise<void> };

export async function openBrowserStorage(name: string): Promise<BrowserStorage> {
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore("kv");
    open.result.createObjectStore("chat");
    open.result.createObjectStore("key");
  };
  const idb = await ask(open);
  // Another tab deletes or upgrades the database: let go, do not block it.
  idb.onversionchange = () => idb.close();

  let key = (await ask(idb.transaction("key").objectStore("key").get("k"))) as CryptoKey | undefined;
  if (!key) {
    const made = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const tx = idb.transaction("key", "readwrite");
    // add() fails if another tab was faster; then theirs is used.
    tx.objectStore("key").add(made, "k");
    await done(tx).catch(() => undefined);
    key = (await ask(idb.transaction("key").objectStore("key").get("k"))) as CryptoKey;
  }
  const k = key;
  // The record's own name is authenticated, so two records cannot be swapped.
  const seal = async (id: string, text: string): Promise<Sealed> => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    return { iv, ct: await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(id) }, k, enc.encode(text)) };
  };
  const unseal = async (id: string, s: Sealed): Promise<string> =>
    dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: s.iv, additionalData: enc.encode(id) }, k, s.ct));

  const kv: KeyValueStore = {
    async get(id) {
      const s = (await ask(idb.transaction("kv").objectStore("kv").get(id))) as Sealed | undefined;
      return s ? unseal(id, s) : null;
    },
    async set(entries) {
      const sealed = await Promise.all(Object.entries(entries).map(async ([id, v]) => [id, v === null ? null : await seal(id, v)] as const));
      const tx = idb.transaction("kv", "readwrite", { durability: "strict" });
      const os = tx.objectStore("kv");
      for (const [id, v] of sealed) {
        if (v === null) os.delete(id);
        else os.put(v, id);
      }
      await done(tx);
    },
    async keys(prefix) {
      return (await ask(idb.transaction("kv").objectStore("kv").getAllKeys(IDBKeyRange.bound(prefix, prefix + "\uffff")))) as string[];
    },
    async clear() {
      const tx = idb.transaction("kv", "readwrite");
      tx.objectStore("kv").clear();
      await done(tx);
    },
  };

  const chatKey = (id: string) => `c:${id}`;
  const messageKey = (chatId: string, id: string) => `m:${chatId}:${id}`;
  const db: ChatDb = {
    async load() {
      const os = idb.transaction("chat").objectStore("chat");
      const [keys, values] = await Promise.all([ask(os.getAllKeys()) as Promise<string[]>, ask(os.getAll()) as Promise<Sealed[]>]);
      const chats: Chat[] = [];
      const messages: { chatId: string; message: Message }[] = [];
      await Promise.all(
        keys.map(async (id, i) => {
          try {
            const v: unknown = JSON.parse(await unseal(id, values[i]!));
            if (id.startsWith("c:")) chats.push(v as Chat);
            else messages.push({ chatId: id.slice(2, 38), message: v as Message });
          } catch {
            /* one damaged record must not hide all others */
          }
        }),
      );
      return { chats, messages };
    },
    async write(ops: DbOp[]) {
      // Only the last write of each record counts.
      const last = new Map<string, unknown>();
      const dropChats: string[] = [];
      for (const o of ops) {
        if (o.op === "chat") last.set(chatKey(o.chat.id), o.chat);
        else if (o.op === "message") last.set(messageKey(o.chatId, o.message.id), o.message);
        else if (o.op === "dropMessage") last.set(messageKey(o.chatId, o.id), null);
        else {
          dropChats.push(o.chatId);
          for (const id of [...last.keys()]) if (id === chatKey(o.chatId) || id.startsWith(`m:${o.chatId}:`)) last.delete(id);
        }
      }
      const sealed = await Promise.all([...last].map(async ([id, v]) => [id, v === null ? null : await seal(id, JSON.stringify(v))] as const));
      const tx = idb.transaction("chat", "readwrite", { durability: "strict" });
      const os = tx.objectStore("chat");
      for (const id of dropChats) {
        os.delete(chatKey(id));
        os.delete(IDBKeyRange.bound(`m:${id}:`, `m:${id}:\uffff`));
      }
      for (const [id, v] of sealed) {
        if (v === null) os.delete(id);
        else os.put(v, id);
      }
      await done(tx);
    },
    async clear() {
      const tx = idb.transaction("chat", "readwrite");
      tx.objectStore("chat").clear();
      await done(tx);
    },
  };
  return {
    kv,
    db,
    close: () => idb.close(),
    destroy: async () => {
      idb.close();
      await ask(indexedDB.deleteDatabase(name)).catch(() => undefined);
    },
  };
}
