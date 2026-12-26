// Chats and encryption keys on this phone, in one SQLite database that is
// itself encrypted (SQLCipher). The database key is random, made on the first
// start, and lives in the phone's key store (TAD 13).
import { randomBytes } from '@noble/hashes/utils.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import * as SQLite from 'expo-sqlite';
import type { Chat, ChatDb, DbOp, KeyValueStore, Message } from '@wpt/messaging';
import { secure } from './secure';

const NAME = 'chats.db';
const KEY = 'dbKey';
export type Storage = { kv: KeyValueStore; db: ChatDb; reset(): Promise<void> };

async function openDb(): Promise<SQLite.SQLiteDatabase> {
  const attempt = async (): Promise<SQLite.SQLiteDatabase> => {
    let key = await secure.get(KEY);
    if (!key || !/^[0-9a-f]{64}$/.test(key)) {
      key = bytesToHex(randomBytes(32));
      await secure.set(KEY, key);
    }
    const db = await SQLite.openDatabaseAsync(NAME);
    try {
      await db.execAsync(`PRAGMA key = "x'${key}'"`);
      const cipher = await db.getFirstAsync<{ cipher_version?: string }>('PRAGMA cipher_version');
      // Never write chats or keys into a plain database by mistake.
      if (!cipher?.cipher_version) throw new Error('NO_ENCRYPTION');
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = FULL;
        PRAGMA secure_delete = ON;
        CREATE TABLE IF NOT EXISTS kv (id TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID;
        CREATE TABLE IF NOT EXISTS messages (chat_id TEXT NOT NULL, id TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (chat_id, id)) WITHOUT ROWID;`);
      return db;
    } catch (e) {
      await db.closeAsync().catch(() => undefined);
      throw e;
    }
  };
  try {
    return await attempt();
  } catch (e) {
    if ((e as Error).message === 'NO_ENCRYPTION') throw e;
    // The file cannot be opened with our key (for example the key store was
    // reset): nobody can ever read it again, so start with an empty one.
    if (!/not a database|file is encrypted|malformed/i.test(String((e as Error).message))) throw e;
    await SQLite.deleteDatabaseAsync(NAME).catch(() => undefined);
    return attempt();
  }
}

let opened: Promise<Storage> | null = null;
export function openStorage(): Promise<Storage> {
  opened ??= make();
  opened.catch(() => (opened = null));
  return opened;
}

async function make(): Promise<Storage> {
  const sql = await openDb();
  // One transaction at a time: SQLite has one writer, and each write is all or nothing.
  let tail: Promise<unknown> = Promise.resolve();
  const tx = (run: () => Promise<void>): Promise<void> => {
    const next = tail.catch(() => undefined).then(() => sql.withTransactionAsync(run));
    tail = next;
    return next;
  };
  const kv: KeyValueStore = {
    get: async (id) => (await sql.getFirstAsync<{ v: string }>('SELECT v FROM kv WHERE id = ?', id))?.v ?? null,
    set: (entries) =>
      tx(async () => {
        for (const [id, v] of Object.entries(entries)) {
          if (v === null) await sql.runAsync('DELETE FROM kv WHERE id = ?', id);
          else await sql.runAsync('INSERT INTO kv (id, v) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET v = excluded.v', id, v);
        }
      }),
    keys: async (prefix) => (await sql.getAllAsync<{ id: string }>('SELECT id FROM kv WHERE substr(id, 1, ?) = ?', prefix.length, prefix)).map((r) => r.id),
    clear: () => tx(async () => void (await sql.runAsync('DELETE FROM kv'))),
  };
  const parse = <T,>(v: string): T | null => {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null; // one damaged record must not hide all others
    }
  };
  const db: ChatDb = {
    load: async () => ({
      chats: (await sql.getAllAsync<{ v: string }>('SELECT v FROM chats')).flatMap((r) => parse<Chat>(r.v) ?? []),
      messages: (await sql.getAllAsync<{ chat_id: string; v: string }>('SELECT chat_id, v FROM messages')).flatMap((r) => {
        const message = parse<Message>(r.v);
        return message ? { chatId: r.chat_id, message } : [];
      }),
    }),
    write: (ops: DbOp[]) =>
      tx(async () => {
        for (const o of ops) {
          if (o.op === 'chat') await sql.runAsync('INSERT INTO chats (id, v) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET v = excluded.v', o.chat.id, JSON.stringify(o.chat));
          else if (o.op === 'message') await sql.runAsync('INSERT INTO messages (chat_id, id, v) VALUES (?, ?, ?) ON CONFLICT (chat_id, id) DO UPDATE SET v = excluded.v', o.chatId, o.message.id, JSON.stringify(o.message));
          else if (o.op === 'dropMessage') await sql.runAsync('DELETE FROM messages WHERE chat_id = ? AND id = ?', o.chatId, o.id);
          else {
            await sql.runAsync('DELETE FROM messages WHERE chat_id = ?', o.chatId);
            await sql.runAsync('DELETE FROM chats WHERE id = ?', o.chatId);
          }
        }
      }),
    clear: () =>
      tx(async () => {
        await sql.runAsync('DELETE FROM messages');
        await sql.runAsync('DELETE FROM chats');
      }),
  };
  return {
    kv,
    db,
    reset: () =>
      tx(async () => {
        await sql.runAsync('DELETE FROM messages');
        await sql.runAsync('DELETE FROM chats');
        await sql.runAsync('DELETE FROM kv');
      }),
  };
}
