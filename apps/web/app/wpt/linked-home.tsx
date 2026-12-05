"use client";

// S4-B5 — Linked web home: chat list (replaces placeholder)

import { type JSX } from "react";
import { type WebSession, clearWebSession } from "../lib/web-session";
import { ChatList } from "./chat-list";

export function LinkedHome({
  session,
  onLoggedOut,
}: {
  session: WebSession;
  onLoggedOut: () => void;
}): JSX.Element {
  const handleLoggedOut = () => {
    clearWebSession();
    onLoggedOut();
  };

  return <ChatList session={session} onLoggedOut={handleLoggedOut} />;
}