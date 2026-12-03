/**
 * S4-C1 — the mobile app's ONLY entry to message encryption.
 *
 * Screens and API files import from '@/lib/message-crypto', never from
 * '@wpt/crypto' directly and never from x3dh / double-ratchet / sender-key.
 *
 * Today this is the STUB (no real encryption). The real Signal engine is
 * switched on inside packages/crypto after the security review — this file
 * and every screen stay the same.
 */

import { getMessageCrypto, CryptoDecodeError } from '@wpt/crypto/message-crypto';

export { getMessageCrypto, CryptoDecodeError };
export type { MessageCrypto, MessageCryptoMode } from '@wpt/crypto/message-crypto';

/** Dev-only check that the crypto package loads and round-trips on this phone. */
export async function runCryptoSelfCheck(): Promise<boolean> {
  try {
    const crypto = getMessageCrypto();
    const sample = 'வணக்கம் 👋 hello';
    const hex = await crypto.encryptForDevice({ recipientDeviceId: 'self-check', plaintext: sample });
    const back = await crypto.decryptFromDevice({ senderDeviceId: 'self-check', ciphertextHex: hex });
    const ok = back === sample;
    console.log(ok ? `[crypto] self-check OK (mode=${crypto.mode})` : '[crypto] self-check FAILED: text changed');
    return ok;
  } catch (err) {
    console.log('[crypto] self-check FAILED:', err instanceof Error ? err.message : String(err));
    return false;
  }
}
