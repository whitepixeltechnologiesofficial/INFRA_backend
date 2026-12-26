/**
 * The real encryption engine (TAD section 8). Replaces the S4-C1 stub.
 *
 * What it does
 *   1:1     X3DH to start a session with ONE device, then the Double Ratchet
 *           for every message (forward secrecy + recovery after a key leak).
 *   Groups  Sender Keys: one ciphertext for the whole group. The key itself
 *           travels to each device inside the 1:1 sessions above.
 *
 * Rules
 *   - One identity per DEVICE, made here and never sent anywhere (TAD 8.2).
 *   - Private keys and ratchet state exist only in the CryptoStorage the app
 *     passes in (encrypted at rest by the app).
 *   - Every operation runs one at a time: a ratchet step is read-change-save,
 *     and two at once would reuse a message key.
 *   - decrypt() saves the message (the `persist` callback) BEFORE it saves the
 *     advanced ratchet. If the app is killed in between, the server sends the
 *     message again and nothing is lost.
 *   - The first identity key seen for a device is pinned. A different key for
 *     the same device id is refused.
 */

import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes, randomBytes } from "@noble/hashes/utils.js";
import {
  aeadDecrypt,
  aeadEncrypt,
  generateIdentityKeyPair,
  generateX25519KeyPair,
  sign,
  type KeyPair,
} from "./primitives.js";
import { initiateSession, respondToSession, type IdentityBundle } from "./x3dh.js";
import { initRatchet, ratchetDecrypt, ratchetEncrypt, type RatchetMessage, type RatchetState } from "./double-ratchet.js";
import {
  createSenderKey,
  receiveSenderKeyDistribution,
  senderKeyDecrypt,
  senderKeyEncrypt,
  type SenderKeyState,
} from "./sender-key.js";
import { utf8DecodeBytes } from "./utf8.js";

// ── What the app provides ────────────────────────────────────────────────

/** Small key-value store. `set` must write all entries or none; null deletes. */
export interface CryptoStorage {
  get(key: string): Promise<string | null>;
  set(entries: Record<string, string | null>): Promise<void>;
}

export type RemoteBundle = {
  identityKey: string;
  signingPublicKey: string;
  signedPreKey: { keyId: number; publicKey: string; signature: string };
  oneTimePreKey?: { keyId: number; publicKey: string } | null;
};

export type KeyUpload = {
  identityKey: string;
  signingPublicKey: string;
  signedPreKey?: { keyId: number; publicKey: string; signature: string };
  oneTimePreKeys?: { keyId: number; publicKey: string }[];
};

/** The prekey server (POST /prekeys/upload, GET /prekeys/count, GET /prekeys/bundle/:id). */
export interface KeyTransport {
  upload(keys: KeyUpload): Promise<void>;
  countOneTimePreKeys(): Promise<number>;
  fetchBundle(deviceId: string): Promise<RemoteBundle>;
}

/** Why a message could not be read. */
export type DecryptFailure = "no_session" | "bad_message" | "identity_changed" | "no_sender_key";
export class DecryptError extends Error {
  readonly reason: DecryptFailure;
  constructor(reason: DecryptFailure, message: string) {
    super(message);
    this.name = "DecryptError";
    this.reason = reason;
  }
}
export class IdentityChangedError extends Error {
  constructor(deviceId: string) {
    super(`Identity key changed for device ${deviceId}`);
    this.name = "IdentityChangedError";
  }
}

/** A sender key on its way to one other device (inside a 1:1 message). */
export type SenderKeyShare = {
  groupId: string;
  keyId: string;
  chainKey: string;
  signingKey: string;
  iteration: number;
};

// ── Constants (TAD 8.3) ──────────────────────────────────────────────────

export const ONE_TIME_PREKEY_BATCH = 100;
export const ONE_TIME_PREKEY_LOW = 20;
export const SIGNED_PREKEY_ROTATE_MS = 7 * 24 * 60 * 60 * 1000;
/** Messages may wait 30 days on the server, so an old signed prekey must outlive that. */
export const SIGNED_PREKEY_KEEP_MS = 38 * 24 * 60 * 60 * 1000;

