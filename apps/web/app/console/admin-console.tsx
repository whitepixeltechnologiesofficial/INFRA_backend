"use client";
/**
 * Admin dashboard (PRD 28, Phase 6 design): report queue, evidence, actions,
 * record of actions, and the list of admins (owner only).
 * This page only draws. Every rule is enforced by the backend.
 */
import { useCallback, useEffect, useState, type FormEvent, type JSX } from "react";
import { APP_NAME } from "@wpt/shared";
import { Icon } from "../wpt/icons";
import { Seal } from "../wpt/seal";
import { Modal, ToolsProvider, cx, useTools } from "../wpt/ui";
import { AdminApiError, api, loadToken, whenSignedOut, type Action, type Admin, type AdminReport, type AuditEntry, type Me, type ReportDetail } from "./admin-api";

const REASON: Record<string, string> = { spam: "Spam", harassment: "Harassment", inappropriate_content: "Inappropriate content", other: "Something else" };
const DONE: Record<Action, string> = { warn: "Warned", restrict: "Restricted", ban: "Banned", dismiss: "Dismissed", reinstate: "Restriction lifted" };
const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "Not yet");
const target = (r: AdminReport): string => (r.reportedGroupId ? `Group ${r.reportedGroupId.slice(0, 8)}` : `Account ${(r.reportedPhoneHash ?? "").slice(0, 10)}`);
const words = (e: unknown): string => {
  const c = e instanceof AdminApiError ? e : null;
  if (!c) return "Can't reach the server. Please try again.";
  if (c.status === 429) return "Too many attempts. Please wait 15 minutes.";
  return { INVALID_CREDENTIALS: "Wrong email or password.", EMAIL_IN_USE: "There is already an admin with this email.", WEAK_PASSWORD: "Use 12 to 72 characters.", INVALID_EMAIL: "This is not a valid email.", RESET_INVALID: "This link was already used or is too old. Ask for a new one." }[c.code] ?? "That didn't work. Please try again.";
};

