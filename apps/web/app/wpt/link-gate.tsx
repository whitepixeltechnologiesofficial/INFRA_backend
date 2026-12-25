"use client";

// The screen a browser sees before it is linked to a phone.
//
// 1. Make a random linking token and a QR code for it.
// 2. Register the token on the backend's "/linking" socket channel (BE-6.1).
// 3. The phone scans the QR and calls POST /linking/scan.
// 4. The backend pushes "accountLinked" with this browser's tokens.
// 5. Save the session and tell the parent (onLinked).
// The QR refreshes itself every ~55 s (backend TTL is 60 s, TAD §12.1).

import { useCallback, useEffect, useState, type JSX } from "react";
import QRCode from "qrcode";
import { io } from "socket.io-client";
import { BACKEND_URL, SOCKET_PATH } from "../lib/config";
import { LINK_TOKEN_TTL_MS, generateLinkToken, linkQrText } from "../lib/link-code";
import { openBrowserStorage } from "@wpt/messaging/idb";
import { SignalEngine } from "@wpt/crypto";
import { APP_NAME } from "@wpt/shared";
import { STORAGE } from "../lib/client";
import { saveWebSession, type WebSession } from "../lib/web-session";
import { LinkingScreen } from "./linking-screen";
import { Seal } from "./seal";
import { Icon } from "./icons";

/** Refresh a little before the backend's 60 s expiry so the shown QR is always valid. */
const REFRESH_AFTER_MS = LINK_TOKEN_TTL_MS - 5_000;

type GateStatus = "connecting" | "ready" | "linking" | "offline" | "storage";

function isLinkedPayload(v: unknown): v is WebSession {
  const p = v as Partial<WebSession> | null;
  return (
    !!p &&
    typeof p.accessToken === "string" &&
    typeof p.refreshToken === "string" &&
    typeof p.userId === "string" &&
    typeof p.deviceId === "string" &&
    typeof p.sessionId === "string"
  );
}

/**
 * This browser's own encryption identity (TAD 8.6): made here, the private
 * half never leaves the browser's encrypted storage. Always a new one: what an
 * earlier account left behind is removed first.
 */
let identity: Promise<{ identityPublicKey: string; signingPublicKey: string }> | null = null;
function browserIdentity(): NonNullable<typeof identity> {
  identity ??= (async () => {
    await (await openBrowserStorage(STORAGE)).destroy();
    const store = await openBrowserStorage(STORAGE);
    const refuse = () => Promise.reject(new Error("not linked"));
    const id = await new SignalEngine({ storage: store.kv, transport: { upload: refuse, countOneTimePreKeys: refuse, fetchBundle: refuse } }).publicIdentity();
    store.close();
    return { identityPublicKey: id.identityKey, signingPublicKey: id.signingPublicKey };
  })();
  identity.catch(() => (identity = null));
  return identity;
}

export function LinkGate({ onLinked }: { onLinked: (session: WebSession) => void }): JSX.Element {
  const [generation, setGeneration] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<GateStatus>("connecting");
  const [deadline, setDeadline] = useState<number>(0);
  const [now, setNow] = useState<number>(() => Date.now());

  const regenerate = useCallback(() => setGeneration((g) => g + 1), []);

  // One token + one socket per generation.
  useEffect(() => {
    let finished = false;
    const token = generateLinkToken();
    // Asked for on every connect below; the keys are made once.
    const keys = browserIdentity();
    setStatus("connecting");
    setQrDataUrl(null);
    setDeadline(Date.now() + REFRESH_AFTER_MS);

    QRCode.toDataURL(linkQrText(token), {
      margin: 1,
      width: 260,
      errorCorrectionLevel: "M",
    })
      .then((url) => {
        if (!finished) setQrDataUrl(url);
      })
      .catch(() => {
        if (!finished) setStatus("offline");
      });

    const socket = io(`${BACKEND_URL}/linking`, {
      path: SOCKET_PATH,
      transports: ["websocket"],
      reconnection: true,
      forceNew: true,
    });

    // "connect" also fires after every reconnect: register again with the SAME
    // token (the backend allows that within the TTL and re-sends a finished link).
    socket.on("connect", () => {
      keys
        .then((k) =>
          socket.emit("register", { token, ...k }, (ack?: { ok: boolean; error?: string }) => {
            if (!finished) setStatus(ack?.ok ? "ready" : "offline");
          }),
        )
        .catch(() => !finished && setStatus("storage"));
    });

    socket.on("connect_error", () => {
      if (!finished) setStatus("offline");
    });

    socket.on("accountLinked", (payload: unknown) => {
      if (finished || !isLinkedPayload(payload)) return;
      finished = true;
      const session: WebSession = {
        accessToken: payload.accessToken,
        refreshToken: payload.refreshToken,
        userId: payload.userId,
        deviceId: payload.deviceId,
        sessionId: payload.sessionId,
      };
      saveWebSession(session);
      identity = null; // the next link makes new keys
      setStatus("linking");
      socket.disconnect();
      // Show "Phone approved" briefly, then open the app.
      window.setTimeout(() => onLinked(session), 1200);
    });

    socket.on("linkExpired", () => {
      if (!finished) regenerate();
    });

    const refreshTimer = window.setTimeout(() => {
      if (!finished) regenerate();
    }, REFRESH_AFTER_MS);

    return () => {
      finished = true;
      window.clearTimeout(refreshTimer);
      socket.disconnect();
    };
  }, [generation, onLinked, regenerate]);

  // Countdown clock.
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  if (status === "linking") return <LinkingScreen />;

  const secondsLeft = Math.max(0, Math.ceil((deadline - now) / 1000));

  return (
    <main className="linking" aria-labelledby="link-title">
      <div className="linking-inner">
        <div className="linking-mark">
          <Seal />
        </div>
        <h1 id="link-title" className="linking-title">
          Use {APP_NAME} on this computer
        </h1>
        <p className="linking-sub">Link this browser from your phone. You need the phone app first; there is no sign-up here.</p>
        <div className="linking-steps">
          <div className="linking-step">
            <Icon name="phone" size={18} />
            Open {APP_NAME} on your phone
          </div>
          <div className="linking-step">
            <Icon name="settings" size={18} />
            Go to Settings › Linked devices
          </div>
          <div className="linking-step">
            <Icon name="qr" size={18} />
            Point your phone at this QR code and confirm
          </div>
        </div>
        <div
          data-testid="qr-box"
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            gap: 10,
            marginTop: 20,
          }}
        >
          {status === "storage" ? (
            <div className="linking-step is-pending" role="alert">This browser blocks storage. Turn off private mode, then reload.</div>
          ) : status === "offline" ? (
            <div className="linking-step is-pending" role="alert">
              Can&apos;t reach {APP_NAME} right now.{" "}
              <button type="button" onClick={regenerate} style={{ textDecoration: "underline" }}>
                Try again
              </button>
            </div>
          ) : qrDataUrl && status === "ready" ? (
            <>
              <img
                src={qrDataUrl}
                alt="Linking code"
                width={260}
                height={260}
                style={{ borderRadius: 12, background: "#fff", padding: 8 }}
              />
              <div className="linking-step">New code in {secondsLeft}s</div>
            </>
          ) : (
            <div className="linking-step is-pending">Preparing a secure code…</div>
          )}
        </div>
      </div>
    </main>
  );
}
