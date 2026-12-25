"use client";
/** One message in a conversation: text, picture, video, voice, file, call or notice. */
import { memo, useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { callText, previewOf, systemText, type ChatWithMessages, type MediaInfo, type Message } from "@wpt/messaging";
import { useApp } from "../lib/client";
import { Icon } from "./icons";
import { Avatar, Menu, STATUS_LABELS, StatusIcon, clockTime, cx, fileSize, mmss } from "./ui";

/** Addresses become links. Only http(s), and the other site is not told where the click came from. */
function rich(text: string, q: string): ReactNode {
  const out: ReactNode[] = [];
  const mark = (s: string, k: string): ReactNode => {
    if (!q) return s;
    const bits: ReactNode[] = [];
    const low = s.toLowerCase();
    let i = 0;
    for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, i)) {
      if (low.length !== s.length) break; // rare letters change length in lower case
      bits.push(s.slice(i, at), <mark key={`${k}${at}`}>{s.slice(at, at + q.length)}</mark>);
      i = at + q.length;
    }
    return bits.length ? [...bits, s.slice(i)] : s;
  };
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const url = m[0].replace(/[).,!?;:'\]]+$/, "");
    out.push(mark(text.slice(last, m.index), `t${last}`), <a key={m.index} href={url} target="_blank" rel="noopener noreferrer nofollow">{mark(url, `u${m.index}`)}</a>);
    last = m.index + url.length;
  }
  out.push(mark(text.slice(last), `t${last}`));
  return out.map((x, i) => (typeof x === "string" ? x : <span key={i}>{x}</span>));
}

export function useFileUrl(media: MediaInfo | undefined): string | null {
  const { files } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const uri = media?.uri;
  const mime = media?.mime ?? "";
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (uri) files.urlFor(uri, mime).then((u) => live && setUrl(u)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [uri, mime, files]);
  return url;
}

/** Picture of a chat. A group's picture is encrypted, so it comes from this browser's own files. */
export function ChatAvatar({ chat, size }: { chat: ChatWithMessages; size: number }): JSX.Element {
  const icon = chat.group?.icon;
  const url = useFileUrl(icon?.uri ? { uri: icon.uri, mime: icon.mime, size: 0, state: "ready" } : undefined);
  return <Avatar seed={chat.id} name={chat.name} photo={chat.kind === "group" ? url : chat.photo} size={size} />;
}

let playing: HTMLAudioElement | null = null;
function Voice({ m, onLoad }: { m: Message; onLoad: () => void }): JSX.Element {
  const media = m.media!;
  const url = useFileUrl(media);
  const ref = useRef<HTMLAudioElement | null>(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [wanted, setWanted] = useState(false);
  const total = media.duration ?? 0;
  const play = () => {
    const a = ref.current;
    if (!a) return;
    if (playing && playing !== a) playing.pause();
    playing = a;
    void a.play().catch(() => undefined);
  };
  useEffect(() => {
    if (url && wanted) {
      setWanted(false);
      play();
    }
  }, [url, wanted]);
  const press = () => {
    if (on) return ref.current?.pause();
    if (url) return play();
    setWanted(true);
    onLoad();
  };
  const seek = (e: React.MouseEvent<HTMLSpanElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (ref.current && total) ref.current.currentTime = ((e.clientX - r.left) / r.width) * total;
  };
  return (
    <span className="b-voice">
      <button type="button" className={cx("b-v-play", on && "on")} onClick={press} disabled={media.state === "gone"} aria-label={on ? "Pause" : "Play voice message"}>
        {media.state === "downloading" ? <span className="spinner spinner-sm" /> : <Icon name={on ? "pause" : "play"} size={15} />}
      </button>
      <span className="b-v-bar" onClick={seek}><i style={{ width: `${total ? Math.min(100, (at / total) * 100) : 0}%` }} /></span>
      <span className="b-v-time">{media.state === "gone" ? "Not here" : mmss(on || at ? at : total)}</span>
      {url ? <audio ref={ref} src={url} onPlay={() => setOn(true)} onPause={() => setOn(false)} onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} onEnded={() => (setOn(false), setAt(0))} /> : null}
    </span>
  );
}

