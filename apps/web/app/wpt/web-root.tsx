"use client";

// S4-B3/S4-B4 — TAD §12.2: Web has exactly two branches.
//   valid session -> the app (for now LinkedHome; S4-B5 makes it the chat list)
//   no session    -> the QR link screen
// There is no third route.
//
// S4-B4: when linked, also connect to the main socket namespace to
// receive force_logout (pushed when a new browser links or phone re-logs in).

import { useCallback, useEffect, useState, type JSX } from "react";
import { loadWebSession, clearWebSession, type WebSession } from "../lib/web-session";
import { LinkGate } from "./link-gate";
import { LinkedHome } from "./linked-home";
import { connectMainSocket, disconnectMainSocket, onForceLogout } from "../lib/socket";
import { runCryptoSelfCheck } from "../lib/message-crypto";

export function WebRoot(): JSX.Element | null {
  // undefined = still reading storage (first render on the client)
  const [session, setSession] = useState<WebSession | null | undefined>(undefined);

  // S4-B7: dev-only crypto self-check in the browser console
  useEffect(() => {
    if (process.env.NODE_ENV === "development") {
      void runCryptoSelfCheck();
    }
  }, []);

  useEffect(() => {
    const s = loadWebSession();
    setSession(s);
    if (s) connectMainSocket();
    return () => {
      if (s) disconnectMainSocket();
    };
  }, []);

  // Listen for force_logout from server (another browser linked, or phone re-login)
  useEffect(() => {
    if (!session) return;
    const cleanup = onForceLogout(() => {
      console.log("[web-root] force_logout received");
      // S4-B4/B8: evict the stored token too. Without this, a refresh would
      // restore the browser that another device just forced out.
      clearWebSession();
      setSession(null);
    });
    return cleanup;
  }, [session]);

  const handleLinked = useCallback((s: WebSession) => {
    setSession(s);
    connectMainSocket();
  }, []);
  const handleLoggedOut = useCallback(() => {
    disconnectMainSocket();
    setSession(null);
  }, []);

  if (session === undefined) return null;
  if (session) return <LinkedHome session={session} onLoggedOut={handleLoggedOut} />;
  return <LinkGate onLinked={handleLinked} />;
}