const VERSION = 1;
const T_PREKEY = 1;
const T_MESSAGE = 2;
const T_SENDER_KEY = 3;
const PAD_BLOCK = 160;
const MAX_OLD_SESSIONS = 5;
const NONE = 0xffffffff;

// ── Stored shapes (JSON, bytes as hex) ───────────────────────────────────

type StoredKeyPair = { pub: string; priv: string };
type StoredIdentity = { dh: StoredKeyPair; sign: StoredKeyPair };
type StoredSpk = { id: number; kp: StoredKeyPair; at: number; uploaded: boolean };
type StoredRatchet = {
  rk: string;
  sck?: string;
  rck?: string;
  skp: StoredKeyPair;
  rrk?: string;
  sn: number;
  rn: number;
  pn: number;
  skipped: [string, string][];
};
type StoredSession = {
  r: StoredRatchet;
  ad: string;
  /** The initiator's ephemeral key: tells two sessions with one device apart. */
  base: string;
  /** Set until the other side answers: every message still carries the handshake. */
  hs?: { ek: string; spk: number; opk: number };
};
type SessionRecord = { cur: StoredSession | null; old: StoredSession[] };
type StoredSenderKey = { ck: string; pub: string; priv?: string; it: number; skipped: [string, string][] };
type OwnSenderKey = { keyId: string; key: StoredSenderKey; epoch: number; shared: string[] };

const packKp = (k: KeyPair): StoredKeyPair => ({ pub: bytesToHex(k.publicKey), priv: bytesToHex(k.privateKey) });
const unpackKp = (k: StoredKeyPair): KeyPair => ({ publicKey: hexToBytes(k.pub), privateKey: hexToBytes(k.priv) });

function packRatchet(s: RatchetState): StoredRatchet {
  return {
    rk: bytesToHex(s.rootKey),
    ...(s.sendingChainKey ? { sck: bytesToHex(s.sendingChainKey) } : {}),
    ...(s.receivingChainKey ? { rck: bytesToHex(s.receivingChainKey) } : {}),
    skp: packKp(s.sendingRatchetKeyPair),
    ...(s.receivingRatchetKey ? { rrk: bytesToHex(s.receivingRatchetKey) } : {}),
    sn: s.sendMessageNumber,
    rn: s.receiveMessageNumber,
    pn: s.previousChainLength,
    skipped: [...s.skippedMessageKeys].map(([k, v]) => [k, bytesToHex(v)]),
  };
}
function unpackRatchet(s: StoredRatchet): RatchetState {
  return {
    rootKey: hexToBytes(s.rk),
    ...(s.sck ? { sendingChainKey: hexToBytes(s.sck) } : {}),
    ...(s.rck ? { receivingChainKey: hexToBytes(s.rck) } : {}),
    sendingRatchetKeyPair: unpackKp(s.skp),
    ...(s.rrk ? { receivingRatchetKey: hexToBytes(s.rrk) } : {}),
    sendMessageNumber: s.sn,
    receiveMessageNumber: s.rn,
    previousChainLength: s.pn,
    skippedMessageKeys: new Map(s.skipped.map(([k, v]) => [k, hexToBytes(v)])),
  };
}
function packSk(s: SenderKeyState): StoredSenderKey {
  return {
    ck: bytesToHex(s.chainKey),
    pub: bytesToHex(s.signingKeyPair.publicKey),
    ...(s.signingKeyPair.privateKey ? { priv: bytesToHex(s.signingKeyPair.privateKey) } : {}),
    it: s.iteration,
    skipped: [...s.skippedMessageKeys].map(([k, v]) => [k, bytesToHex(v)]),
  };
}
function unpackSk(s: StoredSenderKey): SenderKeyState {
  return {
    chainKey: hexToBytes(s.ck),
    signingKeyPair: { publicKey: hexToBytes(s.pub), ...(s.priv ? { privateKey: hexToBytes(s.priv) } : {}) },
    iteration: s.it,
    skippedMessageKeys: new Map(s.skipped.map(([k, v]) => [k, hexToBytes(v)])),
  };
}

