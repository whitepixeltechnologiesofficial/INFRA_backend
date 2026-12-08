"use client";

// S4-B5/S4-B6 — Web chat list (matching Phase 5 prototype)

import { useEffect, useState, type JSX } from "react";
import { useRouter } from "next/navigation";
import { loadWebSession, type WebSession } from "../lib/web-session";
import { getChatList, type Conversation } from "../lib/api";
import { Seal } from "./seal";
import { Icon } from "./icons";

export function ChatList({
  session,
  onLoggedOut,
}: {
  session: WebSession;
  onLoggedOut: () => void;
}): JSX.Element {
  const router = useRouter();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNewChat, setShowNewChat] = useState(false);

  useEffect(() => {
    load();
  }, [session.accessToken]);

  const load = async () => {
    try {
      const data = await getChatList(session.accessToken);
      setConversations(data.conversations ?? []);
    } catch (err) {
      console.error("Failed to load chat list:", err);
    } finally {
      setLoading(false);
    }
  };

  const logOut = async () => {
    try {
      await fetch(`${process.env.NEXT_PUBLIC_BACKEND_URL}/api/v1/linking/logoff`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: "{}",
      });
    } catch {
      /* ignore */
    }
    onLoggedOut();
  };

  const openConversation = (partnerUserId: string) => {
    router.push(`/wpt/conversation/${partnerUserId}`);
  };

  if (loading) {
    return (
      <main className="chat-list" aria-labelledby="chat-title">
        <div className="chat-list-inner">
          <div className="chat-list-loading">Loading chats…</div>
        </div>
      </main>
    );
  }

  return (
    <main className="chat-list" aria-labelledby="chat-title">
      <header className="chat-list-header">
        <div className="chat-list-header-left">
          <Seal />
          <h1 id="chat-title" className="chat-list-title">Sealine</h1>
        </div>
        <button
          type="button"
          className="chat-list-header-btn"
          onClick={() => setShowNewChat(true)}
          aria-label="New chat"
        >
          <Icon name="chatbubbles" size={24} />
        </button>
      </header>

      <div className="chat-list-body">
        {conversations.length === 0 ? (
          <div className="chat-list-empty">
            <Icon name="chatbubbles" size={48} className="chat-list-empty-icon" />
            <p className="chat-list-empty-text">No conversations yet</p>
            <button
              type="button"
              className="chat-list-empty-btn"
              onClick={() => setShowNewChat(true)}
            >
              <Icon name="personAdd" size={18} /> New Chat
            </button>
          </div>
        ) : (
          <ul className="chat-list-items" role="list">
            {conversations.map((conv) => (
              <li key={conv.userId}>
                <button
                  type="button"
                  className="chat-list-item"
                  onClick={() => openConversation(conv.userId)}
                >
                  <div className="chat-list-item-avatar">
                    {conv.photo ? (
                      <img src={conv.photo} alt="" width={40} height={40} />
                    ) : (
                      <div className="chat-list-item-avatar-placeholder">
                        <Icon name="person" size={20} />
                      </div>
                    )}
                  </div>
                  <div className="chat-list-item-content">
                    <div className="chat-list-item-header">
                      <span className="chat-list-item-name">{conv.name}</span>
                      <time className="chat-list-item-time" dateTime={conv.lastMessageAt}>
                        {formatTime(conv.lastMessageAt)}
                      </time>
                    </div>
                    <p className="chat-list-item-preview">
                      {conv.about ?? "No status"}
                    </p>
                    {conv.unreadCount > 0 && (
                      <span className="chat-list-item-badge">{conv.unreadCount}</span>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <footer className="chat-list-footer">
        <button type="button" className="chat-list-footer-btn" onClick={logOut}>
          <Icon name="logOut" size={18} /> Log out
        </button>
      </footer>

      {showNewChat && (
        <NewChatPanel
          onClose={() => setShowNewChat(false)}
          onContactSelect={() => setShowNewChat(false)}
        />
      )}
    </main>
  );
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "now";
  if (diffMins < 60) return `${diffMins}m`;
  if (diffHours < 24) return `${diffHours}h`;
  if (diffDays < 7) return `${diffDays}d`;
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

// S4-B5/S4-B6 — New Chat panel (contacts from phone sync, no invite)
function NewChatPanel({
  onClose,
  onContactSelect,
}: {
  onClose: () => void;
  onContactSelect: () => void;
}): JSX.Element {
  const router = useRouter();
  const [matches, setMatches] = useState<ContactMatch[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Load synced contacts directly from backend (no localStorage needed)
  useEffect(() => {
    loadContacts();
  }, []);

  const loadContacts = async () => {
    setLoading(true);
    setError(null);
    try {
      const session = loadWebSession();
      if (!session) throw new Error("No session");

      const data = await fetch("/api/contacts/my-matches", {
        method: "GET",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
        },
      }).then((r) => r.json());

      setMatches(data.matches ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load contacts");
    } finally {
      setLoading(false);
    }
  };

  const openConversation = (partnerUserId: string) => {
    onClose();
    onContactSelect();
    router.push(`/wpt/conversation/${partnerUserId}`);
  };

  if (loading) {
    return (
      <div className="new-chat-overlay" onClick={onClose}>
        <div className="new-chat-panel" onClick={(e) => e.stopPropagation()}>
          <div className="new-chat-loading">Loading contacts…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="new-chat-overlay" onClick={onClose}>
      <div className="new-chat-panel" onClick={(e) => e.stopPropagation()}>
        <header className="new-chat-header">
          <h2>New Chat</h2>
          <button type="button" className="new-chat-close" onClick={onClose}>
            <Icon name="close" size={24} />
          </button>
        </header>

        {error && <div className="new-chat-error">{error}</div>}

        {matches.length === 0 ? (
          <div className="new-chat-empty">
            <Icon name="people" size={48} />
            <p>No contacts on Sealine yet</p>
            <p className="new-chat-hint">
              Contacts appear here when your phone syncs them
            </p>
          </div>
        ) : (
          <ul className="new-chat-list" role="list">
            {matches.map((match, idx) => (
              <li key={match.phoneHash ?? idx} className="new-chat-item">
                <div className="new-chat-avatar">
                  {match.photo ? (
                    <img src={match.photo} alt="" width={40} height={40} />
                  ) : (
                    <div className="new-chat-avatar-placeholder">
                      <Icon name="person" size={20} />
                    </div>
                  )}
                </div>
                <div className="new-chat-info">
                  <span className="new-chat-name">{match.name}</span>
                  <span className="new-chat-status">{match.about ?? ""}</span>
                </div>
                <button
                  type="button"
                  className="new-chat-start"
                  onClick={() => openConversation(match.userId)}
                >
                  <Icon name="chatbubbles" size={20} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// Type for contact match (matches backend response)
interface ContactMatch {
  phoneHash: string;
  userId: string;
  name: string;
  photo?: string;
  about?: string;
}