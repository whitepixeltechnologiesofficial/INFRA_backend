"use client";
/** Slide-over panels: new chat, new group, contact, group, settings, blocked people, report. */
import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from "react";
import { APP_NAME } from "@wpt/shared";
import { GROUP_CAP, reportEvidence, type Account, type ChatWithMessages } from "@wpt/messaging";
import { apiPost, endSession } from "../lib/api-client";
import { useApp, useChats, useLive } from "../lib/client";
import { squarePhoto } from "../lib/media";
import { askNotifications, disablePush, notifyState, type NotifyState } from "../lib/notify";
import { Icon, type IconName } from "./icons";
import { ChatAvatar } from "./message";
import { Avatar, Menu, Modal, Panel, Switch, cx, lastSeen, problemText, useTools } from "./ui";

export type Contact = { userId: string; name: string };
export type BlockedPerson = { blockedPhoneHash: string; userId: string | null; name: string | null };
type Close = { onClose: () => void };

function useContacts(): { list: Contact[] | null; failed: boolean; again: () => void } {
  const [list, setList] = useState<Contact[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setFailed(false);
    apiPost<{ contacts: Contact[] }>("/contacts/synced").then((r) => live && setList(r.contacts.map((c) => ({ ...c, name: c.name || `${APP_NAME} user` })))).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [n]);
  return { list, failed, again: () => setN((x) => x + 1) };
}

/** People to choose from: contacts synced by the phone. The browser never asks for contacts itself, and cannot invite. */
function PeopleList({ picked, onPick, skip = [], top }: { picked?: Set<string>; onPick: (c: Contact) => void; skip?: string[]; top?: ReactNode }): JSX.Element {
  const { list, failed, again } = useContacts();
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();
  const people = (list ?? []).filter((c) => !skip.includes(c.userId));
  const shown = people.filter((c) => c.name.toLowerCase().includes(query));
  return (
    <>
      <div className="pn-search"><input type="search" placeholder="Search your contacts" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your contacts" autoFocus /></div>
      {top}
      <div className="sg-label">On {APP_NAME}</div>
      {failed ? <div className="empty">Couldn&apos;t load your contacts. <button type="button" className="btn btn-ghost btn-sm" onClick={again}>Try again</button></div> :
        !list ? <div className="empty">Loading your contacts…</div> :
        people.length === 0 ? <div className="empty">None of the contacts from your phone are on {APP_NAME} yet.</div> :
        shown.length === 0 ? (
          <div className="not-on"><b>&ldquo;{q.trim()}&rdquo;</b><p>{/^[+\d][\d\s-]{3,}$/.test(q.trim()) ? "Search by name here. To write to a new number, save it on your phone first. Invites also go out from the phone." : "No contact with that name."}</p></div>
        ) : shown.map((c) => (
          <button key={c.userId} type="button" className="nc-row" onClick={() => onPick(c)} aria-pressed={picked ? picked.has(c.userId) : undefined}>
            <Avatar seed={c.userId} name={c.name} size={36} />
            <span className="nc-body"><b>{c.name}</b></span>
            {picked ? <span className={cx("tick", picked.has(c.userId) && "on")}>{picked.has(c.userId) ? <Icon name="check" size={13} /> : null}</span> : null}
          </button>
        ))}
    </>
  );
}

export function NewChatPanel({ onClose, onStart, onGroup }: Close & { onStart: (c: Contact) => void; onGroup: () => void }): JSX.Element {
  return (
    <Panel title="New chat" onClose={onClose}>
      <PeopleList onPick={onStart} top={<button type="button" className="nc-row" onClick={onGroup}><span className="dev-icon" style={{ borderRadius: 99, width: 36, height: 36 }}><Icon name="people" size={18} /></span><span className="nc-body"><b>New group</b></span></button>} />
      <div className="flag-note pad">These are the contacts your phone already synced. The browser does not ask for your contacts.</div>
    </Panel>
  );
}

