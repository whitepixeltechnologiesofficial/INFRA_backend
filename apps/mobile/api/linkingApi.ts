// api/linkingApi.ts
//
// S4-B3 — Phone side of Web linking (BE-6.1).
// After scanning the Web QR, the phone confirms the link with its own access token.
import * as SecureStore from 'expo-secure-store';

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? 'http://localhost:4000';
const LINKING_BASE = `${BACKEND_URL}/api/v1/linking`;

export type LinkScanError = 'EXPIRED' | 'NOT_LOGGED_IN' | 'TOO_MANY' | 'FAILED';

/** POST /linking/scan. Resolves on success; throws an Error whose message is a LinkScanError. */
export async function confirmWebLink(token: string): Promise<void> {
  const accessToken = await SecureStore.getItemAsync('accessToken');
  if (!accessToken) throw new Error('NOT_LOGGED_IN' satisfies LinkScanError);

  let res: Response;
  try {
    res = await fetch(`${LINKING_BASE}/scan`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ token }),
    });
  } catch {
    throw new Error('FAILED' satisfies LinkScanError);
  }

  if (res.ok) return;
  if (res.status === 410 || res.status === 400) throw new Error('EXPIRED' satisfies LinkScanError);
  if (res.status === 401) throw new Error('NOT_LOGGED_IN' satisfies LinkScanError);
  if (res.status === 429) throw new Error('TOO_MANY' satisfies LinkScanError);
  throw new Error('FAILED' satisfies LinkScanError);
}
