// S4-B3 — The QR linking code shared by Web and the phone.
//
// Web makes a random token, registers it on the backend's "/linking" channel,
// and shows it as a QR code. The phone scans it and calls POST /linking/scan.
//
// QR text format:  sealine-link:v1:<token>
// The token is 32 random bytes, base64url (43 characters). The backend accepts
// 32–256 characters of [A-Za-z0-9_-] (isPlausibleLinkingToken).
//
// The mobile app has the same prefix in apps/mobile/lib/link-code.ts.
// If you change the format, change BOTH files.

export const LINK_QR_PREFIX = "sealine-link:v1:";

/** QR token lifetime. The backend expires tokens after 60 s (TAD §12.1). */
export const LINK_TOKEN_TTL_MS = 60_000;

/** Make a new random linking token (browser crypto, 32 bytes, base64url). */
export function generateLinkToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The exact text put inside the QR code. */
export function linkQrText(token: string): string {
  return `${LINK_QR_PREFIX}${token}`;
}

/** Read a scanned QR text. Returns the token, or null if it isn't a Sealine link code. */
export function parseLinkQr(text: string): string | null {
  const t = text.trim();
  if (!t.startsWith(LINK_QR_PREFIX)) return null;
  const token = t.slice(LINK_QR_PREFIX.length);
  return /^[A-Za-z0-9_-]{32,256}$/.test(token) ? token : null;
}
