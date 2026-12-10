"use client";
// S4-B5 — New Chat panel (Phase 5 prototype, panel "new chat").
//
// Design lock (Web):
// - The list is the contacts the PHONE already synced, matched on the server
// (POST /contacts/synced). Web never asks for a Contacts permission.
// - There is NO invite option on Web. A number that is not in the list shows
// a plain "not found" note and nothing to tap.
import { useEffect, useMemo, useState, type JSX } from "react";
import { apiPost, ApiError } from "../lib/api-client";
import { Icon } from "./icons";
import { Avatar } from "./ui";
export type SyncedContact = { userId: string; name: string };
type Load = { state: "loading" } | { state: "ready"; contacts: SyncedContact[] } |
{ state: "error" };
export function NewChatPanel({
onStart,
onClose,
}: {
onStart: (contact: SyncedContact) => void;
onClose: () => void;
}): JSX.Element {
const [load, setLoad] = useState<Load>({ state: "loading" });
const [q, setQ] = useState("");
const fetchContacts = () => {
setLoad({ state: "loading" });
apiPost<{ contacts: SyncedContact[] }>("/contacts/synced")
.then((r) => setLoad({ state: "ready", contacts: Array.isArray(r.contacts) ?
r.contacts : [] }))
.catch((err: unknown) => {
// A 401 here already sent the browser back to the QR screen.
if (err instanceof ApiError && err.status === 401) return;
setLoad({ state: "error" });
});
};
useEffect(fetchContacts, []);
const query = q.trim().toLowerCase();
const results = useMemo(() => {
if (load.state !== "ready") return [];
if (!query) return load.contacts;
return load.contacts.filter((c) => (c.name ||
"").toLowerCase().includes(query));
}, [load, query]);
const numberLike = /^[+\d][\d\s-]{3,}$/.test(q.trim());
return (
<>
<div className="pn-head">
<button type="button" className="pn-back" onClick={onClose} aria-label="Back">
<Icon name="chevronBack" size={20} />
</button>
<div className="pn-title">New chat</div>
</div>
<div className="pn-search">
<input
type="search"
placeholder="Search your contacts"
value={q}
onChange={(e) => setQ(e.target.value)}
aria-label="Search your contacts"
autoFocus
/>
</div>
<div className="pn-scroll scrollbar">
<div className="sg-label">Contacts on Sealine</div>
{load.state === "loading" ? (
<div className="empty" style={{ padding: "20px 4px" }}>
Loading your contacts…
</div>
) : load.state === "error" ? (
<div className="empty" style={{ padding: "20px 4px" }}>
Couldn&apos;t load your contacts.{" "}
<button type="button" className="btn btn-ghost btn-sm" onClick=
{fetchContacts}>
Try again
</button>
</div>
) : load.contacts.length === 0 ? (
<div className="empty" style={{ padding: "20px 4px" }}>
None of the contacts synced from your phone are on Sealine yet.
</div>
) : results.length === 0 ? (
<div className="not-on">
<b className="mono">&ldquo;{q.trim()}&rdquo;</b>
<p>
{numberLike
? "This number isn't in the contacts synced from your phone. Add it on your phone first."
: "No contact with that name."}
</p>
</div>
) : (
results.map((c) => (
<button type="button" key={c.userId} className="nc-row" onClick={() =>
onStart(c)}>
<Avatar seed={c.userId} name={c.name || "Sealine user"} size={36} />
<span className="nc-body">
<b>{c.name || "Sealine user"}</b>
</span>
</button>
))
)}
<div className="flag-note">
This list mirrors the contacts already synced from your phone —{" "}
<b>Web doesn&apos;t request its own Contacts permission.</b>
</div>
</div>
 </>
);
}