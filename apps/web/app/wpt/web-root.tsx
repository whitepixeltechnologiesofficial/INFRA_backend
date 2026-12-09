"use client";
// S4-B3/S4-B4 — TAD §12.2: Web has exactly two branches.
//   valid session -> the app (the chat list since S4-B5)
//   no session    -> the QR link screen
// There is no third route.
//
// S4-B4: one browser at a time. The session ends (and this screen goes back
// to the QR code) when:
// - the backend pushes force_logout (a newer browser linked, or the phone
//   logged in again),
// - the backend refuses the socket because the session was revoked while
//   this browser was closed,
// - the refresh token is no longer valid,
// - another tab of this browser logged out.
import { useCallback, useEffect, useState, type JSX } from "react";
import { SESSION_KEY, loadWebSession, type WebSession } from "../lib/web-session";
import { onSessionEnded } from "../lib/api-client";
import { connectMainSocket, disconnectMainSocket } from "../lib/socket";
import { LinkGate } from "./link-gate";
import { ChatApp } from "./chat-app";

export function WebRoot(): JSX.Element | null {
  // undefined = still reading storage (first render on the client)
  const [session, setSession] = useState<WebSession | null | undefined>(undefined);

  useEffect(() => {
    setSession(loadWebSession());
  }, []);

  // Any part of the app (socket, API calls) can end the session.
  useEffect(
    () =>
      onSessionEnded(() => {
        disconnectMainSocket();
        setSession(null);
      }),
    [],
  );

  // Another tab logged out or was logged out: follow it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SESSION_KEY && e.newValue === null) {
        disconnectMainSocket();
        setSession(null);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  // Linked: keep the live connection open.
  const sessionId = session ? session.sessionId : null;
  useEffect(() => {
    if (!sessionId) return;
    connectMainSocket();
    return () => disconnectMainSocket();
  }, [sessionId]);

  const handleLinked = useCallback((s: WebSession) => setSession(s), []);

  if (session === undefined) return null;
  if (session) return <ChatApp session={session} />;
  return <LinkGate onLinked={handleLinked} />;
}