export function NewGroupPanel({ onClose, onBack, onDone }: Close & { onBack: () => void; onDone: (id: string) => void }): JSX.Element {
  const { client } = useApp();
  const { toast } = useTools();
  const [picked, setPicked] = useState(new Map<string, Contact>());
  const [step, setStep] = useState<"people" | "name">("people");
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [busy, setBusy] = useState(false);
  const toggle = (c: Contact) => {
    const m = new Map(picked);
    if (!m.delete(c.userId)) {
      if (m.size >= GROUP_CAP - 1) return toast(`A group can have up to ${GROUP_CAP} people.`);
      m.set(c.userId, c);
    }
    setPicked(m);
  };
  const create = async () => {
    setBusy(true);
    try {
      const r = await client.createGroup(name, [...picked.keys()], about);
      if (r.skipped.length > 0) toast(`${r.skipped.length === 1 ? "One person" : `${r.skipped.length} people`} could not be added.`);
      onDone(r.groupId);
    } catch (e) {
      toast(problemText(e));
      setBusy(false);
    }
  };
  if (step === "people") {
    return (
      <Panel title="New group" onClose={onClose} onBack={onBack} action={<button type="button" className="btn btn-primary btn-sm" disabled={picked.size === 0} onClick={() => setStep("name")}>Next{picked.size ? ` (${picked.size})` : ""}</button>}>
        <PeopleList picked={new Set(picked.keys())} onPick={toggle} />
      </Panel>
    );
  }
  return (
    <Panel title="Name the group" onClose={onClose} onBack={() => setStep("people")}>
      <form className="pn-form" onSubmit={(e) => (e.preventDefault(), void create())}>
        <label>Group name<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} autoFocus /></label>
        <label>Description (optional)<textarea value={about} maxLength={500} rows={3} onChange={(e) => setAbout(e.target.value)} /></label>
        <p className="hint"><Icon name="lock" size={12} /> The name, picture and description are encrypted too.</p>
        <button className="btn btn-primary btn-block" disabled={!name.trim() || busy}>{busy ? "Creating…" : `Create group with ${picked.size + 1} people`}</button>
      </form>
    </Panel>
  );
}

function Row({ icon, label, hint, onClick, danger, end }: { icon: IconName; label: string; hint?: string; onClick?: () => void; danger?: boolean; end?: ReactNode }): JSX.Element {
  const inner = <><span className="sg-item-lead"><Icon name={icon} size={18} /><span>{label}{hint ? <small className="sg-hint">{hint}</small> : null}</span></span>{end ?? null}</>;
  return onClick ? <button type="button" className={cx("sg-item", danger && "danger")} onClick={onClick}>{inner}</button> : <div className="sg-item still">{inner}</div>;
}

const REASONS = [
  { id: "spam", label: "Spam" },
  { id: "harassment", label: "Harassment" },
  { id: "inappropriate_content", label: "Inappropriate content" },
  { id: "other", label: "Something else" },
] as const;
export function ReportDialog({ chat, canBlock, onBlock, onClose }: Close & { chat: ChatWithMessages; canBlock: boolean; onBlock: () => Promise<void> }): JSX.Element {
  const { client } = useApp();
  const { toast } = useTools();
  const [category, setCategory] = useState<string>("");
  const [reason, setReason] = useState("");
  const [block, setBlock] = useState(canBlock);
  const [busy, setBusy] = useState(false);
  const evidence = useMemo(() => reportEvidence(chat, client.nameOf), [chat, client]);
  const send = async () => {
    setBusy(true);
    try {
      await apiPost("/reports/file", { ...(chat.kind === "group" ? { reportedGroupId: chat.id } : { reportedUserId: chat.id }), category, ...(reason.trim() ? { reason: reason.trim() } : {}), messages: evidence });
      if (block && canBlock) await onBlock();
      toast("Report sent. Thank you, we will look at it.");
      onClose();
    } catch (e) {
      toast(problemText(e));
      setBusy(false);
    }
  };
  return (
    <Modal title={`Report ${chat.name}?`} onClose={onClose} actions={<><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="button" className="btn btn-danger" disabled={!category || busy} onClick={() => void send()}>{busy ? "Sending…" : "Send report"}</button></>}>
      <div role="radiogroup" aria-label="Reason">
        {REASONS.map((r) => <label key={r.id} className="radio-row"><input type="radio" name="reason" checked={category === r.id} onChange={() => setCategory(r.id)} /> {r.label}</label>)}
      </div>
      <textarea className="rp-text" rows={2} maxLength={500} placeholder="Add details (optional)" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Details" />
      {canBlock ? <label className="radio-row"><input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} /> Also block this person</label> : null}
      <p className="hint">{evidence.length > 0 ? `The last ${evidence.length} ${evidence.length === 1 ? "message" : "messages"} of this chat (7 days at most) will be sent to our team so they can judge it. They are deleted after 30 days.` : "There are no recent messages to send along."} The other side is not told.</p>
    </Modal>
  );
}

