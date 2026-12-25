"use client";
/**
 * The open conversation, 1:1 or group.
 * Enter sends, Shift+Enter makes a new line. Files can be chosen, pasted or
 * dropped. Long conversations are drawn a page at a time.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from "react";
import { MAX_TEXT_LENGTH } from "@wpt/shared";
import { MEDIA_LIMITS, type ChatWithMessages, type Message } from "@wpt/messaging";
import { useApp, useLive } from "../lib/client";
import { pick, recordVoice, type Picked, type Recorder } from "../lib/media";
import { Icon } from "./icons";
import { ChatAvatar, MessageRow, shortPreview, useFileUrl, type MessageActions } from "./message";
import { Avatar, Menu, Modal, StatusIcon, clockTime, cx, dayLabel, fileSize, lastSeen, listTime, mmss, problemText, useTools } from "./ui";

const PAGE = 80;
const COUNTER_FROM = MAX_TEXT_LENGTH - 2000;
/** What was being typed, per chat, while the tab is open. */
const drafts = new Map<string, string>();

function Subtitle({ chat }: { chat: ChatWithMessages }): JSX.Element {
  const live = useLive();
  const typing = live.typingIn(chat.id);
  if (typing.length > 0) return <span className="th-typing">{chat.kind === "group" ? `${typing.map(live.nameOf).slice(0, 2).join(", ")} typing…` : "typing…"}</span>;
  if (chat.kind === "group") return <>{chat.group?.left ? "You are no longer in this group" : `${chat.group?.members.length ?? 0} members`}</>;
  if (chat.gone) return <>Account deleted</>;
  const p = live.presenceOf(chat.id);
  if (p?.online) return <><span className="dot-on" /> Online</>;
  if (p?.lastSeenAt) return <>{lastSeen(p.lastSeenAt)}</>;
  return <><Icon name="lock" size={12} /> End-to-end encrypted</>;
}

function SendPreview({ items, name, onSend, onClose }: { items: Picked[]; name: string; onSend: () => void; onClose: () => void }): JSX.Element {
  const urls = useMemo(() => items.map((i) => (i.kind === "image" || i.kind === "video" ? URL.createObjectURL(i.blob) : null)), [items]);
  useEffect(() => () => urls.forEach((u) => u && URL.revokeObjectURL(u)), [urls]);
  const big = items.find((i) => i.blob.size > MEDIA_LIMITS[i.kind]);
  return (
    <Modal
      title={`Send to ${name}`}
      wide
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={onSend} disabled={!!big} autoFocus>Send{items.length > 1 ? ` ${items.length}` : ""}</button>
        </>
      }
    >
      <div className="sp-list scrollbar">
        {items.map((i, n) => (
          <div key={n} className="sp-item">
            {i.kind === "image" ? <img src={urls[n]!} alt="Photo to send" /> : i.kind === "video" ? <video src={urls[n]!} controls playsInline /> : <div className="sp-file"><Icon name="file" size={22} /><span><b>{i.name}</b><small>{fileSize(i.blob.size)}</small></span></div>}
          </div>
        ))}
      </div>
      {big ? <p className="mn-err">{big.name ?? "This file"} is too big. The limit is {fileSize(MEDIA_LIMITS[big.kind])}.</p> : null}
    </Modal>
  );
}

function CameraShot({ onShot, onClose }: { onShot: (p: File) => void; onClose: () => void }): JSX.Element {
  const ref = useRef<HTMLVideoElement | null>(null);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    let s: MediaStream | null = null;
    let live = true;
    navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 } } }).then((x) => {
      if (!live) return x.getTracks().forEach((t) => t.stop());
      s = x;
      if (ref.current) ref.current.srcObject = x;
    }).catch(() => live && setBad(true));
    return () => {
      live = false;
      s?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const shoot = () => {
    const v = ref.current;
    if (!v?.videoWidth) return;
    const c = Object.assign(document.createElement("canvas"), { width: v.videoWidth, height: v.videoHeight });
    c.getContext("2d")!.drawImage(v, 0, 0);
    c.toBlob((b) => b && onShot(new File([b], "photo.jpg", { type: "image/jpeg" })), "image/jpeg", 0.92);
  };
  return (
    <Modal title="Take a photo" wide onClose={onClose} actions={<><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="button" className="btn btn-primary" onClick={shoot} disabled={bad}><Icon name="camera" size={17} /> Take photo</button></>}>
      {bad ? <p>The camera is blocked or in use. Allow it in your browser and try again.</p> : <video ref={ref} className="cam" autoPlay playsInline muted />}
    </Modal>
  );
}

