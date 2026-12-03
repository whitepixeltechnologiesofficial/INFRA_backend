/**
 * S4-C1 — The ONE door between the apps and message encryption.
 *
 * Mobile and Web never call x3dh / double-ratchet / sender-key directly.
 * They only call getMessageCrypto(), then encrypt/decrypt through it.
 *
 * Today getMessageCrypto() returns the STUB: it only wraps the text in a
 * marked envelope ("WPT0" + UTF-8 bytes) and hex-encodes it. That is NOT
 * encryption. It exists so the apps can be built and tested end to end now.
 * After handover, the real Signal engine is plugged in HERE (one switch),
 * after the mandatory extra security review. No app code changes then.
 *
 * Rules:
 *   - No imports from other files of this package (keeps the stub safe to
 *     load on React Native and the Web without the crypto libraries).
 *   - No TextEncoder/TextDecoder/Buffer — pure TypeScript, works everywhere.
 */

/** Which engine produced a ciphertext. */
export type MessageCryptoMode = "stub" | "signal";

export interface MessageCrypto {
  readonly mode: MessageCryptoMode;

  /** 1:1 — encrypt for ONE device of the other person. Returns hex for relay `recipients[].ciphertext`. */
  encryptForDevice(input: { recipientDeviceId: string; plaintext: string }): Promise<string>;

  /** 1:1 — decrypt a ciphertext (hex) that a device sent to us. */
  decryptFromDevice(input: { senderDeviceId: string; ciphertextHex: string }): Promise<string>;

  /** Group — encrypt once for the whole group. Returns hex for relay `ciphertext`. */
  encryptForGroup(input: { groupId: string; plaintext: string }): Promise<string>;

  /** Group — decrypt a group ciphertext (hex) from one member's device. */
  decryptFromGroup(input: { groupId: string; senderDeviceId: string; ciphertextHex: string }): Promise<string>;
}

/** Thrown when a ciphertext cannot be read (corrupt, or made by another engine). */
export class CryptoDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoDecodeError";
  }
}

// ── Stub envelope ────────────────────────────────────────────────────────
// Bytes: 0x57 0x50 0x54 0x30 ("WPT0") followed by the UTF-8 of the text.
const STUB_MAGIC = [0x57, 0x50, 0x54, 0x30] as const;

/** UTF-8 encode by hand (no TextEncoder on every RN runtime). */
export function utf8Encode(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    // Surrogate pair -> one code point
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const lo = text.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i++;
      }
    }
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd; // lone surrogate -> replacement char
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return out;
}

/** UTF-8 decode by hand. Throws CryptoDecodeError on invalid bytes. */
export function utf8Decode(bytes: number[]): string {
  let out = "";
  let i = 0;
  const cont = (k: number): number => {
    const b = bytes[k];
    if (b === undefined || (b & 0xc0) !== 0x80) throw new CryptoDecodeError("Invalid UTF-8");
    return b & 0x3f;
  };
  while (i < bytes.length) {
    const b0 = bytes[i]!;
    let cp: number;
    if (b0 < 0x80) {
      cp = b0;
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0) {
      cp = ((b0 & 0x1f) << 6) | cont(i + 1);
      if (cp < 0x80) throw new CryptoDecodeError("Invalid UTF-8");
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0) {
      cp = ((b0 & 0x0f) << 12) | (cont(i + 1) << 6) | cont(i + 2);
      if (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff)) throw new CryptoDecodeError("Invalid UTF-8");
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0) {
      cp = ((b0 & 0x07) << 18) | (cont(i + 1) << 12) | (cont(i + 2) << 6) | cont(i + 3);
      if (cp < 0x10000 || cp > 0x10ffff) throw new CryptoDecodeError("Invalid UTF-8");
      i += 4;
    } else {
      throw new CryptoDecodeError("Invalid UTF-8");
    }
    if (cp >= 0x10000) {
      const v = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff));
    } else {
      out += String.fromCharCode(cp);
    }
  }
  return out;
}

const HEX = "0123456789abcdef";

export function bytesToHex(bytes: number[]): string {
  let s = "";
  for (const b of bytes) s += HEX[b >> 4]! + HEX[b & 0x0f]!;
  return s;
}

export function hexToBytes(hex: string): number[] {
  if (hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new CryptoDecodeError("Ciphertext is not valid hex");
  }
  const out: number[] = [];
  for (let i = 0; i < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function stubWrap(plaintext: string): string {
  return bytesToHex([...STUB_MAGIC, ...utf8Encode(plaintext)]);
}

function stubUnwrap(ciphertextHex: string): string {
  const bytes = hexToBytes(ciphertextHex);
  for (let i = 0; i < STUB_MAGIC.length; i++) {
    if (bytes[i] !== STUB_MAGIC[i]) {
      throw new CryptoDecodeError("Not a stub envelope (made by another crypto engine?)");
    }
  }
  return utf8Decode(bytes.slice(STUB_MAGIC.length));
}

function requireText(plaintext: unknown): string {
  if (typeof plaintext !== "string") throw new TypeError("plaintext must be a string");
  return plaintext;
}

/** The stub engine. Same envelope for 1:1 and group. NOT ENCRYPTION. */
export function createStubMessageCrypto(): MessageCrypto {
  return {
    mode: "stub",
    async encryptForDevice({ plaintext }) {
      return stubWrap(requireText(plaintext));
    },
    async decryptFromDevice({ ciphertextHex }) {
      return stubUnwrap(ciphertextHex);
    },
    async encryptForGroup({ plaintext }) {
      return stubWrap(requireText(plaintext));
    },
    async decryptFromGroup({ ciphertextHex }) {
      return stubUnwrap(ciphertextHex);
    },
  };
}

let active: MessageCrypto | null = null;

/**
 * THE switch point. Every app calls this — nothing else.
 * After the security review, this returns the Signal engine instead.
 */
export function getMessageCrypto(): MessageCrypto {
  if (!active) active = createStubMessageCrypto();
  return active;
}
