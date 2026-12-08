"use client";

// S4-B6 — Web conversation screen: send/receive via relay + 4-state status

import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { type WebSession } from "../lib/web-session";
import {
  sendMessage,
  pollMessages,
  ackMessage,
  markMessageRead,
} from "../lib/api";
import { getMessageCrypto, CryptoDecodeError } from "../lib/message-crypto";
import { connectMainSocket, onMessage, onMessageStatus } from "../lib/socket";
import { Icon } from "./icons";
import { formatTime } from "./chat-list";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * crypto.randomUUID() is only available in secure contexts. The app is also
 * opened from a LAN IP over plain HTTP during testing, where it is undefined.
 * Fall back to getRandomValues, then Math.random as a last resort.
 */
function newClientMessageId(): string {
  const webCrypto = globalThis.crypto;
  if (webCrypto && typeof webCrypto.randomUUID === "function") {
    return webCrypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (webCrypto && typeof webCrypto.getRandomValues === "function") {
    webCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return [
    hex.slice(0, 4).join(""),
    hex.slice(4, 6).join(""),
    hex.slice(6, 8).join(""),
    hex.slice(8, 10).join(""),
    hex.slice(10, 16).join(""),
  ].join("-");
}

export interface Message {
  id: string;
  senderDeviceId: string;
  ciphertext: string;
  messageType: string;
  sizeBytes: number;
  createdAt: string;
  expiresAt: string;
  clientMessageId: string | null;
  groupId: string | null;
  // Local state
  plaintext?: string | null;
  status?: "sent" | "delivered" | "read" | "failed" | "sending" | "error";
  isOwn: boolean;
  error?: string;
}

interface RelayMessage {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ciphertext: string;
  messageType: string;
  sizeBytes: number;
  createdAt: string;
  expiresAt: string;
  clientMessageId: string | null;
  groupId: string | null;
}

export interface ConversationProps {
  session: WebSession;
  partnerUserId: string;
  partnerName: string;
  partnerPhoto?: string;
  onBack: () => void;
}

export function Conversation({
  session,
  partnerUserId,
  partnerName,
  partnerPhoto,
  onBack,
}: ConversationProps): JSX.Element {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLLIElement>(null);
  const processedMessageIdsRef = useRef<Set<string>>(new Set());
  const clientMessageIdMapRef = useRef<Map<string, string>>(new Map());

  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  const toMessage = useCallback((m: RelayMessage, plaintext: string | null, isOwn: boolean, status: Message["status"], error?: string): Message => ({
    ...m,
    plaintext,
    isOwn,
    status,
    error,
  }), []);

  const settleIncoming = useCallback(
    async (m: RelayMessage) => {
      // Only ack what this conversation actually displays. Acking a group
      // message (or another partner's message) here would mark it delivered
      // for the web device without it ever being shown.
      await ackMessage(session.accessToken, m.id).catch(() => {});
      if (m.clientMessageId && UUID_RE.test(m.clientMessageId)) {
        // Recipient-side read receipt: the sender's indicator turns blue.
        await markMessageRead(
          session.accessToken,
          m.senderDeviceId,
          m.clientMessageId,
        ).catch(() => {});
      }
    },
    [session.accessToken],
  );

  useEffect(() => {
    const loadMessages = async () => {
      try {
        setLoading(true);
        const data = await pollMessages(session.accessToken);
        const crypto = getMessageCrypto();
        const incoming = data.messages.filter(
          (m: RelayMessage) =>
            m.groupId === null &&
            m.senderUserId === partnerUserId &&
            !processedMessageIdsRef.current.has(m.id),
        );
        const decrypted = await Promise.all(
          incoming.map(async (m: RelayMessage) => {
            processedMessageIdsRef.current.add(m.id);
            try {
              const plaintext = await crypto.decryptFromDevice({
                senderDeviceId: m.senderDeviceId,
                ciphertextHex: m.ciphertext,
              });
              return toMessage(m, plaintext, false, "delivered");
            } catch (err) {
              if (err instanceof CryptoDecodeError) {
                return toMessage(m, null, false, "error", "Message can't be displayed");
              }
              throw err;
            }
          })
        );
        setMessages(decrypted.filter((m): m is Message => m !== null));
        for (const m of incoming) {
          await settleIncoming(m);
        }
      } catch (err) {
        console.error("Failed to load messages:", err);
        setError("Failed to load messages");
      } finally {
        setLoading(false);
      }
    };
    loadMessages();
  }, [session.accessToken, partnerUserId, settleIncoming, toMessage]);

  useEffect(() => {
    const socket = connectMainSocket();
    if (!socket) return;

    const cleanupMessage = onMessage((msg) => {
      if (
        msg.groupId ||
        msg.senderUserId !== partnerUserId ||
        processedMessageIdsRef.current.has(msg.id)
      ) {
        return;
      }
      processedMessageIdsRef.current.add(msg.id);

      const handleMessage = async () => {
        const crypto = getMessageCrypto();
        try {
          const plaintext = await crypto.decryptFromDevice({
            senderDeviceId: msg.senderDeviceId,
            ciphertextHex: msg.ciphertext,
          });
          const newMsg = toMessage(msg, plaintext, false, "delivered");
          setMessages((prev) => [...prev, newMsg]);
          await settleIncoming(msg);
        } catch (err) {
          if (err instanceof CryptoDecodeError) {
            const newMsg = toMessage(msg, null, false, "error", "Message can't be displayed");
            setMessages((prev) => [...prev, newMsg]);
          }
        }
      };
      handleMessage();
    });

    const cleanupStatus = onMessageStatus((status: { clientMessageId: string; state: Message["status"] }) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.clientMessageId === status.clientMessageId) {
            return { ...m, status: status.state };
          }
          return m;
        })
      );
    });

    return () => {
      cleanupMessage();
      cleanupStatus();
    };
  }, [session.accessToken, partnerUserId, settleIncoming, toMessage]);

  useEffect(() => {
    const interval = setInterval(async () => {
      try {
        const data = await pollMessages(session.accessToken);
        const partnerMessages = data.messages.filter(
          (m: RelayMessage) =>
            m.groupId === null &&
            m.senderUserId === partnerUserId &&
            !processedMessageIdsRef.current.has(m.id)
        );
        if (partnerMessages.length > 0) {
          const crypto = getMessageCrypto();
          for (const m of partnerMessages) {
            processedMessageIdsRef.current.add(m.id);
            try {
              const plaintext = await crypto.decryptFromDevice({
                senderDeviceId: m.senderDeviceId,
                ciphertextHex: m.ciphertext,
              });
              setMessages((prev) => [...prev, toMessage(m, plaintext, false, "delivered")]);
            } catch (err) {
              if (err instanceof CryptoDecodeError) {
                setMessages((prev) => [...prev, toMessage(m, null, false, "error", "Message can't be displayed")]);
              }
            }
            await settleIncoming(m);
          }
        }
      } catch {
        // Ignore poll errors
      }
    }, 5000);

    return () => clearInterval(interval);
  }, [session.accessToken, partnerUserId, settleIncoming, toMessage]);

  const handleSend = useCallback(async () => {
    const text = inputText.trim();
    if (!text || sending) return;
    if (text.length > 65536) {
      setError("Message too long (max 65,536 characters)");
      return;
    }

    setSending(true);
    setError(null);

    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const clientMessageId = newClientMessageId();
    clientMessageIdMapRef.current.set(localId, clientMessageId);

    const optimisticMsg: Message = {
      id: localId,
      senderDeviceId: session.deviceId,
      ciphertext: "",
      messageType: "text",
      sizeBytes: 0,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      clientMessageId,
      groupId: null,
      plaintext: text,
      isOwn: true,
      status: "sending",
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    setInputText("");
    scrollToBottom();

    try {
      const crypto = getMessageCrypto();
      // NOTE: the current relay path addresses the partner USER, so one
      // ciphertext is fanned out to all of their devices. That matches the
      // mobile client and the stub engine. Real Signal encryption needs a
      // per-device envelope (`recipients[]`); this changes with the engine.
      const ciphertext = await crypto.encryptForDevice({
        recipientDeviceId: partnerUserId,
        plaintext: text,
      });

      const res = await sendMessage(session.accessToken, {
        clientMessageId,
        messageType: "text",
        recipientUserId: partnerUserId,
        ciphertext,
      });

      if (res.success) {
        const serverId = res.rows?.[0]?.id || localId;
        const status = (res.status?.state as Message["status"]) || "sent";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === localId
              ? { ...m, id: serverId, ciphertext, sizeBytes: ciphertext.length / 2, status }
              : m
          )
        );
      } else {
        throw new Error("Send failed");
      }
    } catch (_err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === localId ? { ...m, status: "failed", error: "Failed to send" } : m
        )
      );
    } finally {
      setSending(false);
    }
  }, [inputText, session.accessToken, session.deviceId, partnerUserId, scrollToBottom, sending]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const renderHeader = () => (
    <header className="conversation-header">
      <button type="button" className="conversation-back" onClick={onBack}>
        <Icon name="chevronBack" size={24} />
      </button>
      <div className="conversation-header-info">
        <div className="conversation-avatar">
          {partnerPhoto ? (
            <img src={partnerPhoto} alt="" width={40} height={40} />
          ) : (
            <div className="conversation-avatar-placeholder">
              <Icon name="person" size={20} />
            </div>
          )}
        </div>
        <div>
          <h1 id="conv-title" className="conversation-name">{partnerName}</h1>
          <p className="conversation-status">online</p>
        </div>
      </div>
    </header>
  );

  if (loading) {
    return (
      <main className="conversation" aria-labelledby="conv-title">
        {renderHeader()}
        <div className="conversation-body">
          <div className="conversation-loading">Loading messages…</div>
        </div>
      </main>
    );
  }

  return (
    <main className="conversation" aria-labelledby="conv-title">
      {renderHeader()}
      <div className="conversation-body">
        {messages.length === 0 ? (
          <div className="conversation-empty">
            <Icon name="chatbubbles" size={48} className="conversation-empty-icon" />
            <p className="conversation-empty-text">No messages yet</p>
            <p className="conversation-empty-hint">Send a message to start the conversation</p>
          </div>
        ) : (
          <ul className="conversation-messages" role="list">
            {messages.map((msg) => (
              <li key={msg.id} className="conversation-message">
                <MessageBubble message={msg} />
              </li>
            ))}
            <li ref={messagesEndRef} aria-hidden="true" />
          </ul>
        )}
      </div>

      <footer className="conversation-footer">
        <div className="conversation-input-wrapper">
          <textarea
            className="conversation-input"
            placeholder="Type a message..."
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={handleKeyDown}
            rows={1}
            maxLength={65536}
            disabled={sending}
          />
          {inputText.length > 60000 && (
            <div className="conversation-char-warning">
              {inputText.length}/65536 characters
            </div>
          )}
        </div>
        <button
          type="button"
          className="conversation-send"
          onClick={handleSend}
          disabled={!inputText.trim() || sending || inputText.length > 65536}
        >
          <Icon name={sending ? "time" : "send"} size={24} />
        </button>
      </footer>

      {error && (
        <div className="conversation-toast" role="alert">
          {error}
        </div>
      )}
    </main>
  );
}

function MessageBubble({ message }: { message: Message }): JSX.Element {
  const isError = message.status === "error";
  const statusIcon = () => {
    if (!message.isOwn) return null;
    switch (message.status) {
      case "sending":
        return <Icon name="time" size={14} className="status-sending" />;
      case "sent":
        return <Icon name="check" size={14} className="status-sent" />;
      case "delivered":
        return <Icon name="checkmarkDone" size={14} className="status-delivered" />;
      case "read":
        return <Icon name="checkmarkDone" size={14} className="status-read" />;
      case "failed":
        return <Icon name="alert" size={14} className="status-failed" />;
      default:
        return null;
    }
  };

  return (
    <div className={`message-bubble ${message.isOwn ? "own" : "other"} ${isError ? "error" : ""}`}>
      <div className="message-content">
        {isError ? (
          <span className="message-error">{message.error}</span>
        ) : (
          <p className="message-text">{message.plaintext ?? "Decrypting…"}</p>
        )}
      </div>
      <div className="message-meta">
        <time className="message-time" dateTime={message.createdAt}>
          {formatTime(message.createdAt)}
        </time>
        {message.isOwn && statusIcon()}
      </div>
    </div>
  );
}