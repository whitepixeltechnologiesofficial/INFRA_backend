"use client";

// S4-B8 — Admin Dashboard (Could have): sign in + READ-ONLY reports list.
//
// Not in this card (later, after the mandatory security review): report
// detail and evidence, Warn / Restrict / Ban / Dismiss buttons, password
// reset by email.
import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import {
  AdminApiError,
  adminLogin,
  adminLogout,
  adminMe,
  adminReports,
  clearAdminToken,
  loadAdminToken,
  type AdminReport,
} from "./admin-api";

const FILTERS: Array<{ label: string; value: string | null }> = [
  { label: "All", value: null },
  { label: "Pending", value: "pending" },
  { label: "Reviewed", value: "reviewed" },
  { label: "Actioned", value: "actioned" },
  { label: "Dismissed", value: "dismissed" },
];

function when(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
}

function target(r: AdminReport): string {
  if (r.reportedGroupId) return `Group ${r.reportedGroupId.slice(0, 8)}…`;
  if (r.reportedPhoneHash) return `User #${r.reportedPhoneHash.slice(0, 10)}`;
  return "—";
}

function LoginForm({ onSignedIn }: { onSignedIn: (token: string, email: string) => void }): JSX.Element {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await adminLogin(email, password);
      setPassword("");
      onSignedIn(r.token, r.email);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) setError("Wrong email or password.");
      else if (err instanceof AdminApiError && err.status === 429) setError("Too many attempts. Try again in 15 minutes.");
      else setError("Can't reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="linking" aria-labelledby="admin-title">
      <form className="linking-inner" onSubmit={submit} style={{ maxWidth: 360, width: "100%" }}>
        <h1 id="admin-title" className="linking-title">
          Sealine Admin
        </h1>
        <p className="linking-sub">Staff sign-in</p>
        <label className="sg-label" htmlFor="admin-email" style={{ paddingLeft: 0 }}>
          Email
        </label>
        <input
          id="admin-email"
          className="sb-search"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <label className="sg-label" htmlFor="admin-password" style={{ paddingLeft: 0 }}>
          Password
        </label>
        <input
          id="admin-password"
          className="sb-search"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error ? (
          <p className="cm-err" role="alert" style={{ marginTop: 12 }}>
            {error}
          </p>
        ) : null}
        <button type="submit" className="btn btn-primary btn-block" disabled={busy} style={{ marginTop: 16 }}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

function ReportsList({
  token,
  email,
  onSignOut,
}: {
  token: string;
  email: string;
  onSignOut: () => void;
}): JSX.Element {
  const [filter, setFilter] = useState<string | null>("pending");
  const [rows, setRows] = useState<AdminReport[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  const load = useCallback(
    async (offset: number) => {
      setState("loading");
      try {
        const r = await adminReports(token, { status: filter, offset });
        setRows((prev) => (offset === 0 ? r.reports : [...prev, ...r.reports]));
        setHasMore(r.hasMore);
        setState("ready");
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) {
          onSignOut(); // expired (8 h) or the admin was removed
          return;
        }
        setState("error");
      }
    },
    [token, filter, onSignOut],
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  return (
    <main style={{ padding: "24px 32px", maxWidth: 1100, margin: "0 auto" }}>
      <header style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
        <div>
          <h1 className="gate-title" style={{ fontSize: 24, margin: 0 }}>
            Reports
          </h1>
          <p className="muted" style={{ margin: "4px 0 0" }}>
            Read-only · signed in as {email}
          </p>
        </div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onSignOut}>
          Sign out
        </button>
      </header>

      <div className="seg-row" role="tablist" aria-label="Filter by status" style={{ margin: "20px 0", maxWidth: 520 }}>
        {FILTERS.map((f) => (
          <button
            key={f.label}
            type="button"
            role="tab"
            aria-selected={filter === f.value}
            className={filter === f.value ? "seg seg-on" : "seg"}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {state === "error" ? (
        <p className="cm-err" role="alert">
          Couldn&apos;t load reports.{" "}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load(0)}>
            Try again
          </button>
        </p>
      ) : null}

      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }} data-testid="reports-table">
        <thead>
          <tr className="muted" style={{ textAlign: "left" }}>
            <th style={{ padding: "8px 6px" }}>Filed</th>
            <th style={{ padding: "8px 6px" }}>Reason</th>
            <th style={{ padding: "8px 6px" }}>Reported</th>
            <th style={{ padding: "8px 6px" }}>Status</th>
            <th style={{ padding: "8px 6px" }}>Evidence kept until</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} style={{ borderTop: "1px solid var(--line-soft)" }} data-testid="report-row">
              <td style={{ padding: "10px 6px" }}>{when(r.createdAt)}</td>
              <td style={{ padding: "10px 6px" }}>{r.reasonCategory ?? "—"}</td>
              <td className="mono" style={{ padding: "10px 6px" }}>
                {target(r)}
              </td>
              <td style={{ padding: "10px 6px" }}>
                <span className={r.status === "pending" ? "chip chip-accent" : "chip"}>{r.status}</span>
              </td>
              <td style={{ padding: "10px 6px" }}>{when(r.evidenceExpiresAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {state === "ready" && rows.length === 0 ? <p className="empty">No reports here.</p> : null}
      {state === "loading" ? <p className="muted">Loading…</p> : null}
      {hasMore && state === "ready" ? (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => void load(rows.length)}
          style={{ marginTop: 16 }}
        >
          Load more
        </button>
      ) : null}
    </main>
  );
}

export function AdminConsole(): JSX.Element | null {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [email, setEmail] = useState("");

  useEffect(() => {
    const t = loadAdminToken();
    if (!t) {
      setToken(null);
      return;
    }
    adminMe(t)
      .then((me) => {
        setEmail(me.email);
        setToken(t);
      })
      .catch(() => {
        clearAdminToken();
        setToken(null);
      });
  }, []);

  const signOut = useCallback(() => {
    // Revoke on the server first; clear locally even if the call fails.
    if (token) {
      void adminLogout(token).catch(() => {
        /* the local token is cleared below regardless */
      });
    }
    clearAdminToken();
    setToken(null);
    setEmail("");
  }, [token]);

  if (token === undefined) return null;
  if (!token) {
    return (
      <LoginForm
        onSignedIn={(t, e) => {
          setEmail(e);
          setToken(t);
        }}
      />
    );
  }
  return <ReportsList token={token} email={email} onSignOut={signOut} />;
}
