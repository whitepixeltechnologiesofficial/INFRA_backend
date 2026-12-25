/**
 * Calls of the admin dashboard. Kept apart from lib/api-client.ts on purpose:
 * a dashboard token must never mix with a user session. The token lives in
 * sessionStorage (closing the tab signs out) and ends after 8 hours.
 */
import { API_BASE } from "../lib/config";

const TOKEN_KEY = "sealine.adminToken.v1";
export type ReportStatus = "pending" | "reviewed" | "actioned" | "dismissed";
export type AdminReport = {
  id: string; reportedPhoneHash: string | null; reportedGroupId: string | null; reasonCategory: string | null; reasonDetail?: string | null;
  status: ReportStatus; createdAt: string; evidenceExpiresAt: string; reviewedAt: string | null; actionedAt: string | null;
};
export type Action = "warn" | "restrict" | "ban" | "dismiss" | "reinstate";
export type ReportDetail = {
  report: AdminReport;
  evidence: { content: string; createdAt: string | null }[];
  history: { action: Action; actedAt: string; adminEmail: string | null }[];
  account: { status: "active" | "warned" | "restricted" | "banned"; createdAt: string } | null;
  otherReports: number;
  test: boolean;
};
export type AuditEntry = { id: string; action: Action; actedAt: string; reportId: string | null; adminEmail: string | null };
export type Admin = { id: string; email: string; role: "owner" | "admin"; isTestAccount: boolean; createdAt: string };
export type Me = { adminId: string; email: string; role: "owner" | "admin" };

export class AdminApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

let token: string | null = null;
export function loadToken(): string | null {
  try {
    token ??= window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    /* only in memory */
  }
  return token;
}
export function setToken(t: string | null): void {
  token = t;
  try {
    if (t) window.sessionStorage.setItem(TOKEN_KEY, t);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* only in memory */
  }
}

let onSignedOut: () => void = () => undefined;
export const whenSignedOut = (f: () => void): void => void (onSignedOut = f);

async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const t = loadToken();
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { ...(method === "POST" ? { "Content-Type": "application/json" } : {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  if (res.ok) return (await res.json()) as T;
  const b = (await res.json().catch(() => null)) as { error?: unknown } | null;
  if (res.status === 401 && t) {
    setToken(null);
    onSignedOut();
  }
  throw new AdminApiError(res.status, typeof b?.error === "string" ? b.error : `HTTP_${res.status}`);
}

export const api = {
  login: async (email: string, password: string) => {
    setToken(null);
    const r = await call<Me & { token: string }>("POST", "/admin/login", { email, password });
    setToken(r.token);
    return r;
  },
  logout: async () => {
    await call("POST", "/admin/logout").catch(() => undefined);
    setToken(null);
  },
  me: () => call<Me>("GET", "/admin/me"),
  reports: (q: { status: string; category: string; offset: number }) =>
    call<{ reports: AdminReport[]; hasMore: boolean; test: boolean }>("GET", `/admin/reports?${new URLSearchParams({ limit: "50", offset: String(q.offset), ...(q.status ? { status: q.status } : {}), ...(q.category ? { category: q.category } : {}) })}`),
  report: (id: string) => call<ReportDetail>("GET", `/admin/reports/${encodeURIComponent(id)}`),
  act: (action: Action, reportId: string) => call<{ accountFound?: boolean }>("POST", `/moderation/${action}`, { reportId }),
  audit: () => call<{ entries: AuditEntry[] }>("GET", "/admin/audit"),
  admins: () => call<{ admins: Admin[] }>("GET", "/admin/admins"),
  addAdmin: (email: string, password: string, isTestAccount: boolean) => call("POST", "/admin/admins/add", { email, password, isTestAccount }),
  removeAdmin: (id: string) => call("POST", "/admin/admins/remove", { id }),
  setPassword: (id: string, password: string) => call("POST", "/admin/admins/password", { id, password }),
  resetRequest: (email: string) => call("POST", "/admin/reset/request", { email }),
  resetConfirm: (resetToken: string, password: string) => call("POST", "/admin/reset/confirm", { token: resetToken, password }),
};
