// S4-B8 — Admin Dashboard calls. Separate from lib/api-client.ts on purpose:
// a dashboard token must never be mixed with a user session.
//
// The token is kept in sessionStorage: closing the tab signs the admin out.
// It expires on the server after 8 hours.
import { API_BASE } from "../lib/config";

const TOKEN_KEY = "sealine.adminToken.v1";

export type AdminReport = {
  id: string;
  reportedPhoneHash: string | null;
  reportedGroupId: string | null;
  reasonCategory: string | null;
  status: "pending" | "reviewed" | "actioned" | "dismissed";
  createdAt: string;
  evidenceExpiresAt: string;
  reviewedAt: string | null;
  actionedAt: string | null;
};

export class AdminApiError extends Error {
  readonly status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

export function loadAdminToken(): string | null {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function clearAdminToken(): void {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

async function readError(res: Response): Promise<AdminApiError> {
  const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
  return new AdminApiError(res.status, typeof body?.error === "string" ? body.error : `HTTP_${res.status}`);
}

export async function adminLogin(email: string, password: string): Promise<{ token: string; email: string }> {
  const res = await fetch(`${API_BASE}/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw await readError(res);
  const data = (await res.json()) as { token: string; email: string };
  try {
    window.sessionStorage.setItem(TOKEN_KEY, data.token);
  } catch {
    /* the token lives in memory for this page only */
  }
  return data;
}

async function adminGet<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as T;
}

export function adminMe(token: string): Promise<{ email: string; role: string }> {
  return adminGet("/admin/me", token);
}

/**
 * Revoke the token on the server. The browser token is cleared separately,
 * so a network failure must not leave the admin signed in locally.
 */
export async function adminLogout(token: string): Promise<void> {
  const res = await fetch(`${API_BASE}/admin/logout`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw await readError(res);
}

export function adminReports(
  token: string,
  opts: { status: string | null; offset: number },
): Promise<{ reports: AdminReport[]; hasMore: boolean }> {
  const q = new URLSearchParams({ limit: "50", offset: String(opts.offset) });
  if (opts.status) q.set("status", opts.status);
  return adminGet(`/admin/reports?${q.toString()}`, token);
}