export function ContactPanel({ chat, blocked, onClose, onBlock, onUnblock, onReport }: Close & { chat: ChatWithMessages; blocked: boolean; onBlock: () => void; onUnblock: () => void; onReport: () => void }): JSX.Element {
  const { client, calls } = useApp();
  const { toast } = useTools();
  const p = useLive().presenceOf(chat.id);
  const [code, setCode] = useState<string | null>(null);
  const showCode = () => void client.securityCode(chat.id).then((r) => setCode(r.code), (e) => toast((e as { code?: string }).code === "NO_DEVICE" ? `${chat.name} is logged out everywhere right now.` : problemText(e)));
  if (code) {
    return (
      <Panel title="Security code" onClose={onClose} onBack={() => setCode(null)}>
        <div className="gi-card">
          <p className="gi-about">Compare these numbers with the ones on {chat.name}&rsquo;s screen, in person or in a call. If they are the same, nobody else can read this chat.</p>
          <div className="code-grid" data-testid="security-code">{code.match(/\d{5}/g)!.map((g, i) => <span key={i}>{g}</span>)}</div>
          <p className="gi-sub">{chat.verified ? "You compared this code. You will be told if it changes." : "The code changes when either of you uses a new phone or browser."}</p>
          <button type="button" className={`btn ${chat.verified ? "btn-secondary" : "btn-primary"}`} onClick={() => void client.setVerified(chat.id, !chat.verified).catch((e) => toast(problemText(e)))}>{chat.verified ? "Remove the mark" : "The numbers are the same"}</button>
        </div>
      </Panel>
    );
  }
  return (
    <Panel title="Contact info" onClose={onClose}>
      <div className="gi-card">
        <span className="gi-pic"><Avatar seed={chat.id} name={chat.name} photo={chat.photo} size={92} /></span>
        <div className="gi-name">{chat.name}</div>
        <div className="gi-sub">{chat.gone ? "Account deleted" : p?.online ? "Online" : p?.lastSeenAt ? lastSeen(p.lastSeenAt) : ""}</div>
        {chat.about ? <p className="gi-about">{chat.about}</p> : null}
        {!chat.gone && !blocked ? (
          <div className="gi-btns">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => (onClose(), void calls.start(chat.id, false))}><Icon name="call" size={16} /> Voice</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => (onClose(), void calls.start(chat.id, true))}><Icon name="video" size={16} /> Video</button>
          </div>
        ) : null}
      </div>
      <Row icon="notificationsOff" label="Mute" hint="No sound or notification for this chat" end={<Switch label="Mute" on={!!chat.muted} onChange={(v) => void client.setMuted(chat.id, v).catch((e) => toast(problemText(e)))} />} />
      <Row icon="lock" label="End-to-end encrypted" hint={chat.verified ? "Security code compared" : "Only the two of you can read messages and hear calls. Tap to compare the security code."} {...(chat.gone ? {} : { onClick: showCode })} />
      {!chat.gone ? <Row icon="ban" label={blocked ? "Unblock" : "Block"} danger={!blocked} onClick={blocked ? onUnblock : onBlock} /> : null}
      {!chat.gone ? <Row icon="flag" label="Report" danger onClick={onReport} /> : null}
    </Panel>
  );
}

