// S4-B4 — Shared socket.io connection for the main namespace.
// Web connects here when it has a valid session to receive force_logout
// (pushed when a new browser links, or when the phone re-logs-in).

import { io, type Socket } from "socket.io-client";
import { BACKEND_URL, SOCKET_PATH } from "./config";
import { loadWebSession } from "./web-session";

let socket: Socket | null = null;
let connected = false;

export function connectMainSocket(): Socket | null {
  const session = loadWebSession();
  if (!session) return null;

  if (socket && connected) return socket;

  socket = io(BACKEND_URL, {
    path: SOCKET_PATH,
    transports: ["websocket"],
    auth: {
      token: session.accessToken,
      userId: session.userId,
      deviceId: session.deviceId,
    },
    reconnection: true,
  });

  socket.on("connect", () => {
    connected = true;
    console.log("[web-socket] connected, deviceId:", session.deviceId);
  });

  socket.on("disconnect", (reason) => {
    connected = false;
    console.log("[web-socket] disconnected:", reason);
  });

  socket.on("connect_error", (err) => {
    console.error("[web-socket] connect_error:", err.message);
  });

  return socket;
}

export function disconnectMainSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
    connected = false;
  }
}

export function isMainSocketConnected(): boolean {
  return connected;
}

export function getMainSocket(): Socket | null {
  return socket;
}

export function onForceLogout(handler: () => void): () => void {
  const s = getMainSocket();
  if (!s) return () => {};
  s.on("force_logout", handler);
  return () => s.off("force_logout", handler);
}