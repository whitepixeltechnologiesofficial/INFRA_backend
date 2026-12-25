/**
 * The one live connection from this browser to the backend. Everything arrives
 * here: messages, status, presence, calls, and "you are logged out".
 *
 * - force_logout ends the session (a newer browser linked, or a new phone).
 * - A browser that was closed when it was logged out finds out on its next
 *   connect ("Session revoked", TAD 9.5).
 * - An expired access token is refreshed and the socket reconnects by itself.
 */
import { io, type Socket } from "socket.io-client";
import { BACKEND_URL, SOCKET_PATH } from "./config";
import { endSession, refreshSession } from "./api-client";
import { loadWebSession } from "./web-session";

const SESSION_OVER = new Set([
  "Authentication required", "Session revoked", "Session not found", "Session userId mismatch", "Token userId mismatch", "Token deviceId mismatch",
]);

/** Not connected yet: start listening first, then call connect(). */
export function createMainSocket(): Socket {
  const s = io(BACKEND_URL, {
    path: SOCKET_PATH,
    transports: ["websocket", "polling"],
    autoConnect: false,
    forceNew: true,
    // A function, so every (re)connect sends the LATEST token from storage.
    auth: (cb) => {
      const c = loadWebSession();
      cb(c ? { token: c.accessToken, userId: c.userId, deviceId: c.deviceId } : {});
    },
  });
  let closed = false;
  s.on("force_logout", () => endSession());
  s.on("connect_error", (err: Error) => {
    if (SESSION_OVER.has(err.message)) return endSession();
    if (err.message !== "Invalid token") return; // network: socket.io tries again itself
    const current = loadWebSession();
    if (!current) return endSession();
    // A refused handshake is not retried by socket.io, so reconnect ourselves.
    void refreshSession(current).then((next) => {
      if (closed || !next) return;
      window.setTimeout(() => !closed && s.connect(), next.accessToken === current.accessToken ? 5000 : 0);
    });
  });
  // The server closed the line (restart): socket.io does not retry that by itself.
  s.on("disconnect", (reason) => {
    if (reason === "io server disconnect" && !closed && loadWebSession()) window.setTimeout(() => !closed && s.connect(), 2000);
    if (reason === "io client disconnect") closed = true;
  });
  return s;
}