function MediaBody({ m, onOpen }: { m: Message; onOpen: () => void }): JSX.Element {
  const { client } = useApp();
  const media = m.media!;
  const url = useFileUrl(media);
  const load = () => void client.download(m.id);
  if (m.kind === "voice") return <Voice m={m} onLoad={load} />;
  const busy = media.state === "uploading" || media.state === "downloading";
  const act = busy || media.state === "gone" ? undefined : media.state === "failed" && m.mine ? () => client.retry(m.id) : media.state === "remote" || media.state === "failed" ? load : onOpen;
  const goneText = m.mine ? "On the device it was sent from" : "No longer available";
  if (m.kind === "file") {
    const save = () => {
      if (!url) return load();
      const a = Object.assign(document.createElement("a"), { href: url, download: media.name ?? "file" });
      a.click();
    };
    return (
      <button type="button" className="b-file" onClick={media.state === "ready" || media.state === "local" ? save : act} disabled={!act}>
        <span className="b-file-i">{busy ? <span className="spinner spinner-sm" /> : <Icon name={media.state === "remote" ? "download" : "file"} size={19} />}</span>
        <span className="b-file-t"><b>{media.name ?? "File"}</b><small>{media.state === "gone" ? goneText : media.state === "failed" ? "Tap to try again" : fileSize(media.size)}</small></span>
      </button>
    );
  }
  const w = media.width || 4;
  const h = media.height || 3;
  const width = Math.round(Math.min(280, 320 * (w / h)));
  return (
    <button type="button" className="b-pic" style={{ width: Math.max(130, width), aspectRatio: `${Math.max(0.5, Math.min(2.4, w / h))}` }} onClick={act} disabled={!act} aria-label={m.kind === "video" ? "Video" : "Photo"}>
      {url && m.kind === "image" ? <img src={url} alt="Photo" /> : media.thumb ? <img src={media.thumb} alt="" className="blur" /> : null}
      {url && m.kind === "image" && !busy ? null : (
        <span className="b-pic-over">
          {busy ? <><span className="spinner spinner-sm" /> {Math.round((media.progress ?? 0) * 100)}%</> :
            media.state === "gone" ? goneText : media.state === "failed" ? "Tap to try again" :
            media.state === "remote" ? <><Icon name="download" size={18} /> {fileSize(media.size)}</> : <span className="b-pic-play"><Icon name="play" size={22} /></span>}
        </span>
      )}
      {m.kind === "video" && media.duration ? <span className="b-pic-dur">{mmss(media.duration)}</span> : null}
    </button>
  );
}

export type MessageActions = {
  reply: (m: Message) => void;
  copy: (m: Message) => void;
  remove: (m: Message) => void;
  info: (m: Message) => void;
  open: (m: Message) => void;
  jump: (id: string) => void;
  callBack: (video: boolean) => void;
};

export const MessageRow = memo(function MessageRow({ m, chat, first, search, flash, act }: { m: Message; chat: ChatWithMessages; first: boolean; search: string; flash: boolean; act: MessageActions }): JSX.Element {
  const { client } = useApp();
  const name = client.nameOf;
  if (m.kind === "system" && m.system) return <div className="sys-msg">{systemText(m.system, name)}</div>;
  if (m.kind === "call" && m.call) {
    const missed = !m.mine && !["answered", "elsewhere", "declined"].includes(m.call.outcome);
    return (
      <div className={cx("b-msg", m.mine && "mine")} data-id={m.id}>
        <button type="button" className={cx("bubble b-call", missed && "missed")} onClick={() => act.callBack(m.call!.video)} title="Call again">
          <Icon name={m.call.video ? "video" : "call"} size={17} />
          <span>{callText(m)}<small>{clockTime(m.at)}</small></span>
        </button>
      </div>
    );
  }
  const status = m.mine ? m.status ?? "sent" : null;
  const pic = !m.deleted && (m.kind === "image" || m.kind === "video");
  const known = chat.kind === "group" && !m.mine && first;
  return (
    <div className={cx("b-msg", m.mine && "mine", !first && "grouped", pic && "media", status === "failed" && "failed", flash && "selected")} data-testid="message" data-id={m.id}>
      {known ? <span className="b-name">{name(m.senderUserId ?? "")}</span> : null}
      <div className="b-msg-row">
        <div className={cx("bubble", (m.deleted || m.waiting) && "b-soft")}>
          {m.replyTo && !m.deleted ? (
            <button type="button" className="b-quote" onClick={() => act.jump(m.replyTo!.id)}>
              <span><b>{name(m.replyTo.senderUserId)}</b><br />{m.replyTo.preview}</span>
            </button>
          ) : null}
          {m.deleted ? (m.mine ? "You deleted this message" : "This message was deleted") : m.waiting ? "Waiting for this message. This may take a while." : m.media ? <MediaBody m={m} onOpen={() => act.open(m)} /> : rich(m.text, search)}
        </div>
        <div className="b-meta">
          <span className="b-time">{clockTime(m.at)}</span>
          {m.deleted ? null : status === "failed" ? (
            <button type="button" className="status" data-state="failed" onClick={() => client.retry(m.id)} title={`${m.problem ?? "Not sent"}. Tap to try again`} aria-label="Not sent. Tap to try again">
              <StatusIcon status="failed" />
            </button>
          ) : status ? (
            <span className="status" data-state={status} title={STATUS_LABELS[status]}><StatusIcon status={status} /></span>
          ) : null}
        </div>
        <span className="b-acts">
          {!m.deleted && !m.waiting ? (
            <button type="button" className="b-act-btn" onClick={() => act.reply(m)} aria-label="Reply" title="Reply"><Icon name="reply" size={15} /></button>
          ) : null}
          <Menu
            className="b-act-btn"
            icon="ellipsis"
            label="Message options"
            items={[
              m.kind === "text" && !m.deleted && !m.waiting && { icon: "copy", label: "Copy", run: () => act.copy(m) },
              m.mine && !m.deleted && { icon: "info", label: "Info", run: () => act.info(m) },
              { icon: "trash", label: "Delete", danger: true, run: () => act.remove(m) },
            ]}
          />
        </span>
      </div>
      {status === "failed" && m.problem ? <span className="b-problem">{m.problem}</span> : null}
    </div>
  );
});

export const shortPreview = (m: Message, nameOf: (id: string) => string): string => previewOf(m, nameOf).replace(/\s+/g, " ").slice(0, 140);
