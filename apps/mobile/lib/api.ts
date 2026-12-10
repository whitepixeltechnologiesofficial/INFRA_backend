// lib/api.ts
//
// S4-C4 — Calls to our backend as the logged-in phone.
//
// - Adds the access token from SecureStore.
// - The access token lives 1 hour (TAD §7.4). When the backend answers 401,
//   this refreshes it ONCE (POST /onboarding/refresh, which also gives a new
//   refresh token) and retries the call. Only one refresh runs at a time:
//   using the same refresh token twice looks like theft to the backend, and
//   it ends the session.
// - When the refresh token is no longer valid, the session is over: the
//   listeners registered with onSessionEnded() run (SessionProvider logs the
//   phone out silently, PRD 5.3).

import * as SecureStore from 'expo-secure-store';

export const BACKEND_URL = (process.env.EXPO_PUBLIC_BACKEND_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
export const API_BASE = `${BACKEND_URL}/api/v1`;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  constructor(status: number, code: string, body: unknown) {
    super(code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

type Listener = () => void;
const endedListeners = new Set<Listener>();

/** Run `listener` when the session is over (refresh token rejected). Returns the unsubscribe function. */
export function onSessionEnded(listener: Listener): () => void {
  endedListeners.add(listener);
  return () => {
    endedListeners.delete(listener);
  };
}

function sessionEnded(): void {
  for (const l of [...endedListeners]) l();
}

let refreshing: Promise<string | null> | null = null;

async function doRefresh(staleToken: string | null): Promise<string | null> {
  const current = await SecureStore.getItemAsync('accessToken');
  if (current && current !== staleToken) return current; // already refreshed meanwhile
  const refreshToken = await SecureStore.getItemAsync('refreshToken');
  if (!refreshToken) return null;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/onboarding/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    return current; // offline: keep the session, the next call tries again
  }
  if (res.status === 401) return null;
  if (!res.ok) return current;
  const data = (await res.json().catch(() => null)) as { accessToken?: unknown; refreshToken?: unknown } | null;
  if (!data || typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string') return current;
  await SecureStore.setItemAsync('accessToken', data.accessToken);
  await SecureStore.setItemAsync('refreshToken', data.refreshToken);
  return data.accessToken;
}

/** Get a new access token. Returns null when the session is over (listeners have run). */
export async function refreshAccessToken(staleToken: string | null): Promise<string | null> {
  if (!refreshing) {
    refreshing = doRefresh(staleToken).finally(() => {
      refreshing = null;
    });
  }
  const token = await refreshing;
  if (token === null) sessionEnded();
  return token;
}

async function send(path: string, token: string | null, body: unknown): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
}

/**
 * POST to the backend as this phone, e.g. authPost('/contacts/match', {...}).
 * Throws ApiError for any non-2xx answer; network errors are thrown as they are.
 */
export async function authPost<T>(path: string, body: unknown = {}): Promise<T> {
  let token = await SecureStore.getItemAsync('accessToken');
  let res = await send(path, token, body);
  if (res.status === 401) {
    const fresh = await refreshAccessToken(token);
    if (!fresh) throw new ApiError(401, 'SESSION_ENDED', null);
    if (fresh !== token) {
      token = fresh;
      res = await send(path, token, body);
    }
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `HTTP_${res.status}`;
    throw new ApiError(res.status, code, data);
  }
  return data as T;
}