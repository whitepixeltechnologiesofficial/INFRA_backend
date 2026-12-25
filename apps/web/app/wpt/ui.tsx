"use client";
/** Small pieces shared by the screens. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import type { MessageStatus } from "@wpt/messaging";
import { Icon, type IconName } from "./icons";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = [...words[0]!][0] ?? "";
  const last = words.length > 1 ? [...words[words.length - 1]!][0] ?? "" : "";
  return (first + last).toUpperCase();
}
function hueIndex(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) % 9973;
  return h % 8;
}
export function Avatar({ seed, name, photo, size = 40 }: { seed: string; name: string; photo?: string | null | undefined; size?: number }): JSX.Element {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.36) };
  // Only pictures we made ourselves: never load an address somebody else chose.
  if (photo && /^(data:image\/(jpeg|png|webp);base64,|blob:)/.test(photo)) return <img src={photo} alt="" className="avatar" style={{ ...style, objectFit: "cover" }} />;
  return (
    <span className={cx("avatar", `avatar-${hueIndex(seed)}`)} style={style} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

const STATUS_COLORS: Record<MessageStatus, string> = { failed: "#E4574C", sent: "#3FAE6B", delivered: "#9AA0AC", read: "#3E7CD6" };
export const STATUS_LABELS: Record<MessageStatus, string> = { failed: "Not sent", sent: "Sent", delivered: "Delivered", read: "Read" };
/** PRD 5.5: red clock, green clock, grey circle, blue circle. */
export function StatusIcon({ status, size = 13 }: { status: MessageStatus; size?: number }): JSX.Element {
  const color = STATUS_COLORS[status];
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={STATUS_LABELS[status]} data-status={status}>
      {status === "failed" || status === "sent" ? (
        <>
          <circle cx="8" cy="8" r="6.5" fill="none" stroke={color} strokeWidth="1.6" />
          <path d="M8 4.5V8L10.5 9.5" stroke={color} strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </>
      ) : (
        <circle cx="8" cy="8" r="6.5" fill={color} />
      )}
    </svg>
  );
}

const startOfDay = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
const daysAgo = (d: Date) => Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000);
export const clockTime = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
/** Chat list: "09:41", "Yesterday", "Mon", "12 Nov". */
export function listTime(at: number): string {
  const d = new Date(at);
  const days = daysAgo(d);
  if (days <= 0) return clockTime(at);
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(days > 330 ? { year: "2-digit" } : {}) });
}
export function dayLabel(at: number): string {
  const d = new Date(at);
  const days = daysAgo(d);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", ...(days > 330 ? { year: "numeric" } : {}) });
}
export function lastSeen(at: number): string {
  const days = daysAgo(new Date(at));
  return `Last seen ${days <= 0 ? "today at" : days === 1 ? "yesterday at" : listTime(at)}${days <= 1 ? ` ${clockTime(at)}` : ""}`;
}
export const mmss = (s: number): string => {
  const t = Math.max(0, Math.round(s));
  const m = `${Math.floor((t % 3600) / 60)}`;
  return t >= 3600 ? `${Math.floor(t / 3600)}:${m.padStart(2, "0")}:${`${t % 60}`.padStart(2, "0")}` : `${m}:${`${t % 60}`.padStart(2, "0")}`;
};
export const fileSize = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ── Dialogs ──

/** Escape closes it, Tab stays inside it, and the focus goes back where it was. */
function useDialog(onClose: () => void): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current!;
    const items = () => [...box.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea,select,a[href],[tabindex="0"]')].filter((e) => e.offsetParent !== null);
    if (!box.contains(document.activeElement)) (box.querySelector<HTMLElement>("[autofocus],input,textarea") ?? box).focus();
    const key = (e: KeyboardEvent) => {
      const all = document.querySelectorAll('[data-dialog="1"]');
      if (all[all.length - 1] !== box) return; // only the top one
      if (e.key === "Escape") {
        e.stopPropagation();
        close.current();
      }
      if (e.key !== "Tab") return;
      const list = items();
      const i = list.indexOf(document.activeElement as HTMLElement);
      if (list.length === 0) return;
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        list[list.length - 1]!.focus();
      } else if (!e.shiftKey && i === list.length - 1) {
        e.preventDefault();
        list[0]!.focus();
      }
    };
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("keydown", key, true);
      before?.focus?.();
    };
  }, []);
  return ref;
}
export function Modal({ title, children, actions, onClose, wide }: { title: string; children?: ReactNode; actions?: ReactNode; onClose: () => void; wide?: boolean }): JSX.Element {
  const ref = useDialog(onClose);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} data-dialog="1" tabIndex={-1} className={cx("modal", wide && "modal-wide")} role="dialog" aria-modal="true" aria-label={title}>
        <h3>{title}</h3>
        {children}
        {actions ? <div className="modal-actions">{actions}</div> : null}
      </div>
    </div>
  );
}
export function Panel({ title, onClose, onBack, children, action }: { title: string; onClose: () => void; onBack?: (() => void) | undefined; children: ReactNode; action?: ReactNode }): JSX.Element {
  const ref = useDialog(onBack ?? onClose);
  return (
    <div className="panel-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} data-dialog="1" tabIndex={-1} className="panel" role="dialog" aria-modal="true" aria-label={title}>
        <div className="pn-head">
          <button type="button" className="pn-back" onClick={onBack ?? onClose} aria-label="Back">
            <Icon name="chevronBack" size={20} />
          </button>
          <div className="pn-title" style={{ flex: 1 }}>{title}</div>
          {action}
        </div>
        <div className="pn-scroll scrollbar">{children}</div>
      </div>
    </div>
  );
}

