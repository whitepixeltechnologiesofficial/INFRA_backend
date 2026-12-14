// S4-B6 — The web app's ONLY door to message encryption.
//
// Screens and other lib files import from "./message-crypto" (this file),
// never from "@wpt/crypto" and never from x3dh / double-ratchet / sender-key.
// S4-B7 adds a lint rule that enforces this.
//
// Today the package returns the STUB (mode "stub": NOT real encryption).
// The real Signal engine is switched on inside packages/crypto after the
// mandatory security review; this file and every screen stay the same.
import { CryptoDecodeError, getMessageCrypto, type MessageCrypto } from
"@wpt/crypto/message-crypto";
export { CryptoDecodeError };
export type { MessageCrypto };
/** Encrypt one 1:1 text message. Returns hex ciphertext for POST /relay/send. */
export async function encryptText(recipientDeviceId: string, plaintext: string):
Promise<string> {
  return getMessageCrypto().encryptForDevice({ recipientDeviceId, plaintext });
}
/** Decrypt one 1:1 message. Throws CryptoDecodeError when it cannot be read. */
export async function decryptText(senderDeviceId: string, ciphertextHex: string):
Promise<string> {
  return getMessageCrypto().decryptFromDevice({ senderDeviceId, ciphertextHex });
}
/** "stub" until the security review switches on "signal". */
export function cryptoMode(): MessageCrypto["mode"] {
  return getMessageCrypto().mode;
}

/** Dev-only check that the crypto package loads and round-trips in this browser. */
export async function runCryptoSelfCheck(): Promise<boolean> {
  try {
    const crypto = getMessageCrypto();
    const sample = "வணக்கம் 👋 hello";
    const hex = await crypto.encryptForDevice({ recipientDeviceId: "self-check", plaintext: sample });
    const back = await crypto.decryptFromDevice({ senderDeviceId: "self-check", ciphertextHex: hex });
    const ok = back === sample;
    console.log(ok ? `[crypto] self-check OK (mode=${crypto.mode})` : "[crypto] self-check FAILED: text changed");
    return ok;
  } catch (err) {
    console.log("[crypto] self-check FAILED:", err instanceof Error ? err.message : String(err));
    return false;
  }
}