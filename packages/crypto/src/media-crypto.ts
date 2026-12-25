/**
 * Photos, videos, voice notes and files (TAD 11.1): the phone encrypts the
 * file with a random key, uploads only the encrypted bytes, and sends the key
 * inside the end-to-end encrypted message.
 *
 * ChaCha20-Poly1305 in 256 KB pieces, so a 50 MB video never blocks the
 * screen and shows real progress. Each piece is numbered and the last one is
 * marked (nonce = 7 random bytes + counter + last-flag), so pieces cannot be
 * reordered, dropped or cut off.
 *
 * File layout: [1 version][7 nonce prefix] then pieces of (up to 256 KB + 16).
 */
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { aeadDecrypt, aeadEncrypt } from "./primitives.js";

export const MEDIA_CHUNK = 256 * 1024;
const TAG = 16;
const HEAD = 8;

export type MediaProgress = (done: number, total: number) => void | Promise<void>;

function nonceFor(prefix: Uint8Array, index: number, last: boolean): Uint8Array {
  const n = new Uint8Array(12);
  n.set(prefix, 0);
  new DataView(n.buffer).setUint32(7, index, false);
  n[11] = last ? 1 : 0;
  return n;
}

/** Size of the encrypted file for a plain size. */
export function encryptedSize(plain: number): number {
  return HEAD + plain + Math.max(1, Math.ceil(plain / MEDIA_CHUNK)) * TAG;
}

export async function encryptMedia(
  plain: Uint8Array,
  progress?: MediaProgress,
): Promise<{ keyHex: string; data: Uint8Array }> {
  const key = randomBytes(32);
  const prefix = randomBytes(7);
  const pieces = Math.max(1, Math.ceil(plain.length / MEDIA_CHUNK));
  const out = new Uint8Array(encryptedSize(plain.length));
  out[0] = 1;
  out.set(prefix, 1);
  let o = HEAD;
  for (let i = 0; i < pieces; i++) {
    const part = plain.subarray(i * MEDIA_CHUNK, (i + 1) * MEDIA_CHUNK);
    const ct = aeadEncrypt(key, nonceFor(prefix, i, i === pieces - 1), part);
    out.set(ct, o);
    o += ct.length;
    await progress?.(i + 1, pieces);
  }
  return { keyHex: bytesToHex(key), data: out };
}

/** Throws when the file was changed, cut or the key is wrong. */
export async function decryptMedia(keyHex: string, data: Uint8Array, progress?: MediaProgress): Promise<Uint8Array> {
  if (data.length < HEAD + TAG || data[0] !== 1) throw new Error("Bad media file");
  const key = hexToBytes(keyHex);
  const prefix = data.slice(1, HEAD);
  const body = data.length - HEAD;
  const pieces = Math.ceil(body / (MEDIA_CHUNK + TAG));
  const out = new Uint8Array(body - pieces * TAG);
  let o = 0;
  for (let i = 0; i < pieces; i++) {
    const start = HEAD + i * (MEDIA_CHUNK + TAG);
    const part = data.subarray(start, start + MEDIA_CHUNK + TAG);
    const pt = aeadDecrypt(key, nonceFor(prefix, i, i === pieces - 1), part);
    out.set(pt, o);
    o += pt.length;
    await progress?.(i + 1, pieces);
  }
  return out;
}
