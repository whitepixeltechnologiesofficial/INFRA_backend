"use client";
/** The app after linking: bar, chat list, conversation, panels and calls. */
import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import { APP_NAME } from "@wpt/shared";
import { sortedChats, type ChatWithMessages } from "@wpt/messaging";
import { apiPost } from "../lib/api-client";
import { useApp, useChats, useLive } from "../lib/client";
import { askNotifications, enablePush, notifyState } from "../lib/notify";
import { CallOverlay } from "./call-overlay";
import { Icon } from "./icons";
import { ChatAvatar, shortPreview } from "./message";
import { BlockedPanel, ContactPanel, GroupPanel, NewChatPanel, NewGroupPanel, ReportDialog, SettingsPanel, logOut, type BlockedPerson } from "./panels";
import { Seal } from "./seal";
import { Thread } from "./thread";
import { Avatar, StatusIcon, cx, listTime, problemText, useTools } from "./ui";

type PanelName = "newchat" | "newgroup" | "info" | "settings" | "blocked" | null;

function ChatRow({ chat, active, onOpen }: { chat: ChatWithMessages; active: boolean; onOpen: () => void }): JSX.Element {
  const live = useLive();
  const last = chat.messages[chat.messages.length - 1];
  const typing = live.typingIn(chat.id);
  const who = chat.kind === "group" && last && last.kind !== "system" && last.senderUserId ? `${live.nameOf(last.senderUserId)}: ` : "";
  return (
    <button type="button" className={cx("ch-row", active && "ch-active", chat.unread > 0 && "has-unread")} aria-current={active ? "true" : undefined} onClick={onOpen} data-testid="chat-row">
      <span className={cx("ch-avatar-wrap", live.presenceOf(chat.id)?.online && "on")}><ChatAvatar chat={chat} size={42} /></span>
      <span className="ch-body">
        <span className="ch-top"><span className="ch-name">{chat.name}</span><span className="ch-time">{listTime(last ? last.at : chat.updatedAt)}</span></span>
        <span className="ch-preview">
          {typing.length > 0 ? <span className="th-typing">{chat.kind === "group" ? `${live.nameOf(typing[0]!)} is typing…` : "typing…"}</span> : (
            <>
              {last?.mine && last.status && !last.deleted ? <span className="ch-st"><StatusIcon status={last.status} /></span> : null}
              {last ? who + shortPreview(last, live.nameOf) : "No messages yet"}
            </>
          )}
        </span>
      </span>
      <span className="ch-end">
        {chat.muted ? <Icon name="notificationsOff" size={13} title="Muted" /> : null}
        {chat.unread > 0 ? <span className="ch-badge">{chat.unread > 99 ? "99+" : chat.unread}<span className="sr-only"> unread</span></span> : null}
      </span>
    </button>
  );
}