// ── base64 (standard, padded) without Buffer/btoa ────────────────────────

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2]! + B64[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    out += c === undefined ? "=" : B64[c & 63]!;
    if (out.length > 8192) {
      parts.push(out);
      out = "";
    }
  }
  parts.push(out);
  return parts.join("");
}
const B64_REV: Int16Array = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();
export function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    const v = code < 128 ? B64_REV[code]! : -1;
    if (v < 0) throw new Error("Invalid base64");
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}

// ── Wire format ──────────────────────────────────────────────────────────

function pad(plain: Uint8Array): Uint8Array {
  const total = Math.ceil((plain.length + 1) / PAD_BLOCK) * PAD_BLOCK;
  const out = new Uint8Array(total);
  out.set(plain, 0);
  out[plain.length] = 0x80;
  return out;
}
function unpad(padded: Uint8Array): Uint8Array {
  let i = padded.length - 1;
  while (i >= 0 && padded[i] === 0) i--;
  if (i < 0 || padded[i] !== 0x80) throw new DecryptError("bad_message", "Bad padding");
  return padded.subarray(0, i);
}

class Writer {
  private parts: Uint8Array[] = [];
  u8(n: number): this {
    this.parts.push(new Uint8Array([n]));
    return this;
  }
  u32(n: number): this {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n, false);
    this.parts.push(b);
    return this;
  }
  bytes(b: Uint8Array): this {
    this.parts.push(b);
    return this;
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }
}
class Reader {
  private o = 0;
  constructor(private readonly b: Uint8Array) {}
  take(n: number): Uint8Array {
    if (this.o + n > this.b.length) throw new DecryptError("bad_message", "Truncated message");
    const out = this.b.slice(this.o, this.o + n);
    this.o += n;
    return out;
  }
  u8(): number {
    return this.take(1)[0]!;
  }
  u32(): number {
    const b = this.take(4);
    return new DataView(b.buffer).getUint32(0, false);
  }
  rest(): Uint8Array {
    return this.take(this.b.length - this.o);
  }
}

function writeRatchet(w: Writer, m: RatchetMessage): Writer {
  return w
    .bytes(m.header.ratchetKey)
    .u32(m.header.messageNumber)
    .u32(m.header.previousChainLength)
    .bytes(m.nonce)
    .bytes(m.ciphertext);
}
function readRatchet(r: Reader): RatchetMessage {
  const ratchetKey = r.take(32);
  const messageNumber = r.u32();
  const previousChainLength = r.u32();
  const nonce = r.take(12);
  return { header: { ratchetKey, messageNumber, previousChainLength }, nonce, ciphertext: r.rest() };
}

const senderContext = (groupId: string, senderDeviceId: string, keyId: string): Uint8Array =>
  utf8ToBytes(`${groupId}|${senderDeviceId}|${keyId}`);

const CODE_ROUNDS = 1024;

// ── The engine ───────────────────────────────────────────────────────────

export type SignalEngineOptions = {
  storage: CryptoStorage;
  transport: KeyTransport;
  now?: () => number;
  /** Lets the screen draw between slow steps on old phones. */
  yieldToUi?: () => Promise<void>;
};

export class SignalEngine {
  private readonly storage: CryptoStorage;
  private readonly transport: KeyTransport;
  private readonly now: () => number;
  private readonly yieldToUi: () => Promise<void>;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(o: SignalEngineOptions) {
    this.storage = o.storage;
    this.transport = o.transport;
    this.now = o.now ?? (() => Date.now());
    this.yieldToUi = o.yieldToUi ?? (() => Promise.resolve());
  }

