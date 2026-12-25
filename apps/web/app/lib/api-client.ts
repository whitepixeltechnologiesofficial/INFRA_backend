// S4-B4 — Every call from Web to the backend goes through here.
//
// - Adds the access token.
// - When the backend answers 401, refreshes the token ONCE and retries.
//   The access token only lives 1 hour (TAD §7.4); without this the browser
//   would stop working an hour after linking.
// - Only one refresh runs at a time, even across several open tabs
//   (navigator.locks). Two tabs refreshing with the same refresh token would
//   look like token theft to the backend, and it would end the session.
// - When the session is really over (revoked, or the refresh token is no
//   longer valid), it clears the stored session and tells the app, which then
//   shows the QR screen (TAD §12.2).
import { API_BASE } from "./config";
import { clearWebSession, loadWebSession, saveWebSession, type WebSession } from "./web-session";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;

  constructor(status: number, code: string, body: unknown) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

type Listener = () => void;
const endedListeners = new Set<Listener>();

/** Subscribe to "this browser's session is over". Returns the unsubscribe function. */
export function onSessionEnded(listener: Listener): () => void {
  endedListeners.add(listener);
  return () => {
    endedListeners.delete(listener);
  };
}

/**
 * Forget the session on this browser and tell the app to show the QR screen.
 * web-root.tsx then also wipes this browser's chats and keys (shared computers).
 */
export function endSession(): void {
  clearWebSession();
  for (const listener of [...endedListeners]) listener();
}

let refreshing: Promise<WebSession | null> | null = null;

/**
 * If the answer to a refresh gets lost, the same refresh is repeated with the
 * same id, and the server knows it is us and not a thief. Kept until the new
 * tokens are saved.
 */
const ATTEMPT_KEY = "sealine.refreshAttempt.v1";
function attemptId(refreshToken: string): string {
  try {
    const [token, id] = (window.localStorage.getItem(ATTEMPT_KEY) ?? "").split("|");
    if (token === refreshToken.slice(0, 12) && id) return id;
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(ATTEMPT_KEY, `${refreshToken.slice(0, 12)}|${fresh}`);
    return fresh;
  } catch {
    return crypto.randomUUID();
  }
}

async function doRefresh(stale: WebSession): Promise<WebSession | null> {
  const current = loadWebSession();
  if (!current) return null;

  // Another tab already rotated the token while we waited for the lock.
  if (current.accessToken !== stale.accessToken) return current;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/onboarding/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: current.refreshToken, attemptId: attemptId(current.refreshToken) }),
    });
  } catch {
    return current; // offline: keep the session, the next call tries again
  }

  // Revoked, expired or reused: the session is over.
  if (res.status === 401) return null;
  if (!res.ok) return current; // server trouble: keep the session

  const data = (await res.json().catch(() => null)) as {
    accessToken?: unknown;
    refreshToken?: unknown;
  } | null;
  if (!data || typeof data.accessToken !== "string" || typeof data.refreshToken !== "string") {
    return current;
  }

  const next: WebSession = {
    ...current,
    accessToken: data.accessToken,
    refreshToken: data.refreshToken,
  };
  saveWebSession(next);
  return next;
}

/**
 * Get a fresh access token. Returns the new session, or null when the session
 * is over (and then the app has already been told to show the QR screen).
 */
export async function refreshSession(stale: WebSession): Promise<WebSession | null> {
  if (!refreshing) {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    // locks.request resolves with what the callback resolves with.
    const run = locks
      ? (locks.request("sealine-web-refresh", () => doRefresh(stale)) as unknown as Promise<
          WebSession | null
        >)
      : doRefresh(stale);
    refreshing = run.finally(() => {
      refreshing = null;
    });
  }

  const result = await refreshing;
  if (result === null) endSession();
  return result;
}

async function send(method: "POST" | "GET", path: string, session: WebSession, body: unknown): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.accessToken}`,
    },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
}

/**
 * POST to the backend as this browser, e.g. apiPost("/relay/send", {...}).
 * Throws ApiError for any non-2xx answer. Network errors are thrown as-is.
 */
export const apiPost = <T>(path: string, body: unknown = {}): Promise<T> => request<T>("POST", path, body);
export const apiGet = <T>(path: string): Promise<T> => request<T>("GET", path, null);

async function request<T>(method: "POST" | "GET", path: string, body: unknown): Promise<T> {
  let session = loadWebSession();
  if (!session) {
    endSession();
    throw new ApiError(401, "NO_SESSION", null);
  }

  let res = await send(method, path, session, body);
  if (res.status === 401) {
    const next = await refreshSession(session);
    if (!next) throw new ApiError(401, "SESSION_ENDED", null);
    if (next.accessToken !== session.accessToken) {
      session = next;
      res = await send(method, path, session, body);
    }
  }

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      data && typeof (data as { error?: unknown }).error === "string"
        ? (data as { error: string }).error
        : `HTTP_${res.status}`;
    throw new ApiError(res.status, code, data);
  }
  return data as T;
}
