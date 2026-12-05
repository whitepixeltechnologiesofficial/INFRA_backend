"use client";

// S4-B3 — TAD §12.2: Web has exactly two branches.
//   valid session -> the app (for now LinkedHome; S4-B5 makes it the chat list)
//   no session    -> the QR link screen
// There is no third route.

import { useCallback, useEffect, useState, type JSX } from "react";
import { loadWebSession, type WebSession } from "../lib/web-session";
import { LinkGate } from "./link-gate";
import { LinkedHome } from "./linked-home";

export function WebRoot(): JSX.Element | null {
  // undefined = still reading storage (first render on the client)
  const [session, setSession] = useState<WebSession | null | undefined>(undefined);

  useEffect(() => {
    setSession(loadWebSession());
  }, []);

  const handleLinked = useCallback((s: WebSession) => setSession(s), []);
  const handleLoggedOut = useCallback(() => setSession(null), []);

  if (session === undefined) return null;
  if (session) return <LinkedHome session={session} onLoggedOut={handleLoggedOut} />;
  return <LinkGate onLinked={handleLinked} />;
}