  /** Run one operation at a time, in order. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private async read<T>(key: string): Promise<T | null> {
    const raw = await this.storage.get(key);
    return raw === null ? null : (JSON.parse(raw) as T);
  }

  // ── Own keys ──

  private async identity(): Promise<StoredIdentity> {
    const have = await this.read<StoredIdentity>("identity");
    if (have) return have;
    const made: StoredIdentity = { dh: packKp(generateX25519KeyPair()), sign: packKp(generateIdentityKeyPair()) };
    await this.storage.set({ identity: JSON.stringify(made) });
    return made;
  }

  /** This device's PUBLIC keys, base64. Made on first use. */
  publicIdentity(): Promise<{ identityKey: string; signingPublicKey: string }> {
    return this.run(async () => {
      const id = await this.identity();
      return {
        identityKey: toBase64(hexToBytes(id.dh.pub)),
        signingPublicKey: toBase64(hexToBytes(id.sign.pub)),
      };
    });
  }

  /**
   * Make sure the server has everything others need to write to this device:
   * identity, a signed prekey younger than a week, and enough one-time keys.
   * Call after login and on every connect. Safe to repeat.
   */
  ensureKeys(): Promise<void> {
    return this.run(async () => {
      const id = await this.identity();
      const upload: KeyUpload = {
        identityKey: toBase64(hexToBytes(id.dh.pub)),
        signingPublicKey: toBase64(hexToBytes(id.sign.pub)),
      };
      const save: Record<string, string | null> = {};

      // Signed prekey: rotate weekly, keep old private halves while messages may still use them.
      const now = this.now();
      const spks = ((await this.read<StoredSpk[]>("spks")) ?? []).filter((s) => now - s.at < SIGNED_PREKEY_KEEP_MS);
      let newest = spks[spks.length - 1];
      if (!newest || now - newest.at >= SIGNED_PREKEY_ROTATE_MS) {
        // Time based, so ids keep growing even if local data was lost.
        const nextId = Math.max(Math.floor(now / 1000), (newest?.id ?? 0) + 1);
        newest = { id: nextId, kp: packKp(generateX25519KeyPair()), at: now, uploaded: false };
        spks.push(newest);
        save.spks = JSON.stringify(spks);
      }
      if (!newest.uploaded) {
        const pub = hexToBytes(newest.kp.pub);
        upload.signedPreKey = {
          keyId: newest.id,
          publicKey: toBase64(pub),
          signature: toBase64(sign(hexToBytes(id.sign.priv), pub)),
        };
      }

      // One-time prekeys. The private half is saved before the public half is sent.
      const registered = (await this.storage.get("registered")) !== null;
      const left = registered ? await this.transport.countOneTimePreKeys() : 0;
      if (left < ONE_TIME_PREKEY_LOW) {
        let nextOpk = Number((await this.storage.get("opk-next")) ?? "1");
        upload.oneTimePreKeys = [];
        for (let i = 0; i < ONE_TIME_PREKEY_BATCH; i++) {
          const kp = generateX25519KeyPair();
          save[`opk:${nextOpk}`] = bytesToHex(kp.privateKey) + bytesToHex(kp.publicKey);
          upload.oneTimePreKeys.push({ keyId: nextOpk, publicKey: toBase64(kp.publicKey) });
          nextOpk++;
          if (i % 5 === 4) await this.yieldToUi();
        }
        save["opk-next"] = String(nextOpk);
      }

      if (Object.keys(save).length > 0) await this.storage.set(save);
      if (registered && !upload.signedPreKey && !upload.oneTimePreKeys) return;
      await this.transport.upload(upload);
      await this.storage.set({
        registered: "1",
        spks: JSON.stringify(spks.map((s) => ({ ...s, uploaded: true }))),
      });
    });
  }

  // ── Sessions ──

  private async pin(deviceId: string, identityHex: string): Promise<Record<string, string>> {
    const known = await this.storage.get(`peer:${deviceId}`);
    if (known === null) return { [`peer:${deviceId}`]: identityHex };
    if (known !== identityHex) throw new IdentityChangedError(deviceId);
    return {};
  }

