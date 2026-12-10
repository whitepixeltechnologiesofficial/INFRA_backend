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