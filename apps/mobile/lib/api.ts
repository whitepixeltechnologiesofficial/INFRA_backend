// Calls to our backend as the logged-in phone.
//
// The access token lives 1 hour (TAD 7.4). On a 401 it is refreshed ONCE and
// the call is repeated. Only one refresh runs at a time: using a refresh token
// twice looks like theft to the backend. If the answer to a refresh gets lost,
// the same refresh is repeated with the same attempt id, also after the app
// was closed, so a bad connection never logs anybody out.
import { newId } from './polyfills';
import { secure } from './secure';
import { getSession, saveSession, type Session } from './session';

export const BACKEND_URL = (process.env.EXPO_PUBLIC_BACKEND_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
export const API_BASE = `${BACKEND_URL}/api/v1`;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly body: unknown,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

let onEnded: () => void = () => undefined;
/** Runs when the server no longer accepts this phone (logged in elsewhere, banned, deleted). */
export const whenSessionEnded = (f: () => void): void => void (onEnded = f);
export const sessionEnded = (): void => onEnded();

const ATTEMPT = 'refreshAttempt';
async function attemptId(refreshToken: string): Promise<string> {
  const mark = refreshToken.slice(0, 12);
  const [token, id] = ((await secure.get(ATTEMPT)) ?? '').split('|');
  if (token === mark && id) return id;
  const fresh = newId();
  await secure.set(ATTEMPT, `${mark}|${fresh}`);
  return fresh;
}

let refreshing: Promise<Session | null> | null = null;
async function doRefresh(stale: Session): Promise<Session | null> {
  const now = getSession();
  if (!now) return null;
  if (now.accessToken !== stale.accessToken) return now; // refreshed meanwhile
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/onboarding/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: now.refreshToken, attemptId: await attemptId(now.refreshToken) }),
    });
  } catch {
    return now; // offline: keep the session, the next call tries again
  }
  if (res.status === 401) return null;
  if (!res.ok) return now;
  const d = (await res.json().catch(() => null)) as { accessToken?: unknown; refreshToken?: unknown } | null;
  if (typeof d?.accessToken !== 'string' || typeof d.refreshToken !== 'string') return now;
  if (getSession()?.deviceId !== now.deviceId) return null; // logged out while waiting
  const next = { ...now, accessToken: d.accessToken, refreshToken: d.refreshToken };
  await saveSession(next);
  return next;
}
/** null = the session is over (whenSessionEnded has run). */
export async function refreshSession(stale: Session): Promise<Session | null> {
  refreshing ??= doRefresh(stale).finally(() => (refreshing = null));
  const s = await refreshing;
  if (!s) sessionEnded();
  return s;
}

async function send(method: 'POST' | 'GET', path: string, token: string | null, body: unknown): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    method,
    headers: { ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  });
}
async function answer<T>(res: Response): Promise<T> {
  const data: unknown = await res.json().catch(() => null);
  if (res.ok) return data as T;
  const code = (data as { error?: unknown } | null)?.error;
  throw new ApiError(res.status, typeof code === 'string' ? code : `HTTP_${res.status}`, data);
}
async function asUser<T>(method: 'POST' | 'GET', path: string, body?: unknown): Promise<T> {
  let s = getSession();
  if (!s) throw new ApiError(401, 'SESSION_ENDED', null);
  let res = await send(method, path, s.accessToken, body);
  if (res.status === 401) {
    const next = await refreshSession(s);
    if (!next) throw new ApiError(401, 'SESSION_ENDED', null);
    if (next.accessToken !== s.accessToken) {
      s = next;
      res = await send(method, path, s.accessToken, body);
    }
  }
  return answer<T>(res);
}
export const authPost = <T,>(path: string, body: unknown = {}): Promise<T> => asUser<T>('POST', path, body);
export const authGet = <T,>(path: string): Promise<T> => asUser<T>('GET', path);
/** Before login: number verification and legal acceptance. */
export const publicPost = async <T,>(path: string, body: unknown): Promise<T> => answer<T>(await send('POST', path, null, body));

export function problemText(e: unknown): string {
  const x = e as { code?: string; status?: number; body?: { message?: string } } | null;
  const known: Record<string, string> = {
    GROUP_FULL: 'A group can have up to 70 people.',
    ACCOUNT_RESTRICTED: "Your account is restricted. You can't do this right now.",
    NOT_ADMIN: 'Only admins can do this.',
    OWNER_PROTECTED: "The owner of the group can't be changed.",
    NO_GROUP_KEY: "The group's key has not arrived yet. Try again in a moment.",
    NUMBER_IN_USE: 'There is already an account with this number.',
    SAME_NUMBER: 'This is already your number.',
  };
  if (x?.code && known[x.code]) return known[x.code]!;
  if (x?.status === 429) return x.body?.message ?? 'That was a lot at once. Please wait a moment.';
  if (!x?.status) return 'No connection. Please try again.';
  return "That didn't work. Please try again.";
}
