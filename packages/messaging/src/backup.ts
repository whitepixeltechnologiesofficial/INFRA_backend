/**
 * Backup file, locked with the user's own password (PRD 5.14, 5.17). There is
 * no way in without the password, for us either.
 *
 * Contains chats and message texts. Not in it: encryption keys (a restored
 * phone makes new ones, TAD 8.9) and media files.
 */
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { openText, sealText } from "@wpt/crypto";
import type { ChatStore } from "./store.js";
import type { Chat, Message } from "./types.js";

const FORMAT = "wpt-chat-backup";
const N = 2 ** 15;
export const MIN_BACKUP_PASSWORD = 8;
type File = { format: string; v: 1; salt: string; n: number; data: string };

const keyFrom = async (password: string, salt: Uint8Array, n: number, progress?: (p: number) => void): Promise<string> =>
  bytesToHex(await scryptAsync(password.normalize("NFKC"), salt, { N: n, r: 8, p: 1, dkLen: 32, asyncTick: 20, ...(progress ? { onProgress: progress } : {}) }));

export async function exportBackup(store: ChatStore, password: string, progress?: (p: number) => void): Promise<string> {
  if (password.length < MIN_BACKUP_PASSWORD) throw new Error("PASSWORD_TOO_SHORT");
  const chats = Object.values(store.get().chats).map(({ group, photo: _p, ...c }) => ({
    ...c,
    unread: 0,
    // Group keys stay out: a restored phone gets the current one from the group.
    ...(group ? { group: { ...group, keys: {}, keyId: undefined, icon: undefined } } : {}),
    messages: c.messages
      .filter((m) => !m.waiting)
      .map((m) => ({ ...m, queued: false, ...(m.media ? { media: { ...m.media, id: undefined, key: undefined, uri: undefined, state: "gone" } } : {}) })),
  }));
  const salt = randomBytes(16);
  const key = await keyFrom(password, salt, N, progress);
  const file: File = { format: FORMAT, v: 1, salt: bytesToHex(salt), n: N, data: sealText(key, JSON.stringify({ chats }), FORMAT) };
  return JSON.stringify(file);
}

/** Adds what is missing; never overwrites or removes a message that is already here. Returns how many messages came back. */
export async function importBackup(store: ChatStore, text: string, password: string, progress?: (p: number) => void): Promise<number> {
  let file: File;
  try {
    file = JSON.parse(text) as File;
  } catch {
    throw new Error("NOT_A_BACKUP");
  }
  if (file?.format !== FORMAT || file.v !== 1 || !/^[0-9a-f]{32}$/.test(file.salt) || ![2 ** 15, 2 ** 16, 2 ** 17].includes(file.n)) throw new Error("NOT_A_BACKUP");
  let chats: (Chat & { messages: Message[] })[];
  try {
    const key = await keyFrom(password, hexToBytes(file.salt), file.n, progress);
    ({ chats } = JSON.parse(openText(key, file.data, FORMAT)) as { chats: (Chat & { messages: Message[] })[] });
  } catch {
    throw new Error("WRONG_PASSWORD");
  }
  let n = 0;
  for (const { messages, ...c } of chats) {
    const isNew = !store.chat(c.id);
    store.ensure(c.id, c.kind, c.name, c.updatedAt);
    if (isNew && c.group) store.patchChat(c.id, { group: { ...c.group, left: true } }); // until the server says I am still in it
    for (const m of messages) if (store.add(c.id, m, false)) n++;
  }
  await store.saved();
  return n;
}
