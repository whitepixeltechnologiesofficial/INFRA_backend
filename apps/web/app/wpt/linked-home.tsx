"use client";

// S4-B3 — What a linked browser shows for now. S4-B5 replaces this with the
// real chat list. "Log out" ends this browser's session (POST /linking/logoff).

import { useState, type JSX } from "react";
import { API_BASE } from "../lib/config";
import { clearWebSession, type WebSession } from "../lib/web-session";
import { Seal } from "./seal";
import { Icon } from "./icons";

export function LinkedHome({
  session,
  onLoggedOut,
}: {
  session: WebSession;
  onLoggedOut: () => void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);

  const logOut = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // Tell the backend; even if this fails (offline, already revoked),
      // this browser forgets the session.
      await fetch(`${API_BASE}/linking/logoff`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.accessToken}`,
        },
        body: "{}",
      });
    } catch {
      /* ignore */
    } finally {
      clearWebSession();
      setBusy(false);
      onLoggedOut();
    }
  };

  return (
    <main className="linking" aria-labelledby="linked-title">
      <div className="linking-inner">
        <div className="linking-mark">
          <Seal />
        </div>
        <h1 id="linked-title" className="linking-title">
          This browser is linked
        </h1>
        <p className="linking-sub">Your chats will appear here (S4-B5).</p>
        <div className="linking-steps">
          <div className="linking-step" data-testid="linked-device">
            <Icon name="desktop" size={18} />
            Device {session.deviceId.slice(0, 8)}…
          </div>
        </div>
        <div style={{ marginTop: 20 }}>
          <button type="button" className="linking-step" onClick={logOut} disabled={busy}>
            <Icon name="logOut" size={18} />
            {busy ? "Logging out…" : "Log out"}
          </button>
        </div>
      </div>
    </main>
  );
}