export function ChatApp(): JSX.Element {
  const { client, account, session } = useApp();
  const { toast, ask } = useTools();
  const state = useChats();
  const live = useLive();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [panel, setPanel] = useState<PanelName>(null);
  const [reporting, setReporting] = useState(false);
  const [blocked, setBlocked] = useState<BlockedPerson[]>([]);
  const [hideNote, setHideNote] = useState(true);

  const loadBlocked = useCallback(async () => setBlocked((await apiPost<{ blocked: BlockedPerson[] }>("/blocks/list")).blocked), []);
  useEffect(() => {
    void loadBlocked().catch(() => undefined);
    void enablePush().catch(() => undefined);
    setHideNote(notifyState() !== "off");
    const go = (id: unknown) => typeof id === "string" && client.store.chat(id) && setActiveId(id);
    const a = (e: Event) => go((e as CustomEvent).detail);
    const b = (e: MessageEvent) => go((e.data as { openChat?: unknown } | null)?.openChat);
    window.addEventListener("open-chat", a);
    navigator.serviceWorker?.addEventListener("message", b);
    return () => {
      window.removeEventListener("open-chat", a);
      navigator.serviceWorker?.removeEventListener("message", b);
    };
  }, [client, loadBlocked]);

  const chats = useMemo(() => sortedChats(state), [state]);
  const q = search.trim().toLowerCase();
  const shown = q ? chats.filter((c) => c.name.toLowerCase().includes(q)) : chats;
  const active = activeId ? state.chats[activeId] ?? null : null;
  const unread = chats.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
  useEffect(() => {
    document.title = unread > 0 ? `(${unread}) ${APP_NAME}` : `${APP_NAME} Web`;
  }, [unread]);

  const openWith = (userId: string, name?: string) => {
    client.openDirect(userId, name);
    setPanel(null);
    setActiveId(userId);
  };
  const isBlocked = !!active && active.kind === "direct" && blocked.some((b) => b.userId === active.id);
  const doBlock = async (userId: string) => {
    await apiPost("/blocks/block", { userId });
    await loadBlocked();
  };
  const askBlock = () => active && ask({ title: `Block ${active.name}?`, text: "You can't write to or call each other any more. They are not told.", ok: "Block", danger: true, run: () => doBlock(active.id) });
  const unblock = (b: { userId?: string | null; blockedPhoneHash?: string }) =>
    void apiPost("/blocks/unblock", b.userId ? { userId: b.userId } : { blockedPhoneHash: b.blockedPhoneHash }).then(loadBlocked).then(() => toast("Unblocked")).catch((e) => toast(problemText(e)));
  const askLogOut = () => ask({ title: "Log out of this browser?", text: "Your phone stays logged in. Chats, files and keys on this browser are deleted. To use it again, scan the code with your phone.", ok: "Log out", danger: true, run: () => logOut(client) });

  return (
    <div className="chat-shell">
      <nav className="rail" aria-label="Main">
        <div className="rail-mark"><Seal /></div>
        <button type="button" className="rail-link is-on" title="Chats" aria-label="Chats" aria-current="page"><Icon name="chatbubbles" size={20} />{unread > 0 ? <span className="rail-badge" /> : null}</button>
        <button type="button" className="rail-link" title="New group" aria-label="New group" onClick={() => setPanel("newgroup")}><Icon name="people" size={20} /></button>
        <div className="rail-spacer" />
        <button type="button" className="rail-btn" title="Settings" aria-label="Settings" onClick={() => setPanel("settings")}><Icon name="settings" size={19} /></button>
        <button type="button" className="rail-pic" title="Your profile" aria-label="Your profile" onClick={() => setPanel("settings")}><Avatar seed={session.userId} name={account?.name ?? "You"} photo={account?.photo} size={34} /></button>
      </nav>
      <aside className="sidebar" aria-label="Chats">
        <div className="sb-head">
          <div className="sb-head-text"><div className="sb-list-title">Chats</div></div>
          <div className="sb-actions">
            <button type="button" className="sb-action" onClick={() => setPanel("newchat")} aria-label="New chat" title="New chat"><Icon name="compose" size={18} /></button>
            <button type="button" className="sb-action only-small" onClick={() => setPanel("settings")} aria-label="Settings" title="Settings"><Icon name="settings" size={18} /></button>
          </div>
        </div>
        <div className="sb-search-wrap">
          <input className="sb-search" type="search" placeholder="Search chats" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search chats" />
          <Icon name="search" size={16} className="sb-search-icon" />
        </div>
        {account && (account.accountStatus === "restricted" || account.accountStatus === "warned") ? (
          <div className="sb-notice warn" role="status"><Icon name="alert" size={17} /><span>{account.accountStatus === "restricted" ? "Your account is restricted after a report. You can't start new chats or groups for now." : "Your account got a warning after a report. Please follow the Terms of Service."}</span></div>
        ) : null}
        {!hideNote ? (
          <div className="sb-notice"><Icon name="bell" size={17} /><span>Get told about new messages and calls. <button type="button" onClick={() => void askNotifications().then(() => setHideNote(true))}>Turn on</button></span><button type="button" onClick={() => setHideNote(true)} aria-label="Not now"><Icon name="close" size={15} /></button></div>
        ) : null}
        <div className="sb-list scrollbar">
          {chats.length === 0 ? (
            <div className="sb-empty"><Seal /><b>No chats yet</b><p className="sb-empty-copy">Write to someone from your contacts.</p><button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanel("newchat")}><Icon name="personAdd" size={16} /> New chat</button></div>
          ) : shown.length === 0 ? <div className="empty">No chats match &ldquo;{search.trim()}&rdquo;.</div> : (
            shown.map((c) => <ChatRow key={c.id} chat={c} active={c.id === activeId} onOpen={() => setActiveId(c.id)} />)
          )}
        </div>
        {!live.connected ? <div className="sb-off" role="status">Connecting…</div> : null}
      </aside>
      <main className={cx("thread", !!active && "thread-active")}>
        {active ? (
          <Thread key={active.id} chat={active} blocked={isBlocked} onBack={() => setActiveId(null)} onInfo={() => setPanel("info")} onUnblock={() => unblock({ userId: active.id })} />
        ) : (
          <div className="th-empty"><Seal /><b>Choose a chat</b><p className="th-empty-copy">or start a new one. Messages and calls are end-to-end encrypted, so <b>{APP_NAME} can&apos;t read or hear them</b>.</p><button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanel("newchat")}><Icon name="personAdd" size={16} /> New chat</button></div>
        )}
      </main>
      {panel === "newchat" ? <NewChatPanel onClose={() => setPanel(null)} onStart={(c) => openWith(c.userId, c.name)} onGroup={() => setPanel("newgroup")} /> : null}
      {panel === "newgroup" ? <NewGroupPanel onClose={() => setPanel(null)} onBack={() => setPanel("newchat")} onDone={(id) => (setPanel(null), setActiveId(id))} /> : null}
      {panel === "settings" ? <SettingsPanel onClose={() => setPanel(null)} onBlocked={() => setPanel("blocked")} onLogOut={askLogOut} /> : null}
      {panel === "blocked" ? <BlockedPanel list={blocked} onClose={() => setPanel(null)} onBack={() => setPanel("settings")} onUnblock={unblock} /> : null}
      {panel === "info" && active?.kind === "direct" ? <ContactPanel chat={active} blocked={isBlocked} onClose={() => setPanel(null)} onBlock={askBlock} onUnblock={() => unblock({ userId: active.id })} onReport={() => setReporting(true)} /> : null}
      {panel === "info" && active?.kind === "group" ? <GroupPanel chat={active} onClose={() => setPanel(null)} onReport={() => setReporting(true)} onOpenChat={(id) => openWith(id)} /> : null}
      {reporting && active ? <ReportDialog chat={active} canBlock={active.kind === "direct" && !isBlocked} onBlock={() => doBlock(active.id)} onClose={() => setReporting(false)} /> : null}
      <CallOverlay />
    </div>
  );
}
