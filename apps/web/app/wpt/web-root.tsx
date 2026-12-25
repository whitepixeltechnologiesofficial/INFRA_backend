"use client";
/**
 * Web has two branches (TAD 12.2): linked = the app, not linked = the QR code.
 *
 * Only one tab may run the app at a time: two tabs would use the same
 * encryption state at once and break it. A second tab offers to take over.
 */
import { useCallback, useEffect, useState, type JSX } from "react";
import { APP_NAME } from "@wpt/shared";
import { onSessionEnded } from "../lib/api-client";
import { AppProvider } from "../lib/client";
import { SESSION_KEY, loadWebSession, type WebSession } from "../lib/web-session";
import { ChatApp } from "./chat-app";
import { LinkGate } from "./link-gate";
import { applyTheme, loadTheme } from "./panels";
import { ToolsProvider } from "./ui";

type Turn = "waiting" | "mine" | "lost";
/** Holds the browser-wide lock while this tab is the active one. */
function useSingleTab(): { turn: Turn; take: () => void } {
  const [turn, setTurn] = useState<Turn>("waiting");
  const [steal, setSteal] = useState(0);
  useEffect(() => {
    if (!navigator.locks) return setTurn("mine");
    let release: () => void = () => undefined;
    let dead = false;
    const name = "sealine-active-tab";
    const hold = () => new Promise<void>((ok) => {
      release = ok;
      if (dead) ok();
      else setTurn("mine");
    });
    const run = steal > 0 ? navigator.locks.request(name, { steal: true }, hold) : navigator.locks.request(name, { ifAvailable: true }, (l) => (l ? hold() : void setTurn("lost")));
    // Another tab took it.
    run.catch(() => !dead && setTurn("lost"));
    return () => {
      dead = true;
      release();
    };
  }, [steal]);
  return { turn, take: () => setSteal((n) => n + 1) };
}

export function WebRoot(): JSX.Element | null {
  // undefined = still reading storage
  const [session, setSession] = useState<WebSession | null | undefined>(undefined);
  const { turn, take } = useSingleTab();

  useEffect(() => {
    applyTheme(loadTheme());
    const media = window.matchMedia("(prefers-color-scheme: light)");
    const again = () => applyTheme(loadTheme());
    media.addEventListener("change", again);
    return () => media.removeEventListener("change", again);
  }, []);
  useEffect(() => {
    if (turn === "mine") setSession(loadWebSession());
  }, [turn]);
  // Logged out here, by the phone, or by a newer browser. The linking screen
  // that comes next deletes the chats and keys first thing (shared computers).
  useEffect(() => onSessionEnded(() => setSession(null)), []);
  useEffect(() => {
    const f = (e: StorageEvent) => e.key === SESSION_KEY && e.newValue === null && setSession(null);
    window.addEventListener("storage", f);
    return () => window.removeEventListener("storage", f);
  }, []);
  const linked = useCallback((s: WebSession) => setSession(s), []);

  if (turn === "lost") {
    return (
      <main className="linking"><div className="linking-inner">
        <h1 className="linking-title">{APP_NAME} is open in another tab</h1>
        <p className="linking-sub">Only one tab can be used at a time.</p>
        <button type="button" className="btn btn-primary" style={{ marginTop: 18 }} onClick={take} autoFocus>Use it here</button>
      </div></main>
    );
  }
  if (turn === "waiting" || session === undefined) return null;
  return <ToolsProvider>{session ? <AppProvider key={session.sessionId} session={session}><ChatApp /></AppProvider> : <LinkGate onLinked={linked} />}</ToolsProvider>;
}