export function GroupPanel({ chat, onClose, onReport, onOpenChat }: Close & { chat: ChatWithMessages; onReport: () => void; onOpenChat: (id: string) => void }): JSX.Element {
  const { client } = useApp();
  const { toast, ask } = useTools();
  const g = chat.group!;
  const me = g.members.find((m) => m.userId === client.selfId);
  const admin = !g.left && client.isAdmin(chat.id);
  const [edit, setEdit] = useState(false);
  const [adding, setAdding] = useState<Map<string, Contact> | null>(null);
  const [name, setName] = useState(chat.name);
  const [about, setAbout] = useState(g.description);
  const [busy, setBusy] = useState(false);
  const pic = useRef<HTMLInputElement | null>(null);
  const run = async (fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast(ok);
      return true;
    } catch (e) {
      toast(problemText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const leave = () =>
    ask({
      title: `Leave ${chat.name}?`, danger: true, ok: "Leave group",
      text: me?.role === "owner" && g.members.length > 1 ? "You are the owner. The longest-serving admin (or member) takes over. Your messages stay on the others' devices." : "You will not get new messages from this group. The others see that you left.",
      run: async () => {
        try {
          await client.leaveGroup(chat.id);
        } catch (e) {
          if ((e as { code?: string }).code !== "LAST_MEMBER") throw e;
          window.setTimeout(() => ask({ title: "You are the last one here", text: "Leaving closes this group for good.", ok: "Close group", danger: true, run: () => client.leaveGroup(chat.id, true) }), 50);
        }
      },
    });

  if (adding) {
    const add = async () => {
      if (await run(async () => {
        const r = await client.addMembers(chat.id, [...adding.keys()]);
        if (r.skipped.length > 0) toast(`${r.skipped.length === 1 ? "One person" : `${r.skipped.length} people`} could not be added.`);
      })) setAdding(null);
    };
    return (
      <Panel title="Add people" onClose={onClose} onBack={() => setAdding(null)} action={<button type="button" className="btn btn-primary btn-sm" disabled={adding.size === 0 || busy} onClick={() => void add()}>Add{adding.size ? ` (${adding.size})` : ""}</button>}>
        <PeopleList picked={new Set(adding.keys())} skip={g.members.map((m) => m.userId)} onPick={(c) => {
          const m = new Map(adding);
          if (!m.delete(c.userId)) {
            if (g.members.length + m.size >= GROUP_CAP) return toast(`A group can have up to ${GROUP_CAP} people.`);
            m.set(c.userId, c);
          }
          setAdding(m);
        }} />
        <div className="flag-note pad">New members see messages from now on, not older ones.</div>
      </Panel>
    );
  }
  const rank = { owner: 0, admin: 1, member: 2 };
  return (
    <Panel title="Group info" onClose={onClose} action={admin && !edit ? <button type="button" className="icon-btn" onClick={() => (setName(chat.name), setAbout(g.description), setEdit(true))} aria-label="Edit group"><Icon name="compose" size={18} /></button> : null}>
      <div className="gi-card">
        <span className="gi-pic">
          <ChatAvatar chat={chat} size={92} />
          {admin ? <button type="button" className="gi-cam" onClick={() => pic.current?.click()} disabled={busy} aria-label="Change the group picture"><Icon name="camera" size={16} /></button> : null}
          <input ref={pic} type="file" accept="image/*" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void run(async () => client.editGroup(chat.id, { icon: { bytes: (await squarePhoto(f, 480)).bytes, mime: "image/jpeg" } }), "Picture changed");
          }} />
        </span>
        {edit ? (
          <form className="pn-form" onSubmit={(e) => (e.preventDefault(), void run(() => client.editGroup(chat.id, { name, description: about }), "Saved").then((ok) => ok && setEdit(false)))}>
            <label>Group name<input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} autoFocus /></label>
            <label>Description<textarea value={about} maxLength={500} rows={3} onChange={(e) => setAbout(e.target.value)} /></label>
            <div className="gi-btns"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setEdit(false)}>Cancel</button><button className="btn btn-primary btn-sm" disabled={!name.trim() || busy}>{busy ? "Saving…" : "Save"}</button></div>
          </form>
        ) : (
          <>
            <div className="gi-name">{chat.name}</div>
            <div className="gi-sub">{g.left ? "You are no longer in this group" : `${g.members.length} of ${GROUP_CAP} members`}</div>
            {g.description ? <p className="gi-about">{g.description}</p> : null}
          </>
        )}
      </div>
      {!g.left ? (
        <>
          <Row icon="notificationsOff" label="Mute" end={<Switch label="Mute" on={!!chat.muted} onChange={(v) => void client.setMuted(chat.id, v).catch((e) => toast(problemText(e)))} />} />
          <Row icon="chatbubbles" label="Only admins can send" hint={admin ? "Everyone else can read" : "Admins can change this"} end={<Switch label="Only admins can send" disabled={!admin || busy} on={g.whoCanSend === "admins_only"} onChange={(v) => void run(() => client.setWhoCanSend(chat.id, v ? "admins_only" : "everyone"))} />} />
          <div className="sg-label">Members</div>
          {admin && g.members.length < GROUP_CAP ? <Row icon="personAdd" label="Add people" onClick={() => setAdding(new Map())} /> : null}
          {[...g.members].sort((a, b) => rank[a.role] - rank[b.role] || client.nameOf(a.userId).localeCompare(client.nameOf(b.userId))).map((m) => {
            const n = client.nameOf(m.userId);
            const self = m.userId === client.selfId;
            return (
              <div key={m.userId} className="gi-member">
                <Avatar seed={m.userId} name={self ? m.name || n : n} photo={client.store.chat(m.userId)?.photo} size={34} />
                <span className="gi-m-body"><b>{n}</b>{m.role !== "member" ? <span className="role-pill">{m.role}</span> : null}</span>
                {!self ? (
                  <Menu label={`Options for ${n}`} icon="ellipsis" items={[
                    { icon: "chatbubbles", label: "Message", run: () => onOpenChat(m.userId) },
                    admin && m.role === "member" && { icon: "shield", label: "Make admin", run: () => void run(() => client.setRole(chat.id, m.userId, "admin")) },
                    admin && m.role === "admin" && { icon: "person", label: "Remove as admin", run: () => void run(() => client.setRole(chat.id, m.userId, "member")) },
                    admin && m.role !== "owner" && { icon: "closeCircle", label: "Remove from group", danger: true, run: () => ask({ title: `Remove ${n}?`, text: "They will not see new messages. The group gets new keys.", ok: "Remove", danger: true, run: () => client.removeMember(chat.id, m.userId) }) },
                  ]} />
                ) : null}
              </div>
            );
          })}
          <div style={{ height: 12 }} />
          <Row icon="flag" label="Report group" danger onClick={onReport} />
          <Row icon="exit" label="Leave group" danger onClick={leave} />
        </>
      ) : null}
    </Panel>
  );
}