  private async startSession(deviceId: string): Promise<{ session: StoredSession; pin: Record<string, string> }> {
    const id = await this.identity();
    const b = await this.transport.fetchBundle(deviceId);
    const bundle: IdentityBundle = {
      identityKey: fromBase64(b.identityKey),
      signingKey: fromBase64(b.signingPublicKey),
      signedPreKey: fromBase64(b.signedPreKey.publicKey),
      signedPreKeySignature: fromBase64(b.signedPreKey.signature),
      ...(b.oneTimePreKey ? { oneTimePreKey: fromBase64(b.oneTimePreKey.publicKey) } : {}),
    };
    const pin = await this.pin(deviceId, bytesToHex(bundle.identityKey) + bytesToHex(bundle.signingKey));
    const { sessionKeys, ephemeralKeyPair } = initiateSession(unpackKp(id.dh), bundle);
    const ratchet = initRatchet(sessionKeys.rootKey, true, { theirRatchetKey: bundle.signedPreKey });
    const ek = bytesToHex(ephemeralKeyPair.publicKey);
    return {
      pin,
      session: {
        r: packRatchet(ratchet),
        ad: bytesToHex(sessionKeys.associatedData),
        base: ek,
        hs: { ek, spk: b.signedPreKey.keyId, opk: b.oneTimePreKey ? b.oneTimePreKey.keyId : NONE },
      },
    };
  }

  /** Encrypt text for ONE device. Returns hex for the relay. */
  encrypt(deviceId: string, plaintext: string): Promise<string> {
    return this.run(() => this.encryptInner(deviceId, plaintext));
  }

  private async encryptInner(deviceId: string, plaintext: string): Promise<string> {
    const key = `session:${deviceId}`;
    const rec = (await this.read<SessionRecord>(key)) ?? { cur: null, old: [] };
    let pin: Record<string, string> = {};
    let session = rec.cur;
    if (!session) ({ session, pin } = await this.startSession(deviceId));

    const out = ratchetEncrypt(unpackRatchet(session.r), pad(utf8ToBytes(plaintext)), hexToBytes(session.ad));
    const w = new Writer().u8(VERSION);
    if (session.hs) {
      const id = await this.identity();
      w.u8(T_PREKEY)
        .bytes(hexToBytes(id.dh.pub))
        .bytes(hexToBytes(id.sign.pub))
        .bytes(hexToBytes(session.hs.ek))
        .u32(session.hs.spk)
        .u32(session.hs.opk);
    } else {
      w.u8(T_MESSAGE);
    }
    const cur: StoredSession = { ...session, r: packRatchet(out.state) };
    await this.storage.set({ ...pin, [key]: JSON.stringify({ cur, old: rec.old } satisfies SessionRecord) });
    return bytesToHex(writeRatchet(w, out.message).done());
  }

