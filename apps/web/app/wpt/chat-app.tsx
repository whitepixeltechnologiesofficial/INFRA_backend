"use client";
// S4-B5 — Sealine Web, linked (Phase 5 prototype layout):
// rail (left) · chat list (middle) · open conversation (right)
//
// Chat list rules (PRD §6):
// 6.1 empty state -> button to New Chat
// 6.2 newest first; tap a row to open it
// 6.3 unread badge clears when the chat is opened
// 6.4 status icon of MY last message, display only
// 6.5 search filters by contact name only, never inside messages
//
// Chats live only in this browser (lib/chat-store.ts). The New Chat panel
// lists the contacts synced from the phone (new-chat-panel.tsx).
// S4-B6: lib/messaging.ts sends and receives; thread.tsx is the conversation.
import { useEffect, useMemo, useState, type JSX } from "react";
import { apiPost, endSession } from "../lib/api-client";
import { clearUnread, ensureChat, openChatStore, sortedChats, useChats, type Chat }
from "../lib/chat-store";
import { startMessaging } from "../lib/messaging";
import type { WebSession } from "../lib/web-session";
import { Icon } from "./icons";
import { NewChatPanel, type SyncedContact } from "./new-chat-panel";
import { Seal } from "./seal";
import { Thread } from "./thread";
import { Avatar, StatusIcon, cx, initials, listTime } from "./ui";
function ChatRow({ chat, active, onOpen }: { chat: Chat; active: boolean; onOpen:
() => void }): JSX.Element {
const last = chat.messages[chat.messages.length - 1];
const unread = chat.unread > 0;
return (
<button
type="button"
className={cx("ch-row", active && "ch-active", unread && "has-unread")}
aria-current={active ? "true" : undefined}
onClick={onOpen}
data-testid="chat-row"
>
<span className="ch-avatar-wrap">
<Avatar seed={chat.partnerUserId} name={chat.name} size={42} />
</span>
<span className="ch-body">
<span className="ch-top">
<span className="ch-name">{chat.name}</span>
<span className="ch-time">{listTime(last ? last.time : chat.updatedAt)}
</span>
</span>
<span className="ch-preview">
{last && last.mine && last.status ? (
<span style={{ display: "inline-flex", verticalAlign: "-2px", marginRight: 5 }}>
<StatusIcon status={last.status} />
</span>
) : null}
{last ? last.text : "No messages yet"}
</span>
</span>
<span className="ch-end">
{unread ? (
<span className="ch-badge">
{chat.unread > 99 ? "99+" : chat.unread}
<span className="sr-only"> unread</span>
</span>
) : null}
</span>
</button>
);
}
export function ChatApp({ session }: { session: WebSession }): JSX.Element {
// Load this account's chats before the first render reads them.
useState(() => {
openChatStore(session.userId);
return true;
});
const chatState = useChats();
const [activeId, setActiveId] = useState<string | null>(null);
const [search, setSearch] = useState("");
const [panelOpen, setPanelOpen] = useState(false);
const [confirmLogout, setConfirmLogout] = useState(false);
const [loggingOut, setLoggingOut] = useState(false);
const [myName, setMyName] = useState("");
// S4-B6: receive messages, send the outbox, track message status.
useEffect(() => startMessaging(), []);
useEffect(() => {
apiPost<{ name?: string }>("/profile/get")
.then((p) => setMyName(typeof p.name === "string" ? p.name : ""))
.catch(() => undefined);
}, []);
const chats = useMemo(() => sortedChats(chatState), [chatState]);
const q = search.trim().toLowerCase();
const shown = q ? chats.filter((c) => c.name.toLowerCase().includes(q)) : chats;
const active = activeId ? chatState.chats[activeId] ?? null : null;
const openChat = (partnerUserId: string) => {
setActiveId(partnerUserId);
clearUnread(partnerUserId);
};
const startChat = (c: SyncedContact) => {
ensureChat(c.userId, c.name || "Sealine user");
setPanelOpen(false);
openChat(c.userId);
};
const logOut = async () => {
if (loggingOut) return;
setLoggingOut(true);
try {
await apiPost("/linking/logoff");
} catch {
 /* offline or already logged out: this browser forgets the session anyway */
} finally {
endSession();
}
};
return (
<div className="chat-shell">
<nav className="rail" aria-label="Main">
<div className="rail-mark">
<Seal />
</div>
<button type="button" className="rail-link is-on" title="Chats" aria-label="Chats" aria-current="page">
<Icon name="chatbubbles" size={20} />
</button>
<button type="button" className="rail-link" title="New chat" aria-label="New chat" onClick={() => setPanelOpen(true)}>
<Icon name="compose" size={20} />
</button>
<div className="rail-spacer" />
<button
type="button"
className="rail-btn"
title="Log out"
aria-label="Log out of this browser"
onClick={() => setConfirmLogout(true)}
>
<Icon name="logOut" size={19} />
</button>
<span className="rail-account" title={myName || "You"} aria-label="You">
{initials(myName || "You")}
</span>
</nav>
<aside className="sidebar" aria-label="Chats">
<div className="sb-brand">
<Seal />
<div>
<div className="wordmark">Sealine</div>
<div className="wordmark-sub">web · linked device</div>
</div>
</div>
<div className="sb-head">
<div className="sb-head-text">
<div className="sb-list-title">Chats</div>
</div>
<div className="sb-actions">
<button
type="button"
className="sb-action"
onClick={() => setPanelOpen(true)}
aria-label="New chat"
title="New chat"
aria-expanded={panelOpen}
>
<Icon name="compose" size={18} />
</button>
<button
type="button"
className="sb-action"
onClick={() => setConfirmLogout(true)}
aria-label="Log out of this browser"
title="Log out"
>
<Icon name="logOut" size={18} />
</button>
</div>
</div>
<div className="sb-search-wrap">
<input
className="sb-search"
type="search"
placeholder="Search chats"
value={search}
onChange={(e) => setSearch(e.target.value)}
aria-label="Search chats"
/>
<Icon name="search" size={16} className="sb-search-icon" />
</div>
<div className="sb-list scrollbar">
{chats.length === 0 ? (
<div className="sb-empty">
<Seal />
<b>No chats yet</b>
<p className="sb-empty-copy">Start a conversation with one of your
contacts.</p>
<button type="button" className="btn btn-secondary btn-sm" onClick=
{() => setPanelOpen(true)}>
<Icon name="personAdd" size={16} />
New chat
</button>
</div>
) : shown.length === 0 ? (
<div className="empty">No chats match &ldquo;{search.trim()}&rdquo;.
</div>
) : (
shown.map((c) => (
<ChatRow
key={c.partnerUserId}
chat={c}
active={c.partnerUserId === activeId}
onOpen={() => openChat(c.partnerUserId)}
/>
))
)}
</div>
<button type="button" className="fab" onClick={() => setPanelOpen(true)}
aria-label="Start a new chat" title="New chat">
<Icon name="compose" size={19} />
</button>
</aside>
<main className={cx("thread", !!active && "thread-active")}>
{active ? (
<Thread key={active.partnerUserId} chat={active} onBack={() =>
setActiveId(null)} />
) : (
<div className="th-empty">
<Seal />
<b>Select a chat</b>
<p className="th-empty-copy">
or start a new one — messages are end-to-end encrypted, so <b>Sealine
can&apos;t read them</b>.
</p>
<button type="button" className="btn btn-secondary btn-sm" onClick={() => setPanelOpen(true)}>
<Icon name="personAdd" size={16} />
New chat
</button>
</div>
)}
</main>
{panelOpen ? (
<div className="panel-backdrop" onClick={() => setPanelOpen(false)}>
<div className="panel" role="dialog" aria-label="New chat" onClick={(e) => e.stopPropagation()}>
<NewChatPanel onStart={startChat} onClose={() => setPanelOpen(false)}
/>
</div>
</div>
) : null}
{confirmLogout ? (
<div className="modal-backdrop" onClick={() => setConfirmLogout(false)}>
<div
className="modal"
role="dialog"
aria-modal="true"
aria-labelledby="logout-title"
onClick={(e) => e.stopPropagation()}
>
<h3 id="logout-title">Log out of this browser?</h3>
<p>Your phone stays logged in. The chats on this browser are removed.
</p>
<div className="modal-actions">
<button type="button" className="btn btn-ghost" onClick={() =>
setConfirmLogout(false)}>
Cancel
</button>
<button type="button" className="btn btn-danger" onClick={logOut}
disabled={loggingOut}>
{loggingOut ? "Logging out…" : "Log out"}
</button>
</div>
</div>
</div>
) : null}
</div>
);
}