/** Shown once the lawyer-approved texts are online (the project's own draft says not to link it before). */
const LEGAL = ([["Terms", process.env.NEXT_PUBLIC_TERMS_URL], ["Privacy", process.env.NEXT_PUBLIC_PRIVACY_URL]] as const).filter((x): x is readonly ["Terms" | "Privacy", string] => /^https:\/\//.test(x[1] ?? ""));

export type Theme = "system" | "light" | "dark";
export function applyTheme(t: Theme): void {
  document.body.dataset.theme = t === "system" ? (window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark") : t;
}
export const loadTheme = (): Theme => {
  try {
    return (window.localStorage.getItem("sealine.theme") as Theme) || "system";
  } catch {
    return "system";
  }
};

function EditProfile({ account, onClose }: Close & { account: Account }): JSX.Element {
  const { setAccount } = useApp();
  const { toast } = useTools();
  const [name, setName] = useState(account.name);
  const [about, setAbout] = useState(account.about);
  const [photo, setPhoto] = useState(account.photo);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      await apiPost("/profile/update", { name: name.trim(), about: about.trim(), ...(photo !== account.photo ? { photo: photo ?? "" } : {}) });
      setAccount({ ...account, name: name.trim(), about: about.trim(), photo });
      toast("Profile saved");
      onClose();
    } catch (e) {
      toast(problemText(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Edit profile" onClose={onClose} actions={<><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={() => void save()} disabled={!name.trim() || !about.trim() || busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="pn-form">
        <div className="ep-photo">
          <Avatar seed={account.userId} name={name || "?"} photo={photo} size={72} />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => file.current?.click()}>Change photo</button>
          {photo ? <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPhoto(null)}>Remove</button> : null}
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) squarePhoto(f).then((p) => setPhoto(p.dataUri)).catch(() => toast("That picture could not be opened"));
          }} />
        </div>
        <label>Name<input value={name} maxLength={50} onChange={(e) => setName(e.target.value)} /></label>
        <label>About<input value={about} maxLength={140} onChange={(e) => setAbout(e.target.value)} /></label>
      </div>
    </Modal>
  );
}