  /**
   * Decrypt one message from a device. `persist` gets the text and must save
   * it; only then is the used key thrown away. Throws DecryptError.
   */
  decrypt(deviceId: string, ciphertextHex: string, persist: (plaintext: string) => Promise<void> | void): Promise<void> {
    return this.run(async () => {
      const r = this.open(ciphertextHex);
      const type = r.u8();
      const key = `session:${deviceId}`;
      const rec = (await this.read<SessionRecord>(key)) ?? { cur: null, old: [] };
      const save: Record<string, string | null> = {};

      if (type === T_PREKEY) {
        const theirId = r.take(32);
        const theirSign = r.take(32);
        const ek = r.take(32);
        const spkId = r.u32();
        const opkId = r.u32();
        const msg = readRatchet(r);
        try {
          Object.assign(save, await this.pin(deviceId, bytesToHex(theirId) + bytesToHex(theirSign)));
        } catch {
          throw new DecryptError("identity_changed", "The sender's identity key does not match");
        }
        const base = bytesToHex(ek);
        const all = [...(rec.cur ? [rec.cur] : []), ...rec.old];
        const existing = all.find((s) => s.base === base && !s.hs);
        if (existing) return this.finish(key, rec, existing, msg, save, persist);

        const spk = ((await this.read<StoredSpk[]>("spks")) ?? []).find((s) => s.id === spkId);
        if (!spk) throw new DecryptError("no_session", "Unknown signed prekey");
        let opk: KeyPair | undefined;
        if (opkId !== NONE) {
          const raw = await this.storage.get(`opk:${opkId}`);
          if (!raw) throw new DecryptError("no_session", "One-time prekey already used");
          opk = { privateKey: hexToBytes(raw.slice(0, 64)), publicKey: hexToBytes(raw.slice(64)) };
          save[`opk:${opkId}`] = null;
        }
        const id = await this.identity();
        const keys = respondToSession(unpackKp(id.dh), unpackKp(spk.kp), theirId, ek, opk);
        const ratchet = initRatchet(keys.rootKey, false, { ourSignedPreKeyPair: unpackKp(spk.kp) });
        const fresh: StoredSession = { r: packRatchet(ratchet), ad: bytesToHex(keys.associatedData), base };
        return this.finish(key, rec, fresh, msg, save, persist);
      }

      if (type !== T_MESSAGE) throw new DecryptError("bad_message", "Unknown message type");
      const msg = readRatchet(r);
      const all = [...(rec.cur ? [rec.cur] : []), ...rec.old];
      if (all.length === 0) throw new DecryptError("no_session", "No session with this device");
      for (const s of all) {
        try {
          return await this.finish(key, rec, s, msg, save, persist);
        } catch (err) {
          if (!(err instanceof DecryptError) || err.reason !== "bad_message") throw err;
        }
      }
      throw new DecryptError("bad_message", "Could not decrypt");
    });
  }

  private open(hex: string): Reader {
    let bytes: Uint8Array;
    try {
      bytes = hexToBytes(hex);
    } catch {
      throw new DecryptError("bad_message", "Not hex");
    }
    const r = new Reader(bytes);
    if (r.u8() !== VERSION) throw new DecryptError("bad_message", "Unknown version");
    return r;
  }

  private async finish(
    key: string,
    rec: SessionRecord,
    session: StoredSession,
    msg: RatchetMessage,
    save: Record<string, string | null>,
    persist: (plaintext: string) => Promise<void> | void,
  ): Promise<void> {
    let text: string;
    let state: RatchetState;
    try {
      const out = ratchetDecrypt(unpackRatchet(session.r), msg, hexToBytes(session.ad));
      text = utf8DecodeBytes(unpad(out.plaintext));
      state = out.state;
    } catch {
      throw new DecryptError("bad_message", "Could not decrypt");
    }
    await persist(text);
    // They answered on this session: stop sending the handshake, and use it from now on.
    const cur: StoredSession = { r: packRatchet(state), ad: session.ad, base: session.base };
    const others = [...(rec.cur ? [rec.cur] : []), ...rec.old].filter((s) => s.base !== session.base);
    await this.storage.set({
      ...save,
      [key]: JSON.stringify({ cur, old: others.slice(0, MAX_OLD_SESSIONS) } satisfies SessionRecord),
    });
  }

