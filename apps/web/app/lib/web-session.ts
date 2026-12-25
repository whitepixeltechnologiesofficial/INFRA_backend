// S4-B3 — The Web session, kept in localStorage.
//
// TAD §12.5: the session survives closing the tab (browser storage, not
// sessionStorage). TAD §8.6: on re-link, Web reuses its identity if it is
// still in storage. Every read/write is wrapped in try/catch because storage
// can be blocked (private mode, browser settings).

export type WebSession = {
  accessToken: string;
  refreshToken: string;
  userId: string;
  deviceId: string;
  sessionId: string;
};

export const SESSION_KEY = "sealine.webSession.v1";

function isWebSession(v: unknown): v is WebSession {
  const s = v as Partial<WebSession> | null;
  return (
    !!s &&
    typeof s.accessToken === "string" &&
    typeof s.refreshToken === "string" &&
    typeof s.userId === "string" &&
    typeof s.deviceId === "string" &&
    typeof s.sessionId === "string"
  );
}

export function loadWebSession(): WebSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isWebSession(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveWebSession(session: WebSession): void {
  try {
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    /* storage blocked: the session lasts until the tab closes */
  }
}

export function clearWebSession(): void {
  try {
    window.localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}
