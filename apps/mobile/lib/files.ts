// Files of the chats on this phone. They are in the app's private folder,
// which other apps cannot read. Up and down loads happen in the native
// layer, so a 50 MB video does not go through JavaScript as text.
import { Directory, File, Paths } from 'expo-file-system';
import { FileSystemUploadType, createDownloadResumable, createUploadTask } from 'expo-file-system/legacy';
import type { FileStore } from '@wpt/messaging';
import { newId } from './polyfills';

/** "media:<name>": iPhones move the app's folder with every update, so full paths must not be saved. */
const PREFIX = 'media:';
const folder = (): Directory => {
  const d = new Directory(Paths.document, 'media');
  if (!d.exists) d.create({ intermediates: true });
  return d;
};
export const fileUrl = (uri: string): string => (uri.startsWith(PREFIX) ? new File(folder(), uri.slice(PREFIX.length)).uri : uri);

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
  'audio/mp4': 'm4a', 'audio/m4a': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'application/pdf': 'pdf',
};
const extOf = (mime: string, name?: string): string => EXT[mime] ?? (/\.([A-Za-z0-9]{1,8})$/.exec(name ?? '')?.[1]?.toLowerCase() || 'bin');

export type AppFiles = FileStore & {
  /** Keeps our own copy of something picked or recorded. */
  keep(uri: string, mime: string, name?: string): Promise<string>;
  /** An address the screens can show. */
  urlFor(uri: string, mime: string): Promise<string>;
  /** Everything of this account. */
  wipe(): Promise<void>;
  used(): Promise<number>;
};

export function createFiles(): AppFiles {
  const temp = (): File => new File(Paths.cache, `x-${newId()}`);
  const drop = (f: File) => {
    try {
      if (f.exists) f.delete();
    } catch {
      /* the system clears the cache folder itself */
    }
  };
  return {
    read: async (uri) => new File(fileUrl(uri)).bytes(),
    save: async (id, bytes, info) => {
      const name = `${id.replace(/[^\w-]/g, '')}.${extOf(info.mime, info.name)}`;
      const f = new File(folder(), name);
      if (f.exists) f.delete();
      f.create();
      f.write(bytes);
      return PREFIX + name;
    },
    remove: async (uri) => {
      if (uri.startsWith(PREFIX)) drop(new File(fileUrl(uri)));
    },
    put: async (link, data, progress) => {
      const t = temp();
      try {
        t.create();
        t.write(data);
        const task = createUploadTask(link.url, t.uri, { httpMethod: 'PUT', uploadType: FileSystemUploadType.BINARY_CONTENT, headers: link.headers }, (p) => progress(p.totalBytesSent));
        const r = await task.uploadAsync();
        if (!r || r.status < 200 || r.status > 299) throw Object.assign(new Error(`HTTP ${r?.status}`), { status: r?.status, code: 'TRANSFER' });
      } finally {
        drop(t);
      }
    },
    get: async (link, progress) => {
      const t = temp();
      try {
        const r = await createDownloadResumable(link.url, t.uri, { headers: link.headers }, (p) => progress(p.totalBytesWritten)).downloadAsync();
        if (!r || r.status < 200 || r.status > 299) throw Object.assign(new Error(`HTTP ${r?.status}`), { status: r?.status, code: 'TRANSFER' });
        return await t.bytes();
      } finally {
        drop(t);
      }
    },
    keep: async (uri, mime, name) => {
      const own = `${newId()}.${extOf(mime, name)}`;
      new File(uri).copy(new File(folder(), own));
      return PREFIX + own;
    },
    urlFor: async (uri) => fileUrl(uri),
    wipe: async () => {
      const d = new Directory(Paths.document, 'media');
      if (d.exists) d.delete();
    },
    used: async () => folder().list().reduce((n, f) => n + (f instanceof File ? f.size ?? 0 : 0), 0),
  };
}
/** Opens the phone's share sheet (save, open with, send on). */
export async function shareFile(uri: string, mime: string, name?: string): Promise<void> {
  const Sharing = await import('expo-sharing');
  let url = fileUrl(uri);
  if (name) {
    // Under its real name, not our internal one.
    const copy = new File(Paths.cache, name.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_').slice(-120));
    if (copy.exists) copy.delete();
    new File(url).copy(copy);
    url = copy.uri;
  }
  await Sharing.shareAsync(url, { mimeType: mime });
}
export async function writeShared(name: string, text: string): Promise<void> {
  const f = new File(Paths.cache, name);
  if (f.exists) f.delete();
  f.create();
  f.write(text);
  const Sharing = await import('expo-sharing');
  await Sharing.shareAsync(f.uri, { mimeType: 'application/octet-stream' });
}
export const readText = async (uri: string): Promise<string> => new File(uri).text();
