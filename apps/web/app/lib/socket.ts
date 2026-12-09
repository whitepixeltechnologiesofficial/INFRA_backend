// S4-B4 — The one live connection from this browser to the backend.
//
// It is how the backend tells this browser "you are logged out"
// (force_logout, pushed when a newer browser links or the phone logs in
// again) and, from S4-B6, how messages and status updates arrive.
//
// Rules this file enforces:
// - force_logout ends the session: storage is cleared, so a reload shows the
// QR screen and never the old account (PRD 5.4).
// - A browser that was CLOSED when it was logged out finds out on its next
// connect: the backend refuses the socket with "Session revoked" (TAD §9.5).
// - An expired access token is refreshed and the socket reconnects by itself.
import { io, type Socket } from "socket.io-client";
import { BACKEND_URL, SOCKET_PATH } from "./config";
import { endSession, refreshSession } from "./api-client";
import { loadWebSession } from "./web-session";
// connect_error messages from the backend (apps/backend/src/app.ts) that mean
// "this session is over" rather than "try again".
const SESSION_OVER = new Set([
"Authentication required",
"Session revoked",
"Session not found",
"Session userId mismatch",
"Token userId mismatch",
"Token deviceId mismatch",
]);
let socket: Socket | null = null;
/** Open the connection (once). Returns null when there is no session. */
export function connectMainSocket(): Socket | null {
if (socket) return socket;
if (!loadWebSession()) return null;
const s = io(BACKEND_URL, {
path: SOCKET_PATH,
transports: ["websocket"],
reconnection: true,
// A function, so every (re)connect sends the LATEST token from storage.
auth: (cb) => {
const current = loadWebSession();
cb(
current
? { token: current.accessToken, userId: current.userId, deviceId:
current.deviceId }
: {},
);
},
});
s.on("force_logout", () => {
endSession();
});
s.on("connect_error", (err: Error) => {
if (SESSION_OVER.has(err.message)) {
endSession();
return;
}
if (err.message === "Invalid token") {
// Usually the 1-hour access token expired while the tab was asleep.
// A refused handshake is not retried by socket.io, so reconnect ourselves.
const current = loadWebSession();
if (!current) {
endSession();
return;
}
void refreshSession(current).then((next) => {
if (next && next.accessToken !== current.accessToken && socket === s)
s.connect();
});
}
});
socket = s;
return s;
}
/** Close the connection (log out, or session ended). */
export function disconnectMainSocket(): void {
if (!socket) return;
socket.removeAllListeners();
socket.disconnect();
socket = null;
}
/** The open connection, or null. */
export function getMainSocket(): Socket | null {
return socket;
}
/**
* Listen to one event on the open connection. Returns the unsubscribe
* function (a no-op when there is no connection).
*/
export function onSocketEvent<T>(event: string, handler: (payload: T) => void): ()
=> void {
const s = socket;
if (!s) return () => {};
s.on(event, handler);
return () => {
s.off(event, handler);
};
}