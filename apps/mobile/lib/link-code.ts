// lib/link-code.ts
//
// S4-B3 — Read the Web linking QR code.
// Same format as apps/web/app/lib/link-code.ts:  sealine-link:v1:<token>
// If you change the format, change BOTH files.
export const LINK_QR_PREFIX = 'sealine-link:v1:';

/** Returns the linking token from a scanned QR text, or null if it isn't a Sealine link code. */
export function parseLinkQr(text: string): string | null {
  const t = text.trim();
  if (!t.startsWith(LINK_QR_PREFIX)) return null;
  const token = t.slice(LINK_QR_PREFIX.length);
  return /^[A-Za-z0-9_-]{32,256}$/.test(token) ? token : null;
}