function SignIn({ onIn }: { onIn: (m: Me) => void }): JSX.Element {
  const [view, setView] = useState<"login" | "forgot" | "sent" | "reset">("login");
  const [resetToken, setResetToken] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  useEffect(() => {
    // The token sits behind the # so it is never sent to a server or kept in a log.
    const t = /[#&]reset=([\w-]+)/.exec(window.location.hash)?.[1];
    if (!t) return;
    window.history.replaceState(null, "", window.location.pathname);
    setResetToken(t);
    setView("reset");
  }, []);
  const submit = (fn: () => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (x) {
      setError(words(x));
    } finally {
      setBusy(false);
    }
  };
  const back = <button type="button" className="link" onClick={() => (setView("login"), setError(""))}>Back to sign in</button>;
  const err = error ? <div className="mn-err" role="alert">{error}</div> : null;
  return (
    <main className="ad-login">
      {view === "login" ? (
        <form onSubmit={submit(async () => onIn(await api.login(email, password)))}>
          <Seal /><h1>{APP_NAME} admin</h1>
          {note ? <p role="status">{note}</p> : null}
          <label>Email<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          {err}
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          <button type="button" className="link" onClick={() => (setView("forgot"), setError(""))}>Forgot password</button>
        </form>
      ) : view === "forgot" ? (
        <form onSubmit={submit(async () => (await api.resetRequest(email), setView("sent")))}>
          <h1>Reset password</h1>
          <p>The owner gets a link by email. Other admins: ask the owner to set a new password for you.</p>
          <label>Owner&apos;s email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></label>
          {err}
          <button className="btn btn-primary btn-block" disabled={busy}>Send link</button>
          {back}
        </form>
      ) : view === "sent" ? (
        <div className="box"><h1>Check your email</h1><p>If this is the owner&apos;s address, a link is on its way. It works once, for 15 minutes.</p>{back}</div>
      ) : (
        <form onSubmit={submit(async () => {
          if (password !== again) throw new AdminApiError(400, "NO_MATCH");
          await api.resetConfirm(resetToken, password);
          setPassword("");
          setAgain("");
          setNote("Your password is changed. Please sign in.");
          setView("login");
        })}>
          <h1>New password</h1>
          <p>At least 12 characters. All open dashboard sessions end.</p>
          <label>New password<input type="password" autoComplete="new-password" minLength={12} maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus /></label>
          <label>Again<input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></label>
          {password && again && password !== again ? <div className="mn-err">The two are not the same.</div> : err}
          <button className="btn btn-primary btn-block" disabled={busy || password !== again}>Save password</button>
          {back}
        </form>
      )}
    </main>
  );
}

function Queue({ onOpen, onTest }: { onOpen: (id: string) => void; onTest: (t: boolean) => void }): JSX.Element {
  const [status, setStatus] = useState("pending");
  const [category, setCategory] = useState("");
  const [rows, setRows] = useState<AdminReport[] | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async (offset: number) => {
    setError("");
    try {
      const r = await api.reports({ status, category, offset });
      setRows((old) => (offset ? [...(old ?? []), ...r.reports] : r.reports));
      setMore(r.hasMore);
      onTest(r.test);
    } catch (e) {
      setError(words(e));
    }
  }, [status, category, onTest]);
  useEffect(() => {
    setRows(null);
    void load(0);
  }, [load]);
  return (
    <>
      <div className="ad-h">
        <h1>Reports</h1>
        <select className="push" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All</option><option value="pending">Open</option><option value="actioned">Acted on</option><option value="dismissed">Dismissed</option></select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Reason"><option value="">Any reason</option>{Object.entries(REASON).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button type="button" className="icon-btn" onClick={() => void load(0)} aria-label="Refresh"><Icon name="refresh" size={17} /></button>
      </div>
      <div className="ad-card">
        {error ? <div className="empty">{error}</div> : !rows ? <div className="empty">Loading…</div> : rows.length === 0 ? <div className="empty">{status === "pending" ? "No open reports. All done." : "Nothing here."}</div> : (
          <table className="ad-table">
            <thead><tr><th>Reported</th><th>Reason</th><th>Status</th><th>Received</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="go" onClick={() => onOpen(r.id)}>
                <td><button type="button" className="link mono" onClick={(e) => (e.stopPropagation(), onOpen(r.id))}>{target(r)}</button></td>
                <td>{REASON[r.reasonCategory ?? ""] ?? "Not given"}</td>
                <td><span className={cx("ad-st", r.status)}>{r.status === "pending" ? "Open" : r.status === "actioned" ? "Acted on" : r.status === "dismissed" ? "Dismissed" : "Reviewed"}</span></td>
                <td>{when(r.createdAt)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {more ? <div style={{ textAlign: "center", marginTop: 14 }}><button type="button" className="btn btn-secondary btn-sm" onClick={() => void load(rows?.length ?? 0)}>Show more</button></div> : null}
    </>
  );
}

const ACTIONS: { id: Action; label: string; what: string; ask: string; red?: boolean }[] = [
  { id: "warn", label: "Warn", what: "The account sees a notice. Nothing else changes.", ask: "The person sees a warning in the app." },
  { id: "restrict", label: "Restrict", what: "No new groups or new chats, and 20% of the normal limits.", ask: "The person can go on with chats they already have, but can't start new ones or make groups. It stays until you lift it." },
  { id: "ban", label: "Ban", what: "Signed out everywhere. The number can't sign in again.", ask: "All devices are signed out at once and this number can't sign in again until you lift the ban.", red: true },
  { id: "dismiss", label: "Dismiss", what: "Close this report without doing anything to the account.", ask: "The report is closed. Nothing happens to the account." },
];
function Report({ id, onBack }: { id: string; onBack: () => void }): JSX.Element {
  const { ask, toast } = useTools();
  const [d, setD] = useState<ReportDetail | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api.report(id).then(setD).catch((e) => setError(words(e))), [id]);
  useEffect(() => void load(), [load]);
  const act = (a: { id: Action; label: string; ask: string; red?: boolean }) =>
    ask({
      title: `${a.label}?`, text: a.ask, ok: a.label, danger: !!a.red,
      run: async () => {
        try {
          const r = await api.act(a.id, id);
          toast(r.accountFound === false && a.id !== "dismiss" ? "Saved. The account no longer exists." : DONE[a.id]);
        } catch (e) {
          toast(words(e));
        }
        await load();
      },
    });
  if (error) return <div className="empty">{error} <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>Back</button></div>;
  if (!d) return <div className="empty">Loading…</div>;
  const r = d.report;
  const held = d.account && (d.account.status === "restricted" || d.account.status === "banned" || d.account.status === "warned");
  return (
    <>
      <div className="ad-h"><button type="button" className="icon-btn" onClick={onBack} aria-label="Back to reports"><Icon name="chevronBack" size={19} /></button><h1>{target(r)}</h1><span className={cx("ad-st", r.status)}>{r.status === "pending" ? "Open" : r.status === "actioned" ? "Acted on" : r.status}</span></div>
      <div className="ad-two">
        <div>
          <section className="ad-card"><h2>Report</h2><div className="ad-pad"><dl className="ad-dl">
            <dt>Reason</dt><dd>{REASON[r.reasonCategory ?? ""] ?? "Not given"}</dd>
            {r.reasonDetail ? <><dt>In their words</dt><dd>{r.reasonDetail}</dd></> : null}
            <dt>Received</dt><dd>{when(r.createdAt)}</dd>
            <dt>Account</dt><dd>{d.account ? <><span className={cx("ad-st", d.account.status)}>{d.account.status}</span> since {when(d.account.createdAt)}</> : d.test ? "Test data" : "Deleted. The report stays."}</dd>
            <dt>Other reports</dt><dd>{d.otherReports}</dd>
            {r.reportedGroupId ? <><dt>About a group</dt><dd>The group&apos;s owner answers for it. Actions apply to the owner&apos;s account.</dd></> : null}
          </dl></div></section>
          <section className="ad-card"><h2>Messages sent with the report</h2><div className="ad-pad">
            {d.evidence.length === 0 ? <p className="ad-note">None, or already deleted.</p> : d.evidence.map((e, i) => <div key={i} className="ad-ev"><p>{e.content}</p><small>{when(e.createdAt)}</small></div>)}
            <p className="ad-note" style={{ marginTop: 10 }}>The person who reported chose to send these from their own device. We can&apos;t check them against the original chat, which stays encrypted. Deleted on {when(r.evidenceExpiresAt)}.</p>
          </div></section>
        </div>
        <div>
          <section className="ad-card"><h2>Decide</h2><div className="ad-pad">
            {r.status === "pending" || r.status === "reviewed" ? ACTIONS.map((a) => <button key={a.id} type="button" className={cx("ad-act", a.red && "red")} onClick={() => act(a)}><b>{a.label}</b><small>{a.what}</small></button>) : <p className="ad-note">This report is closed.</p>}
            {held ? <button type="button" className="ad-act" onClick={() => act({ id: "reinstate", label: "Lift", ask: "The account works normally again." })}><b>Lift {d.account!.status === "banned" ? "the ban" : d.account!.status === "warned" ? "the warning" : "the restriction"}</b><small>The account works normally again.</small></button> : null}
          </div></section>
          <section className="ad-card"><h2>What was done</h2><div className="ad-pad">
            {d.history.length === 0 ? <p className="ad-note">Nothing yet.</p> : d.history.map((h, i) => <div key={i} className="ad-ev"><p>{DONE[h.action]}</p><small>{h.adminEmail ?? "Removed admin"}, {when(h.actedAt)}</small></div>)}
          </div></section>
        </div>
      </div>
    </>
  );
}

function Audit({ onOpen }: { onOpen: (id: string) => void }): JSX.Element {
  const [rows, setRows] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void api.audit().then((r) => setRows(r.entries)).catch((e) => setError(words(e))), []);
  return (
    <>
      <div className="ad-h"><h1>Record of actions</h1></div>
      <div className="ad-card">{error ? <div className="empty">{error}</div> : !rows ? <div className="empty">Loading…</div> : rows.length === 0 ? <div className="empty">Nothing yet.</div> : (
        <table className="ad-table"><thead><tr><th>Action</th><th>By</th><th>When</th><th>Report</th></tr></thead><tbody>{rows.map((a) => (
          <tr key={a.id}><td>{DONE[a.action]}</td><td>{a.adminEmail ?? "Removed admin"}</td><td>{when(a.actedAt)}</td><td>{a.reportId ? <button type="button" className="link mono" onClick={() => onOpen(a.reportId!)}>{a.reportId.slice(0, 8)}</button> : "Deleted"}</td></tr>
        ))}</tbody></table>
      )}</div>
      <p className="ad-note" style={{ marginTop: 12 }}>The last 200 actions. Entries can&apos;t be changed or removed here.</p>
    </>
  );
}

function Admins({ me }: { me: Me }): JSX.Element {
  const { ask, toast } = useTools();
  const [rows, setRows] = useState<Admin[] | null>(null);
  const [form, setForm] = useState<{ admin: Admin | null } | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [test, setTest] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => api.admins().then((r) => setRows(r.admins)).catch((e) => toast(words(e))), [toast]);
  useEffect(() => void load(), [load]);
  const open = (admin: Admin | null) => (setForm({ admin }), setEmail(""), setPassword(""), setTest(false), setError(""));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      if (form!.admin) await api.setPassword(form!.admin.id, password);
      else await api.addAdmin(email, password, test);
      setForm(null);
      toast(form!.admin ? "Password changed. They have to sign in again." : "Admin added. Give them the password in person or by phone.");
      await load();
    } catch (x) {
      setError(words(x));
    }
  };
  return (
    <>
      <div className="ad-h"><h1>Admins</h1><button type="button" className="btn btn-primary btn-sm push" onClick={() => open(null)}><Icon name="personAdd" size={16} /> Add admin</button></div>
      <div className="ad-card">{!rows ? <div className="empty">Loading…</div> : (
        <table className="ad-table"><thead><tr><th>Email</th><th>Role</th><th>Added</th><th /></tr></thead><tbody>{rows.map((a) => (
          <tr key={a.id}><td>{a.email}{a.id === me.adminId ? " (you)" : ""}</td><td>{a.role === "owner" ? "Owner" : a.isTestAccount ? "Admin, test data only" : "Admin"}</td><td>{when(a.createdAt)}</td>
            <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>{a.role !== "owner" ? (
              <>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => open(a)}>New password</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => ask({ title: `Remove ${a.email}?`, text: "They are signed out at once. The record of what they did stays.", ok: "Remove", danger: true, run: async () => (await api.removeAdmin(a.id).catch((e) => toast(words(e))), load()) })}>Remove</button>
              </>
            ) : null}</td></tr>
        ))}</tbody></table>
      )}</div>
      {form ? (
        <Modal title={form.admin ? `New password for ${form.admin.email}` : "Add admin"} onClose={() => setForm(null)}>
          <form className="ad-form" onSubmit={(e) => void save(e)}>
            {!form.admin ? <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label> : null}
            <label>Password (12 characters or more)<input type="password" autoComplete="new-password" minLength={12} maxLength={72} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
            {!form.admin ? <label className="radio-row" style={{ flexDirection: "row" }}><input type="checkbox" checked={test} onChange={(e) => setTest(e.target.checked)} /> For testing only: sees made-up reports, never real ones</label> : null}
            {error ? <div className="mn-err" role="alert">{error}</div> : null}
            <div className="modal-actions" style={{ marginTop: 0 }}><button type="button" className="btn btn-ghost" onClick={() => setForm(null)}>Cancel</button><button className="btn btn-primary">Save</button></div>
          </form>
        </Modal>
      ) : null}
    </>
  );
}