  /**
   * The security code of a chat: 60 digits made from the identity keys of ALL
   * devices on both sides. Both people see the same digits only if the server
   * gave each of them the other's real keys, and no hidden device was added.
   * Like Signal's safety number: repeated hashing makes a look-alike expensive.
   */
  securityCode(myOtherDevices: string[], theirDevices: string[]): Promise<string> {
    return this.run(async () => {
      const me = await this.identity();
      const keyOf = async (deviceId: string): Promise<string> => {
        const known = await this.storage.get(`peer:${deviceId}`);
        if (known !== null) return known;
        // Not written to yet: take the keys now, and keep to them from here on.
        const { session, pin } = await this.startSession(deviceId);
        const rec = (await this.read<SessionRecord>(`session:${deviceId}`)) ?? { cur: null, old: [] };
        await this.storage.set({ ...pin, [`session:${deviceId}`]: JSON.stringify({ cur: rec.cur ?? session, old: rec.old } satisfies SessionRecord) });
        return pin[`peer:${deviceId}`] ?? (await this.storage.get(`peer:${deviceId}`))!;
      };
      const side = async (ids: string[], own: string[]): Promise<string> => {
        const keys = [...own];
        for (const id of ids) keys.push(await keyOf(id));
        const all = utf8ToBytes(`security-code-v1|${keys.sort().join("|")}`);
        let h = sha512(all);
        for (let i = 0; i < CODE_ROUNDS; i++) h = sha512(new Uint8Array([...h, ...h.subarray(0, 32)]));
        let digits = "";
        for (let i = 0; i < 6; i++) {
          let n = 0;
          for (let j = 0; j < 5; j++) n = n * 256 + h[i * 5 + j]!;
          digits += String(n % 100000).padStart(5, "0");
        }
        return digits;
      };
      const mine = await side(myOtherDevices, [me.dh.pub + me.sign.pub]);
      const theirs = await side(theirDevices, []);
      return [mine, theirs].sort().join("");
    });
  }

  /** Start over with a device on the next send (after messages could not be read). Old keys are kept for late messages. */
  resetSession(deviceId: string): Promise<void> {
    return this.run(async () => {
      const key = `session:${deviceId}`;
      const rec = await this.read<SessionRecord>(key);
      if (!rec?.cur) return;
      const old = [rec.cur, ...rec.old].slice(0, MAX_OLD_SESSIONS);
      await this.storage.set({ [key]: JSON.stringify({ cur: null, old } satisfies SessionRecord) });
    });
  }

  // ── Groups (Sender Keys, TAD 8.5) ──

  /**
   * Encrypt once for a group. `deviceIds` is every device that must be able to
   * read it. A new key is made when the membership epoch moved or a device that
   * had the old key is no longer in the list, so people who left cannot read on.
   * Returns the ciphertext and who still needs the key; call `shared()` after
   * the server accepted the message.
   */
  encryptGroup(input: {
    groupId: string;
    selfDeviceId: string;
    epoch: number;
    deviceIds: string[];
    plaintext: string;
  }): Promise<{ ciphertext: string; keyId: string; share: SenderKeyShare; needKey: string[] }> {
    return this.run(async () => {
      const key = `gsend:${input.groupId}`;
      let own = await this.read<OwnSenderKey>(key);
      const allowed = new Set(input.deviceIds);
      if (!own || own.epoch !== input.epoch || own.shared.some((d) => !allowed.has(d))) {
        own = { keyId: bytesToHex(randomBytes(8)), key: packSk(createSenderKey()), epoch: input.epoch, shared: [] };
      }
      const before = own.key;
      const { state, message } = senderKeyEncrypt(
        unpackSk(own.key),
        pad(utf8ToBytes(input.plaintext)),
        senderContext(input.groupId, input.selfDeviceId, own.keyId),
      );
      await this.storage.set({ [key]: JSON.stringify({ ...own, key: packSk(state) } satisfies OwnSenderKey) });
      const shared = new Set(own.shared);
      return {
        ciphertext: bytesToHex(
          new Writer()
            .u8(VERSION)
            .u8(T_SENDER_KEY)
            .bytes(hexToBytes(own.keyId))
            .u32(message.iteration)
            .bytes(message.nonce)
            .bytes(message.signature)
            .bytes(message.ciphertext)
            .done(),
        ),
        keyId: own.keyId,
        // The chain BEFORE this message: a device that gets it now can read this message, not older ones.
        share: { groupId: input.groupId, keyId: own.keyId, chainKey: before.ck, signingKey: before.pub, iteration: before.it },
        needKey: input.deviceIds.filter((d) => !shared.has(d)),
      };
    });
  }

  /** These devices now have our key for the group. */
  markShared(groupId: string, keyId: string, deviceIds: string[]): Promise<void> {
    return this.run(async () => {
      const key = `gsend:${groupId}`;
      const own = await this.read<OwnSenderKey>(key);
      if (!own || own.keyId !== keyId) return;
      own.shared = [...new Set([...own.shared, ...deviceIds])];
      await this.storage.set({ [key]: JSON.stringify(own) });
    });
  }

