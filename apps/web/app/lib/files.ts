/** Files in the browser. Readable files stay in the encrypted database of this account (packages/messaging idb.ts) and are wiped on log out. */
import type { FileLink, FileStore, KeyValueStore } from "@wpt/messaging";
import { toBase64, fromBase64 } from "@wpt/crypto";

function xhr(link: FileLink, body: Uint8Array | null, progress: (done: number) => void): Promise<XMLHttpRequest> {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open(link.method, link.url);
    x.responseType = "arraybuffer";
    for (const [k, v] of Object.entries(link.headers)) x.setRequestHeader(k, v);
    (body ? x.upload : x).onprogress = (e) => progress(e.loaded);
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok(x) : no(Object.assign(new Error(`HTTP ${x.status}`), { status: x.status, code: "TRANSFER" })));
    x.onerror = () => no(new Error("network"));
    x.send(body as XMLHttpRequestBodyInit | null);
  });
}

/**
 * `uri` = "db:<id>" for a saved file. Object URLs only live as long as the
 * page, so the screens ask `urlFor` when they draw.
 */
export type WebFiles = FileStore & { urlFor(uri: string, mime: string): Promise<string>; hold(id: string, blob: Blob): string; dispose(): void };

/** Only types that cannot run script when opened. Everything else downloads as plain bytes. */
const SAFE = /^(image\/(jpeg|png|gif|webp|avif)|video\/(mp4|webm|quicktime|ogg)|audio\/[\w.+-]+|application\/pdf)$/;

export function createWebFiles(kv: KeyValueStore): WebFiles {
  const urls = new Map<string, string>();
  /** Picked just now and not uploaded yet. Saved too, so an unsent photo survives a reload. */
  const pending = new Map<string, Blob>();
  const read = async (uri: string): Promise<Uint8Array> => {
    const id = uri.slice(3);
    const p = pending.get(id);
    if (p) return new Uint8Array(await p.arrayBuffer());
    const raw = await kv.get(`file:${id}`);
    if (raw === null) throw new Error("file missing");
    return fromBase64(raw);
  };
  return {
    read,
    save: async (id, bytes) => {
      await kv.set({ [`file:${id}`]: toBase64(bytes) });
      return `db:${id}`;
    },
    remove: async (uri) => {
      const url = urls.get(uri);
      if (url) URL.revokeObjectURL(url);
      urls.delete(uri);
      pending.delete(uri.slice(3));
      await kv.set({ [`file:${uri.slice(3)}`]: null });
    },
    put: async (link, data, progress) => void (await xhr(link, data, progress)),
    get: async (link, progress) => new Uint8Array((await xhr(link, null, progress)).response as ArrayBuffer),
    urlFor: async (uri, mime) => {
      const have = urls.get(uri);
      if (have) return have;
      const bytes = await read(uri);
      const again = urls.get(uri);
      if (again) return again;
      const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: SAFE.test(mime) ? mime : "application/octet-stream" }));
      urls.set(uri, url);
      return url;
    },
    hold: (id, blob) => {
      pending.set(id, blob);
      void blob.arrayBuffer().then((b) => kv.set({ [`file:${id}`]: toBase64(new Uint8Array(b)) })).catch(() => undefined);
      return `db:${id}`;
    },
    dispose: () => {
      for (const u of urls.values()) URL.revokeObjectURL(u);
      urls.clear();
      pending.clear();
    },
  };
}