function Lightbox({ m, onClose }: { m: Message; onClose: () => void }): JSX.Element {
  const url = useFileUrl(m.media);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={m.kind === "video" ? "Video" : "Photo"} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lb-bar">
        {url ? <a className="icon-btn" href={url} download={m.media?.name ?? (m.kind === "video" ? "video" : "photo.jpg")} aria-label="Save"><Icon name="download" size={20} /></a> : null}
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close" autoFocus><Icon name="close" size={22} /></button>
      </div>
      {!url ? <span className="spinner" /> : m.kind === "video" ? <video src={url} controls autoPlay playsInline /> : <img src={url} alt="Photo" />}
    </div>
  );
}

function MessageInfo({ m, chat, onClose }: { m: Message; chat: ChatWithMessages; onClose: () => void }): JSX.Element {
  const { client } = useApp();
  const when = (at?: number) => (at ? `${listTime(at)}${listTime(at).includes(":") ? "" : `, ${clockTime(at)}`}` : "Not yet");
  const people = (chat.group?.members ?? []).filter((x) => x.userId !== client.selfId);
  return (
    <Modal title="Message info" onClose={onClose} actions={<button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>}>
      <dl className="mi">
        <dt><StatusIcon status="sent" /> Sent</dt><dd>{when(m.at)}</dd>
        {chat.kind === "direct" ? (
          <>
            <dt><StatusIcon status="delivered" /> Delivered</dt><dd>{when(m.deliveredAt ?? m.readAt)}</dd>
            <dt><StatusIcon status="read" /> Read</dt><dd>{when(m.readAt)}</dd>
          </>
        ) : null}
      </dl>
      {chat.kind === "group" ? (
        <div className="mi-people scrollbar">
          {people.map((p) => (
            <div key={p.userId} className="gi-member"><Avatar seed={p.userId} name={client.nameOf(p.userId)} size={28} /><span className="gi-m-body"><b>{client.nameOf(p.userId)}</b></span><StatusIcon status={m.receipts?.[p.userId] ?? "sent"} /></div>
          ))}
        </div>
      ) : null}
    </Modal>
  );
}