export function SettingsPanel({ onClose, onBlocked, onLogOut }: Close & { onBlocked: () => void; onLogOut: () => void }): JSX.Element {
  const { account, setAccount, session } = useApp();
  const { toast } = useTools();
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [notes, setNotes] = useState<NotifyState>(notifyState);
  const [edit, setEdit] = useState(false);
  const change = async (patch: { presenceVisible?: boolean; notificationsEnabled?: boolean }) => {
    if (!account) return;
    setAccount({ ...account, ...patch });
    try {
      await apiPost("/account/settings", patch);
    } catch (e) {
      setAccount(account);
      toast(problemText(e));
    }
  };
  const pickTheme = (t: Theme) => {
    setTheme(t);
    applyTheme(t);
    try {
      window.localStorage.setItem("sealine.theme", t);
    } catch {
      /* only for this visit */
    }
  };
  const me = account?.devices.find((d) => d.current || d.id === session.deviceId);
  return (
    <Panel title="Settings" onClose={onClose}>
      <button type="button" className="st-profile st-btn" onClick={() => account && setEdit(true)}>
        <Avatar seed={session.userId} name={account?.name ?? "You"} photo={account?.photo} size={54} />
        <span className="st-who" style={{ flex: 1 }}><b>{account?.name ?? "…"}</b><small style={{ textTransform: "none" }}>{account?.about}</small></span>
        <Icon name="compose" size={17} />
      </button>
      <Row icon="phone" label={account?.phoneNumber ?? "…"} hint="Change your number on your phone" />
      <div className="sg-label">Look</div>
      <div className="seg-row" role="group" aria-label="Theme">
        {(["system", "light", "dark"] as const).map((t) => <button key={t} type="button" className="seg" aria-pressed={theme === t} onClick={() => pickTheme(t)}>{t === "system" ? "System" : t === "light" ? "Light" : "Dark"}</button>)}
      </div>
      <div className="sg-label">Notifications</div>
      <Row icon="bell" label="In this browser" hint={notes === "blocked" ? "Blocked. Allow it in your browser's site settings." : notes === "unsupported" ? "This browser can't show them" : "Shows who wrote, never what"} end={notes === "off" ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => void askNotifications().then(setNotes)}>Turn on</button> : <span className="sg-state">{notes === "on" ? "On" : "Off"}</span>} />
      <Row icon="notificationsOff" label="All devices" hint="Off = no notification on your phone either" end={<Switch label="Notifications on all devices" on={account?.notificationsEnabled ?? true} disabled={!account} onChange={(v) => void change({ notificationsEnabled: v })} />} />
      <div className="sg-label">Privacy</div>
      <Row icon="time" label="Show when I'm online" hint="If off, you can't see others' status either" end={<Switch label="Show when I'm online" on={account?.presenceVisible ?? true} disabled={!account} onChange={(v) => void change({ presenceVisible: v })} />} />
      <Row icon="ban" label="Blocked people" onClick={onBlocked} end={<Icon name="chevronForward" size={16} />} />
      <div className="sg-label">This browser</div>
      <Row icon="desktop" label="Linked" hint={me ? `Since ${new Date(me.linkedAt).toLocaleDateString([], { day: "numeric", month: "long", year: "numeric" })}. Your phone can unlink it any time.` : "Your phone can unlink it any time."} />
      <button type="button" className="btn-logoff pad-x" onClick={onLogOut}>Log out of this browser</button>
      <div className="sg-ver">{APP_NAME} Web {process.env.NEXT_PUBLIC_APP_VERSION ?? "1.0.0"}{LEGAL.map(([t, url]) => <span key={t}> · <a href={url} target="_blank" rel="noopener noreferrer">{t}</a></span>)}</div>
      {edit && account ? <EditProfile account={account} onClose={() => setEdit(false)} /> : null}
    </Panel>
  );
}

export function BlockedPanel({ list, onClose, onBack, onUnblock }: Close & { list: BlockedPerson[]; onBack: () => void; onUnblock: (b: BlockedPerson) => void }): JSX.Element {
  return (
    <Panel title="Blocked people" onClose={onClose} onBack={onBack}>
      {list.length === 0 ? <div className="empty">You have not blocked anyone.</div> : list.map((b) => (
        <div key={b.blockedPhoneHash} className="gi-member"><Avatar seed={b.userId ?? b.blockedPhoneHash} name={b.name ?? "?"} size={34} /><span className="gi-m-body"><b>{b.name ?? "Unknown number"}</b></span><button type="button" className="btn btn-secondary btn-sm" onClick={() => onUnblock(b)}>Unblock</button></div>
      ))}
      <div className="flag-note pad">Blocked people can&apos;t write to you or call you, and you can&apos;t write to them. They are not told.</div>
    </Panel>
  );
}

export async function logOut(client: { wipe(): Promise<void> }): Promise<void> {
  await disablePush();
  await apiPost("/linking/logoff").catch(() => undefined); // offline: this browser forgets everything anyway
  await client.wipe().catch(() => undefined);
  endSession();
}
export { useChats };
