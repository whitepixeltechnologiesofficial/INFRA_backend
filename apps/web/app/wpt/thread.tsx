"use client";
// S4-B6 — The open 1:1 conversation (Phase 5 prototype: thread).
//
// - Messages with day dividers; mine on the right with time + status icon.
// - Status (PRD §5.5): red clock / green clock / grey circle / blue circle.
//   A red clock is a button: tap it to send the message again.
// - Composer: Enter sends, Shift+Enter makes a new line. Max 65,536
//   characters (TAD §9.1); a counter appears near the limit.
// - "Reconnecting…" strip while the live connection is down (TAD §9.5).
//   Messages written meanwhile keep a green clock and go out on reconnect.
import { useEffect, useRef, useState, type JSX, type KeyboardEvent } from "react";
import { MAX_TEXT_LENGTH } from "@wpt/shared";
import type { Chat, ChatMessage } from "../lib/chat-store";
import { retryMessage, sendText, setOpenChat, useConnected } from "../lib/messaging";
import { cryptoMode } from "../lib/message-crypto";
import { Icon } from "./icons";
import { Avatar, StatusIcon, clockTime, cx } from "./ui";

const COUNTER_FROM = MAX_TEXT_LENGTH - 2000;

function dayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(new Date()) - startOf(d)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

function Bubble({ m, partnerUserId }: { m: ChatMessage; partnerUserId: string }): JSX.Element {
  const status = m.mine ? m.status ?? "sent" : null;
  return (
    <div className={cx("b-msg", m.mine && "mine", status === "failed" && "failed")} data-testid="message">
      <div className="b-msg-row">
        <div className="bubble">{m.text}</div>
        <div className="b-meta">
          <span className="b-time">{clockTime(m.time)}</span>
          {status === "failed" ? (
            <button
              type="button"
              className="status"
              data-state="failed"
              onClick={() => retryMessage(partnerUserId, m.id)}
              title="Not sent — tap to try again"
              aria-label="Not sent. Tap to try again"
            >
              <StatusIcon status="failed" />
            </button>
          ) : status ? (
            <span className="status" data-state={status}>
              <StatusIcon status={status} />
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function Thread({ chat, onBack }: { chat: Chat; onBack: () => void }): JSX.Element {
  const connected = useConnected();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const msgsRef = useRef<HTMLDivElement | null>(null);

  // This chat is on screen: read receipts go out for it.
  useEffect(() => {
    setOpenChat(chat.partnerUserId);
    return () => setOpenChat(null);
  }, [chat.partnerUserId]);

  // Keep the newest message in view.
  const count = chat.messages.length;
  useEffect(() => {
    const el = msgsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count]);

  const over = draft.length > MAX_TEXT_LENGTH;

  const send = () => {
    const result = sendText(chat.partnerUserId, draft);
    if (result === "too_long") {
      setError(`Messages can be up to ${MAX_TEXT_LENGTH.toLocaleString()} characters.`);
      return;
    }
    setError(null);
    if (result === "ok") setDraft("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const rows: JSX.Element[] = [];
  let lastDay = "";
  for (const m of chat.messages) {
    const day = dayLabel(m.time);
    if (day !== lastDay) {
      rows.push(
        <div className="day-divider" key={`d-${m.id}`}>
          <span>{day}</span>
        </div>,
      );
      lastDay = day;
    }
    rows.push(<Bubble key={m.id} m={m} partnerUserId={chat.partnerUserId} />);
  }

  return (
    <>
      <header className="th-head">
        <button type="button" className="pn-back th-back" onClick={onBack} aria-label="Back to chats">
          <Icon name="chevronBack" size={20} />
        </button>
        <span className="ch-avatar-wrap">
          <Avatar seed={chat.partnerUserId} name={chat.name} size={38} />
        </span>
        <div className="th-main">
          <h2 className="th-name">{chat.name}</h2>
          <div className="th-sub">
            {/* S4-B7: honest label while the crypto package is still the stub. */}
            {cryptoMode() === "stub" ? (
              <>
                <Icon name="warning" size={12} /> Test mode: not encrypted yet
              </>
            ) : (
              <>
                <Icon name="lock" size={12} /> End-to-end encrypted
              </>
            )}
          </div>
        </div>
      </header>
      {!connected ? (
        <div className="recon" role="status">
          <span className="pulse" />
          Reconnecting… messages you write will send when the connection is back.
        </div>
      ) : null}
      <div
        className="msgs scrollbar"
        ref={msgsRef}
        role="log"
        aria-label={`Messages with ${chat.name}`}
        aria-live="polite"
      >
        <div className="msgs-inner">
          {chat.messages.length === 0 ? <div className="empty">No messages yet. Say hello!</div> : rows}
        </div>
      </div>
      <div className="cm">
        <div className="cm-inner">
          <textarea
            className="cm-input"
            rows={1}
            placeholder="Type a message"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label={`Message ${chat.name}`}
          />
          <button
            type="button"
            className="cm-send"
            onClick={send}
            disabled={!draft.trim() || over}
            aria-label="Send"
            title="Send"
          >
            <Icon name="send" size={18} />
          </button>
        </div>
      </div>
      {error ? (
        <div className="cm-err" role="alert">
          {error}
        </div>
      ) : null}
      {draft.length >= COUNTER_FROM ? (
        <div className="cm-foot">
          <span className={cx("cm-count", over && "is-over")}>
            {draft.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
          </span>
        </div>
      ) : null}
    </>
  );
}
