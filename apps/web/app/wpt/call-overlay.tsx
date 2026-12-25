"use client";
/** Voice and video call: ringing, talking, ended. */
import { useEffect, useRef, useState, type JSX } from "react";
import { useApp, useCall } from "../lib/client";
import { notifyInTab, ring } from "../lib/notify";
import { Icon, type IconName } from "./icons";
import { Avatar, cx, mmss } from "./ui";

function Media({ stream, muted, className, video }: { stream: unknown; muted?: boolean; className?: string; video: boolean }): JSX.Element {
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream as MediaStream;
    void el.play().catch(() => undefined);
    return () => void (el.srcObject = null);
  }, [stream]);
  return video ? <video ref={ref} className={className} autoPlay playsInline muted={muted} /> : <audio ref={ref} autoPlay />;
}
function Round({ icon, label, on, tone, onClick }: { icon: IconName; label: string; on?: boolean; tone?: "red" | "green"; onClick: () => void }): JSX.Element {
  return (
    <span className="call-btn-wrap">
      <button type="button" className={cx("call-btn", on && "on", tone)} onClick={onClick} aria-label={label} aria-pressed={on}><Icon name={icon} size={24} /></button>
      <small>{label}</small>
    </span>
  );
}

export function CallOverlay(): JSX.Element | null {
  const { calls, client } = useApp();
  const c = useCall();
  const [now, setNow] = useState(Date.now());
  const [small, setSmall] = useState(false);
  const live = c.phase === "active" || c.phase === "reconnecting";
  useEffect(() => {
    ring(c.phase === "incoming" ? "in" : c.phase === "ringing" ? "out" : null);
    if (c.phase === "incoming") notifyInTab(`${c.video ? "Video" : "Voice"} call from ${c.name}`, c.userId);
    if (c.phase === "idle" || c.phase === "incoming") setSmall(false);
    return () => ring(null);
  }, [c.phase, c.name, c.video, c.userId]);
  useEffect(() => {
    if (!live) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [live]);
  if (c.phase === "idle") return null;
  const photo = client.store.chat(c.userId)?.photo;
  const text =
    c.phase === "calling" ? "Calling…" : c.phase === "ringing" ? "Ringing…" : c.phase === "incoming" ? `${c.video ? "Video" : "Voice"} call` :
    c.phase === "connecting" ? "Connecting…" : c.phase === "reconnecting" ? "Reconnecting…" : c.phase === "ended" ? c.note ?? "Call ended" : mmss((now - (c.since ?? now)) / 1000);
  const showRemote = c.video && live && !!c.remote;
  return (
    <div className={cx("call", small && "call-small", showRemote && "call-has-video")} role="dialog" aria-label={`Call with ${c.name}`} data-phase={c.phase}>
      {c.remote ? <Media stream={c.remote} video={c.video} className="call-remote" /> : null}
      <div className="call-top">
        <span className="call-lock"><Icon name="lock" size={12} /> End-to-end encrypted</span>
        {live ? <button type="button" className="icon-btn" onClick={() => setSmall(!small)} aria-label={small ? "Make the call bigger" : "Make the call smaller"}><Icon name={small ? "chevronUp" : "chevronDown"} size={20} /></button> : null}
      </div>
      <div className="call-who">
        {!showRemote ? <span className={cx("call-pic", (c.phase === "incoming" || c.phase === "ringing") && "pulse-ring")}><Avatar seed={c.userId} name={c.name} photo={photo} size={small ? 40 : 116} /></span> : null}
        <b>{c.name}</b>
        <span role="status">{text}</span>
      </div>
      {c.video && c.local && !c.cameraOff && c.phase !== "ended" ? <Media stream={c.local} video muted className={cx("call-local", !showRemote && "call-local-big")} /> : null}
      <div className="call-actions">
        {c.phase === "incoming" ? (
          <>
            <Round icon="callEnd" label="Decline" tone="red" onClick={() => calls.decline()} />
            <Round icon={c.video ? "video" : "call"} label="Answer" tone="green" onClick={() => void calls.accept()} />
          </>
        ) : c.phase === "ended" ? null : (
          <>
            <Round icon={c.muted ? "micOff" : "mic"} label={c.muted ? "Unmute" : "Mute"} on={c.muted} onClick={() => calls.toggleMute()} />
            {c.video ? <Round icon={c.cameraOff ? "videoOff" : "video"} label={c.cameraOff ? "Camera on" : "Camera off"} on={c.cameraOff} onClick={() => calls.toggleCamera()} /> : null}
            <Round icon="callEnd" label="Hang up" tone="red" onClick={() => calls.hangup()} />
          </>
        )}
      </div>
    </div>
  );
}
