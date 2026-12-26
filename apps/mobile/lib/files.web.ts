// Only for running the phone app in a browser during tests: files in memory.
import type { FileLink, FileStore } from '@wpt/messaging';
import { newId } from './polyfills';

export type AppFiles = FileStore & {
  keep(uri: string, mime: string, name?: string): Promise<string>;
  urlFor(uri: string, mime: string): Promise<string>;
  wipe(): Promise<void>;
  used(): Promise<number>;
};
const mem = new Map<string, Uint8Array>();
const send = async (l: FileLink, body?: Uint8Array): Promise<Response> => {
  const r = await fetch(l.url, { method: l.method, headers: l.headers, ...(body ? { body: body as Uint8Array<ArrayBuffer> } : {}) });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status, code: 'TRANSFER' });
  return r;
};
export const fileUrl = (uri: string): string => uri;
export function createFiles(): AppFiles {
  return {
    read: async (uri) => mem.get(uri)!,
    save: async (id, bytes) => (mem.set(`media:${id}`, bytes), `media:${id}`),
    remove: async (uri) => void mem.delete(uri),
    put: async (l, data) => void (await send(l, data)),
    get: async (l) => new Uint8Array(await (await send(l)).arrayBuffer()),
    keep: async (uri) => {
      const id = `media:${newId()}`;
      mem.set(id, new Uint8Array(await (await fetch(uri)).arrayBuffer()));
      return id;
    },
    urlFor: async (uri, mime) => URL.createObjectURL(new Blob([mem.get(uri) as Uint8Array<ArrayBuffer>], { type: mime })),
    wipe: async () => mem.clear(),
    used: async () => [...mem.values()].reduce((n, b) => n + b.length, 0),
  };
}
export async function shareFile(): Promise<void> {}
export async function writeShared(): Promise<void> {}
export const readText = async (uri: string): Promise<string> => (await fetch(uri)).text();