  /** Someone lost our key (new install, new browser): send it again with the next message. */
  forgetShared(groupId: string, deviceId: string): Promise<void> {
    return this.run(async () => {
      const key = `gsend:${groupId}`;
      const own = await this.read<OwnSenderKey>(key);
      if (!own) return;
      own.shared = own.shared.filter((d) => d !== deviceId);
      await this.storage.set({ [key]: JSON.stringify(own) });
    });
  }

  /** Save a sender key received over a 1:1 session from `senderDeviceId`. */
  receiveShare(senderDeviceId: string, s: SenderKeyShare): Promise<void> {
    return this.run(async () => {
      if (!/^[0-9a-f]{16}$/.test(s.keyId) || !/^[0-9a-f]{64}$/.test(s.chainKey) || !/^[0-9a-f]{64}$/.test(s.signingKey)) {
        throw new DecryptError("bad_message", "Bad sender key");
      }
      const key = `grecv:${s.groupId}:${senderDeviceId}:${s.keyId}`;
      if ((await this.storage.get(key)) !== null) return; // never rewind a chain we already use
      const state = receiveSenderKeyDistribution({
        chainKey: hexToBytes(s.chainKey),
        signingPublicKey: hexToBytes(s.signingKey),
        iteration: s.iteration,
      });
      await this.storage.set({ [key]: JSON.stringify(packSk(state)) });
    });
  }

  /** Decrypt a group message. Same persist rule as decrypt(). */
  decryptGroup(
    groupId: string,
    senderDeviceId: string,
    ciphertextHex: string,
    persist: (plaintext: string) => Promise<void> | void,
  ): Promise<void> {
    return this.run(async () => {
      const r = this.open(ciphertextHex);
      if (r.u8() !== T_SENDER_KEY) throw new DecryptError("bad_message", "Not a group message");
      const keyId = bytesToHex(r.take(8));
      const iteration = r.u32();
      const nonce = r.take(12);
      const signature = r.take(64);
      const ciphertext = r.rest();
      const key = `grecv:${groupId}:${senderDeviceId}:${keyId}`;
      const stored = await this.read<StoredSenderKey>(key);
      if (!stored) throw new DecryptError("no_sender_key", "No sender key for this message");
      let text: string;
      let state: SenderKeyState;
      try {
        const out = senderKeyDecrypt(
          unpackSk(stored),
          { iteration, nonce, signature, ciphertext },
          senderContext(groupId, senderDeviceId, keyId),
        );
        text = utf8DecodeBytes(unpad(out.plaintext));
        state = out.state;
      } catch {
        throw new DecryptError("bad_message", "Could not decrypt");
      }
      await persist(text);
      await this.storage.set({ [key]: JSON.stringify(packSk(state)) });
    });
  }
}

// ── Group Key: name, icon and description (TAD 8.11) ─────────────────────

export function newSecretKey(): string {
  return bytesToHex(randomBytes(32));
}
/** Encrypt a short text under a 32-byte key. Returns hex. `context` must be the same when opening. */
export function sealText(keyHex: string, plaintext: string, context: string): string {
  const nonce = randomBytes(12);
  const ct = aeadEncrypt(hexToBytes(keyHex), nonce, pad(utf8ToBytes(plaintext)), utf8ToBytes(context));
  return bytesToHex(new Writer().u8(VERSION).bytes(nonce).bytes(ct).done());
}
export function openText(keyHex: string, sealedHex: string, context: string): string {
  const r = new Reader(hexToBytes(sealedHex));
  if (r.u8() !== VERSION) throw new DecryptError("bad_message", "Unknown version");
  const nonce = r.take(12);
  return utf8DecodeBytes(unpad(aeadDecrypt(hexToBytes(keyHex), nonce, r.rest(), utf8ToBytes(context))));
}