export function Thread({ chat, blocked, onBack, onInfo, onUnblock }: { chat: ChatWithMessages; blocked: boolean; onBack: () => void; onInfo: () => void; onUnblock: () => void }): JSX.Element {
  const { client, calls, files } = useApp();
  const live = useLive();
  const { toast, ask } = useTools();
  const [draft, setDraft] = useState(drafts.get(chat.id) ?? "");
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked[] | null>(null);
  const [camera, setCamera] = useState(false);
  const [open, setOpen] = useState<Message | null>(null);
  const [info, setInfo] = useState<Message | null>(null);
  const [removing, setRemoving] = useState<Message | null>(null);
  const [rec, setRec] = useState<{ r: Recorder; since: number } | null>(null);
  const [recTime, setRecTime] = useState(0);
  const [shown, setShown] = useState(PAGE);
  const [flash, setFlash] = useState("");
  const [drag, setDrag] = useState(false);
  const [below, setBelow] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [hit, setHit] = useState(0);
  const box = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  const chooser = useRef<HTMLInputElement | null>(null);
  const atEnd = useRef(true);
  const keep = useRef<number | null>(null);
  const recRef = useRef<Recorder | null>(null);

  useEffect(() => {
    client.setOpenChat(chat.id);
    input.current?.focus({ preventScroll: true });
    return () => {
      client.setOpenChat(null);
      recRef.current?.cancel();
    };
  }, [chat.id, client]);
  useEffect(() => {
    drafts.set(chat.id, draft);
    const el = input.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = `${Math.min(140, el.scrollHeight + 2)}px`;
    }
  }, [draft, chat.id]);
  useEffect(() => {
    if (!rec) return;
    const t = window.setInterval(() => setRecTime((performance.now() - rec.since) / 1000), 250);
    return () => window.clearInterval(t);
  }, [rec]);

  // Stay at the newest message, unless the person scrolled up to read.
  const last = chat.messages[chat.messages.length - 1];
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (keep.current !== null) {
      el.scrollTop = el.scrollHeight - keep.current;
      keep.current = null;
    } else if (atEnd.current || last?.mine) {
      el.scrollTop = el.scrollHeight;
    } else setBelow(true);
  }, [last?.id, last?.mine, shown]);
  // Pictures get their height late.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const o = new ResizeObserver(() => atEnd.current && (el.scrollTop = el.scrollHeight));
    o.observe(el);
    if (el.firstElementChild) o.observe(el.firstElementChild);
    return () => o.disconnect();
  }, []);
  const onScroll = () => {
    const el = box.current!;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (atEnd.current) setBelow(false);
    if (el.scrollTop < 200 && shown < chat.messages.length && keep.current === null) {
      keep.current = el.scrollHeight - el.scrollTop;
      setShown((n) => n + PAGE);
    }
  };

  const jump = useCallback((id: string) => {
    const i = client.store.chat(chat.id)?.messages.findIndex((m) => m.id === id) ?? -1;
    if (i < 0) return toast("That message is not on this device");
    atEnd.current = false;
    setShown((n) => Math.max(n, (client.store.chat(chat.id)?.messages.length ?? 0) - i + 20));
    window.setTimeout(() => box.current?.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" }), 60);
    setFlash(id);
    window.setTimeout(() => setFlash((f) => (f === id ? "" : f)), 1800);
  }, [chat.id, client, toast]);

  const act = useMemo<MessageActions>(() => ({
    reply: (m) => (setReplyTo(m), input.current?.focus()),
    copy: (m) => void navigator.clipboard.writeText(m.text).then(() => toast("Copied")).catch(() => toast("Your browser did not allow copying")),
    remove: setRemoving,
    info: setInfo,
    open: setOpen,
    jump,
    callBack: (video) => chat.kind === "direct" && !chat.gone && void calls.start(chat.id, video),
  }), [calls, chat.id, chat.kind, chat.gone, jump, toast]);

  // ── Search in this chat (PRD 5.18) ──
  const q = (search ?? "").trim().toLowerCase();
  const hits = useMemo(() => (q.length > 0 ? chat.messages.filter((m) => m.kind === "text" && !m.deleted && m.text.toLowerCase().includes(q)).map((m) => m.id) : []), [q, chat.messages]);
  useEffect(() => {
    if (hits.length > 0) jump(hits[hits.length - 1]!);
    setHit(hits.length - 1);
  }, [q]);
  const step = (d: number) => {
    if (hits.length === 0) return;
    const n = (hit + d + hits.length) % hits.length;
    setHit(n);
    jump(hits[n]!);
  };

  const canSend = client.canSend(chat) && !blocked;
  const over = draft.length > MAX_TEXT_LENGTH;
  const send = () => {
    const r = client.sendText(chat.id, draft, replyTo?.id);
    if (r === "too_long") return setError(`Messages can be up to ${MAX_TEXT_LENGTH.toLocaleString()} characters.`);
    setError(null);
    if (r === "ok") {
      atEnd.current = true;
      setDraft("");
      setReplyTo(null);
    }
  };
  const choose = async (list: FileList | File[] | null) => {
    const all = [...(list ?? [])];
    if (all.length === 0 || !canSend) return;
    if (all.length > 10) toast("Up to 10 files at a time");
    setPicked(await Promise.all(all.slice(0, 10).map(pick)));
  };
  const sendFiles = (items: Picked[]) => {
    for (const { blob, ...i } of items) {
      const uri = files.hold(crypto.randomUUID(), blob);
      if (client.sendMedia(chat.id, i.kind, { ...i, uri, size: blob.size }) === "too_big") toast("That file is too big");
    }
    atEnd.current = true;
    setPicked(null);
  };
  const startRec = async () => {
    try {
      const r = await recordVoice();
      recRef.current = r;
      setRecTime(0);
      setRec({ r, since: performance.now() });
    } catch {
      toast("The microphone is blocked. Allow it in your browser to record.");
    }
  };
  const endRec = async (sendIt: boolean) => {
    const r = rec?.r;
    setRec(null);
    recRef.current = null;
    if (!r) return;
    if (!sendIt) return r.cancel();
    const parts = await r.stop();
    if (parts.length === 0) return toast("Hold on a little longer to record");
    sendFiles(parts);
  };

  const clears = chat.kind === "group" && !chat.group?.left;
  const clearChat = () => clears ? ask({ title: "Clear this chat?", text: "All messages in it are removed from this browser. You stay in the group.", ok: "Clear messages", danger: true, run: () => client.clearChat(chat.id) }) : ask({ title: "Delete this chat?", text: "All messages in it are removed from this browser. Your phone and the other person keep theirs.", ok: "Delete chat", danger: true, run: async () => (await client.deleteChat(chat.id), onBack()) });
  const mute = () => client.setMuted(chat.id, !chat.muted).catch((e) => toast(problemText(e)));

  const from = Math.max(0, chat.messages.length - shown);
  const rows: JSX.Element[] = [];
  let day = "";
  chat.messages.slice(from).forEach((m, i, all) => {
    const d = dayLabel(m.at);
    if (d !== day) rows.push(<div className="day-divider" key={`d-${m.id}`}><span>{d}</span></div>);
    const p = all[i - 1];
    const first = d !== day || !p || p.kind === "system" || p.kind === "call" || p.mine !== m.mine || p.senderUserId !== m.senderUserId || m.at - p.at > 300_000;
    day = d;
    rows.push(<MessageRow key={m.id} m={m} chat={chat} first={first} search={q} flash={flash === m.id} act={act} />);
  });
  const typing = live.typingIn(chat.id);

  return (
    <div
      className="th-inner"
      onDragOver={(e) => canSend && e.dataTransfer.types.includes("Files") && (e.preventDefault(), setDrag(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrag(false)}
      onDrop={(e) => (e.preventDefault(), setDrag(false), void choose(e.dataTransfer.files))}
    >
      <header className="th-head">
        <button type="button" className="pn-back th-back" onClick={onBack} aria-label="Back to chats"><Icon name="chevronBack" size={20} /></button>
        <button type="button" className="th-who" onClick={onInfo} aria-label={`About ${chat.name}`}>
          <ChatAvatar chat={chat} size={38} />
          <span className="th-main">
            <span className="th-name">{chat.name}{chat.muted ? <Icon name="notificationsOff" size={13} /> : null}</span>
            <span className="th-sub"><Subtitle chat={chat} /></span>
          </span>
        </button>
        <div className="th-actions">
          {chat.kind === "direct" && !chat.gone && !blocked ? (
            <>
              <button type="button" className="icon-btn" onClick={() => void calls.start(chat.id, false)} aria-label="Voice call" title="Voice call"><Icon name="call" size={18} /></button>
              <button type="button" className="icon-btn" onClick={() => void calls.start(chat.id, true)} aria-label="Video call" title="Video call"><Icon name="video" size={19} /></button>
            </>
          ) : null}
          <button type="button" className={cx("icon-btn", search !== null && "is-on")} onClick={() => setSearch(search === null ? "" : null)} aria-label="Search in chat" title="Search in chat"><Icon name="search" size={18} /></button>
          <Menu
            label="More"
            items={[
              { icon: "info", label: chat.kind === "group" ? "Group info" : "Contact info", run: onInfo },
              { icon: chat.muted ? "bell" : "notificationsOff", label: chat.muted ? "Unmute" : "Mute", run: mute },
              { icon: "trash", label: clears ? "Clear messages" : "Delete chat", danger: true, run: clearChat },
            ]}
          />
        </div>
      </header>
      {search !== null ? (
        <div className="in-search">
          <input type="search" placeholder="Search in this chat" value={search} autoFocus onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => (e.key === "Enter" ? step(e.shiftKey ? 1 : -1) : e.key === "Escape" && setSearch(null))} aria-label="Search in this chat" />
          <span className="in-search-count" role="status">{hits.length ? `${hit + 1} of ${hits.length}` : q ? "No results" : ""}</span>
          <span className="nav">
            <button type="button" className="icon-btn" onClick={() => step(-1)} aria-label="Older result"><Icon name="chevronUp" size={16} /></button>
            <button type="button" className="icon-btn" onClick={() => step(1)} aria-label="Newer result"><Icon name="chevronDown" size={16} /></button>
            <button type="button" className="icon-btn" onClick={() => setSearch(null)} aria-label="Close search"><Icon name="close" size={16} /></button>
          </span>
        </div>
      ) : null}
      {!live.connected ? <div className="recon" role="status"><span className="pulse" />Reconnecting… messages you write are sent when the connection is back.</div> : null}
      <div className="msgs scrollbar" ref={box} onScroll={onScroll} role="log" aria-label={`Messages with ${chat.name}`} aria-live="polite">
        <div className="msgs-inner">
          <div className="enc-note"><Icon name="lock" size={12} /> Messages and calls are end-to-end encrypted. Nobody outside this chat, not even we, can read or listen to them.</div>
          {rows}
          {typing.length > 0 ? <div className="typing"><span className="typing-dot" /><span className="typing-dot" /><span className="typing-dot" /></div> : null}
        </div>
      </div>
      {below ? <button type="button" className="to-end" onClick={() => (box.current!.scrollTop = box.current!.scrollHeight)}><Icon name="chevronDown" size={16} /> New messages</button> : null}
      {drag ? <div className="drop-hint">Drop files to send them</div> : null}
      {replyTo && canSend ? (
        <div className="cm-reply">
          <div className="cm-reply-body"><b>{replyTo.mine ? "You" : client.nameOf(replyTo.senderUserId ?? chat.id)}</b><span>{shortPreview(replyTo, client.nameOf)}</span></div>
          <button type="button" className="cm-reply-x" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><Icon name="close" size={16} /></button>
        </div>
      ) : null}
      {error ? <div className="cm-err" role="alert">{error}</div> : null}
      <div className="cm">
        {!canSend ? (
          <div className="cm-closed">
            {blocked ? <>You blocked {chat.name}. <button type="button" className="btn btn-secondary btn-sm" onClick={onUnblock}>Unblock</button></> : chat.kind === "group" ? (chat.group?.left ? "You can no longer send messages to this group." : "Only admins can send messages here.") : "This person deleted their account."}
          </div>
        ) : (
          <div className="cm-inner">
            {rec ? (
              <>
                <div className="rec-bar" role="status">
                  <span className="rec-dot" /><span className="rec-timer">{mmss(recTime)}</span><span className="rec-hint">Recording</span>
                  <button type="button" className="rec-cancel" onClick={() => void endRec(false)} aria-label="Discard recording"><Icon name="trash" size={17} /></button>
                </div>
                <button type="button" className="cm-send" onClick={() => void endRec(true)} aria-label="Send voice message"><Icon name="send" size={18} /></button>
              </>
            ) : (
              <>
                <input ref={chooser} className="cm-file" type="file" multiple onChange={(e) => (void choose(e.target.files), (e.target.value = ""))} tabIndex={-1} aria-hidden="true" />
                <button type="button" className="cm-btn" onClick={() => chooser.current?.click()} aria-label="Attach a photo, video or file" title="Attach"><Icon name="attach" size={20} /></button>
                <button type="button" className="cm-btn cm-cam" onClick={() => setCamera(true)} aria-label="Take a photo" title="Camera"><Icon name="camera" size={20} /></button>
                <textarea
                  ref={input}
                  className="cm-input"
                  rows={1}
                  placeholder="Type a message"
                  value={draft}
                  onChange={(e) => (setDraft(e.target.value), client.sendTyping(chat.id, e.target.value.trim() !== ""))}
                  onPaste={(e) => e.clipboardData.files.length > 0 && (e.preventDefault(), void choose(e.clipboardData.files))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send();
                    } else if (e.key === "Escape") setReplyTo(null);
                  }}
                  aria-label={`Message ${chat.name}`}
                />
                {draft.trim() ? (
                  <button type="button" className="cm-send" onClick={send} disabled={over} aria-label="Send" title="Send"><Icon name="send" size={18} /></button>
                ) : (
                  <button type="button" className="cm-btn" onClick={() => void startRec()} aria-label="Record a voice message" title="Voice message"><Icon name="mic" size={20} /></button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {draft.length >= COUNTER_FROM ? <div className="cm-foot"><span className={cx("cm-count", over && "is-over")}>{draft.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}</span></div> : null}

      {picked ? <SendPreview items={picked} name={chat.name} onSend={() => sendFiles(picked)} onClose={() => setPicked(null)} /> : null}
      {camera ? <CameraShot onClose={() => setCamera(false)} onShot={(f) => (setCamera(false), void choose([f]))} /> : null}
      {open ? <Lightbox m={open} onClose={() => setOpen(null)} /> : null}
      {info ? <MessageInfo m={chat.messages.find((x) => x.id === info.id) ?? info} chat={chat} onClose={() => setInfo(null)} /> : null}
      {removing ? (
        <Modal title="Delete message?" onClose={() => setRemoving(null)}>
          <div className="modal-stack">
            {removing.mine && !removing.deleted && !removing.queued && removing.status !== "failed" && canSend ? (
              <button type="button" className="btn btn-danger btn-block" onClick={() => (setRemoving(null), void client.deleteForEveryone(removing.id).catch((e) => toast(problemText(e))))}>Delete for everyone</button>
            ) : null}
            <button type="button" className="btn btn-secondary btn-block" onClick={() => (setRemoving(null), void client.deleteForMe(removing.id))}>Delete for me</button>
            <button type="button" className="btn btn-ghost btn-block" onClick={() => setRemoving(null)}>Cancel</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
