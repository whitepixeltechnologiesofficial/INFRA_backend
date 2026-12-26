// Photos, videos and documents before they are encrypted.
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { MEDIA_LIMITS, type MediaKind } from '@wpt/messaging';

export type Picked = { kind: MediaKind; uri: string; mime: string; size?: number; name?: string; width?: number; height?: number; duration?: number; thumb?: string };

async function tiny(uri: string, width: number, height: number): Promise<string | undefined> {
  try {
    const ctx = ImageManipulator.manipulate(uri).resize(width >= height ? { width: 32 } : { height: 32 });
    const r = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.5, base64: true });
    return r.base64 ? `data:image/jpeg;base64,${r.base64}` : undefined;
  } catch {
    return undefined;
  }
}
/** Made again as JPEG, 2048 pixels at most: smaller, and place and camera details (EXIF) are gone. */
export async function photo(uri: string, width: number, height: number): Promise<Picked> {
  const ctx = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > 2048) ctx.resize(width >= height ? { width: 2048 } : { height: 2048 });
  const r = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
  const thumb = await tiny(r.uri, r.width, r.height);
  return { kind: 'image', uri: r.uri, mime: 'image/jpeg', width: r.width, height: r.height, ...(thumb ? { thumb } : {}) };
}
async function asset(a: ImagePicker.ImagePickerAsset): Promise<Picked> {
  if (a.type !== 'video') return photo(a.uri, a.width, a.height);
  let thumb: string | undefined;
  if (Platform.OS !== 'web') {
    const { getThumbnailAsync } = await import('expo-video-thumbnails');
    const t = await getThumbnailAsync(a.uri, { time: 0 }).catch(() => null);
    if (t) thumb = await tiny(t.uri, t.width, t.height);
  }
  return {
    kind: 'video', uri: a.uri, mime: a.mimeType ?? 'video/mp4', width: a.width, height: a.height,
    ...(a.fileSize ? { size: a.fileSize } : {}), ...(a.duration ? { duration: a.duration / 1000 } : {}), ...(thumb ? { thumb } : {}),
  };
}
/** The phone's own photo picker: the app only sees what the person chose, so no permission is needed. */
export async function pickMedia(): Promise<Picked[]> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], allowsMultipleSelection: true, selectionLimit: 10, quality: 1, exif: false, videoMaxDuration: 600 });
  return r.canceled ? [] : Promise.all(r.assets.map(asset));
}
export async function takeMedia(): Promise<Picked[] | 'denied'> {
  if (!(await ImagePicker.requestCameraPermissionsAsync()).granted) return 'denied';
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1, exif: false });
  return r.canceled ? [] : Promise.all(r.assets.map(asset));
}
export async function pickFiles(): Promise<Picked[]> {
  const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return [];
  return r.assets.slice(0, 10).map((f) => ({ kind: 'file', uri: f.uri, mime: f.mimeType ?? 'application/octet-stream', name: f.name, ...(f.size !== undefined ? { size: f.size } : {}) }));
}
export const tooBig = (p: Picked): boolean => (p.size ?? 0) > MEDIA_LIMITS[p.kind];

/** A square picture for a profile or a group: as bytes, and as text small enough for the server. */
export async function squarePhoto(from: 'library' | 'camera'): Promise<{ dataUri: string; bytes: Uint8Array } | 'denied' | null> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1, exif: false };
  if (from === 'camera' && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return 'denied';
  const r = from === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  const a = r.canceled ? null : r.assets[0];
  if (!a) return null;
  // Not every phone offers cropping: cut the middle ourselves.
  const side = Math.min(a.width, a.height);
  const image = await ImageManipulator.manipulate(a.uri)
    .crop({ originX: Math.floor((a.width - side) / 2), originY: Math.floor((a.height - side) / 2), width: side, height: side })
    .resize({ width: 320 })
    .renderAsync();
  for (const compress of [0.85, 0.7, 0.5, 0.3]) {
    const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
    if (base64 && base64.length < 76_000) return { dataUri: `data:image/jpeg;base64,${base64}`, bytes: Uint8Array.from(atob(base64), (x) => x.charCodeAt(0)) };
  }
  return null;
}