type Ask = { title: string; text: ReactNode; ok: string; danger?: boolean; run: () => Promise<unknown> | unknown };
type Tools = { toast: (text: string) => void; ask: (a: Ask) => void };
const Ctx = createContext<Tools>({ toast: () => undefined, ask: () => undefined });
export const useTools = (): Tools => useContext(Ctx);
export function ToolsProvider({ children }: { children: ReactNode }): JSX.Element {
  const [text, setText] = useState("");
  const [on, setOn] = useState(false);
  const [q, setQ] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const timer = useRef(0);
  const toast = useCallback((t: string) => {
    setText(t);
    setOn(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOn(false), 3500);
  }, []);
  const [tools] = useState<Tools>(() => ({ toast, ask: (a) => setQ(a) }));
  const run = async () => {
    if (!q || busy) return;
    setBusy(true);
    try {
      await q.run();
      setQ(null);
    } catch (e) {
      toast(problemText(e));
      setQ(null);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Ctx.Provider value={tools}>
      {children}
      {q ? (
        <Modal
          title={q.title}
          onClose={() => !busy && setQ(null)}
          actions={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setQ(null)} disabled={busy}>Cancel</button>
              <button type="button" className={cx("btn", q.danger ? "btn-danger" : "btn-primary")} onClick={run} disabled={busy}>{busy ? "Please wait…" : q.ok}</button>
            </>
          }
        >
          <div className="modal-text">{q.text}</div>
        </Modal>
      ) : null}
      <div className={cx("toast", on && "show")} role="status" aria-live="polite">{text}</div>
    </Ctx.Provider>
  );
}

const PROBLEMS: Record<string, string> = {
  GROUP_FULL: "A group can have up to 70 people.",
  ACCOUNT_RESTRICTED: "Your account is restricted. You can't do this right now.",
  NOT_ADMIN: "Only admins can do this.",
  OWNER_PROTECTED: "The owner of the group can't be changed.",
  RATE_LIMITED: "That was a lot at once. Please wait a moment.",
  NO_MEMBERS: "Choose at least one person.",
  NO_GROUP_KEY: "The group's key has not arrived yet. Try again in a moment.",
};
export function problemText(e: unknown): string {
  const x = e as { code?: string; status?: number; body?: { message?: string } } | null;
  if (x?.code && PROBLEMS[x.code]) return PROBLEMS[x.code]!;
  if (x?.status === 429) return x.body?.message ?? PROBLEMS.RATE_LIMITED!;
  if (x?.status === undefined || x.status === 0) return "No connection. Please try again.";
  return "That didn't work. Please try again.";
}

export type MenuItem = { icon: IconName; label: string; danger?: boolean; run: () => void } | null | false;
export function Menu({ items, label, className, icon = "menu" }: { items: MenuItem[]; label: string; className?: string; icon?: IconName }): JSX.Element {
  const [open, setOpen] = useState<"up" | "down" | null>(null);
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: Event) => (e.type === "keydown" ? (e as KeyboardEvent).key === "Escape" && setOpen(null) : !ref.current?.contains(e.target as Node) && setOpen(null));
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", off);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", off);
    };
  }, [open]);
  const list = items.filter((i): i is Exclude<MenuItem, null | false> => !!i);
  return (
    <span className="menu-wrap" ref={ref}>
      <button
        type="button"
        className={className ?? "icon-btn"}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={(e) => setOpen(open ? null : e.currentTarget.getBoundingClientRect().bottom > window.innerHeight - 60 - list.length * 38 ? "up" : "down")}
      >
        <Icon name={icon} size={17} />
      </button>
      {open ? (
        <span className={cx("menu", open === "up" && "menu-up")} role="menu">
          {list.map((i) => (
            <button key={i.label} type="button" role="menuitem" className={cx("menu-item", i.danger && "danger")} onClick={() => (setOpen(null), i.run())}>
              <Icon name={i.icon} size={16} /> {i.label}
            </button>
          ))}
        </span>
      ) : null}
    </span>
  );
}
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }): JSX.Element {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={cx("switch", on && "on")} onClick={() => onChange(!on)} />;
}