function Dashboard({ me, onOut }: { me: Me; onOut: () => void }): JSX.Element {
  const [page, setPage] = useState<"queue" | "audit" | "admins">("queue");
  const [open, setOpen] = useState<string | null>(null);
  const [test, setTest] = useState(false);
  const go = (p: typeof page) => (setOpen(null), setPage(p));
  const nav = (p: typeof page, icon: "flag" | "time" | "people", label: string) => <button type="button" aria-current={page === p ? "page" : undefined} onClick={() => go(p)}><Icon name={icon} size={17} /> {label}</button>;
  return (
    <div className="ad">
      {test ? <div className="ad-test" role="status">Test account: these reports are made up. Nothing here touches a real person.</div> : null}
      <header className="ad-top"><Seal /><b>{APP_NAME} admin</b><span className="right">{me.email} <span className="chip chip-accent">{me.role === "owner" ? "Owner" : "Admin"}</span><button type="button" className="btn btn-ghost btn-sm" onClick={() => void api.logout().then(onOut)}>Sign out</button></span></header>
      <div className="ad-body">
        <nav className="ad-nav" aria-label="Dashboard">{nav("queue", "flag", "Reports")}{nav("audit", "time", "Record")}{me.role === "owner" ? nav("admins", "people", "Admins") : null}</nav>
        <main className="ad-main scrollbar">{open ? <Report id={open} onBack={() => setOpen(null)} /> : page === "queue" ? <Queue onOpen={setOpen} onTest={setTest} /> : page === "audit" ? <Audit onOpen={setOpen} /> : <Admins me={me} />}</main>
      </div>
    </div>
  );
}

export function AdminConsole(): JSX.Element | null {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    document.body.dataset.theme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    whenSignedOut(() => setMe(null));
    if (!loadToken()) return setMe(null);
    api.me().then(setMe).catch(() => setMe(null));
  }, []);
  if (me === undefined) return null;
  return <ToolsProvider>{me ? <Dashboard me={me} onOut={() => setMe(null)} /> : <SignIn onIn={setMe} />}</ToolsProvider>;
}
