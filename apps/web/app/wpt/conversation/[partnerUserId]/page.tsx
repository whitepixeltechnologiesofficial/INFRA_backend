"use client";

// S4-B6 — Conversation page (dynamic route for a specific partner)
//
// This must be a Client Component: the Web session lives in localStorage, and
// `loadWebSession()` returns null on the server. The page resolves the partner
// from either the existing chat list (people you have messaged) or the synced
// contacts list (the New Chat case — a contact with no history yet).

import { useEffect, useState, type JSX } from "react";
import { useParams, useRouter } from "next/navigation";
import { loadWebSession, type WebSession } from "@/lib/web-session";
import { getChatList, getMyMatches } from "@/lib/api";
import { Conversation } from "@/wpt/conversation";
import { Icon } from "@/wpt/icons";

interface Partner {
  userId: string;
  name: string;
  photo?: string;
}

type PageState = "loading" | "ready" | "missing";

export default function ConversationPage(): JSX.Element {
  const router = useRouter();
  const params = useParams<{ partnerUserId: string }>();
  const partnerUserId =
    typeof params?.partnerUserId === "string" ? params.partnerUserId : "";

  const [session, setSession] = useState<WebSession | null>(null);
  const [partner, setPartner] = useState<Partner | null>(null);
  const [state, setState] = useState<PageState>("loading");

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const current = loadWebSession();
      if (!current) {
        router.replace("/");
        return;
      }
      if (!partnerUserId) {
        if (!cancelled) setState("missing");
        return;
      }

      if (!cancelled) setSession(current);

      // A partner can come from the chat list (existing thread) or from the
      // phone-synced contacts (first message / New Chat).
      const [chats, contacts] = await Promise.allSettled([
        getChatList(current.accessToken),
        getMyMatches(current.accessToken),
      ]);

      const fromChats =
        chats.status === "fulfilled"
          ? chats.value.conversations?.find((c) => c.userId === partnerUserId)
          : undefined;
      const fromContacts =
        contacts.status === "fulfilled"
          ? contacts.value.matches?.find((m) => m.userId === partnerUserId)
          : undefined;

      const resolved: Partner | undefined =
        fromChats ?? (fromContacts ? { ...fromContacts } : undefined);

      if (cancelled) return;
      if (resolved) {
        setPartner({
          userId: resolved.userId,
          name: resolved.name,
          photo: resolved.photo,
        });
        setState("ready");
      } else {
        setState("missing");
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [partnerUserId, router]);

  if (state === "loading" || (state === "ready" && (!session || !partner))) {
    return (
      <main className="conversation" aria-busy="true">
        <div className="conversation-body">
          <div className="conversation-loading">Loading conversation…</div>
        </div>
      </main>
    );
  }

  if (state === "missing" || !session || !partner) {
    return (
      <main className="conversation" aria-labelledby="conv-missing-title">
        <div className="conversation-body">
          <div className="conversation-empty">
            <Icon name="chatbubbles" size={48} className="conversation-empty-icon" />
            <p id="conv-missing-title" className="conversation-empty-text">
              Conversation unavailable
            </p>
            <p className="conversation-empty-hint">
              This contact is not in your synced contacts yet.
            </p>
            <button
              type="button"
              className="conversation-back-to-list"
              onClick={() => router.push("/")}
            >
              Back to chats
            </button>
          </div>
        </div>
      </main>
    );
  }

  return (
    <Conversation
      session={session}
      partnerUserId={partner.userId}
      partnerName={partner.name}
      partnerPhoto={partner.photo}
      onBack={() => router.back()}
    />
  );
}
