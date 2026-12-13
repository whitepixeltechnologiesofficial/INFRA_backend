// lib/realtime.ts
//
// S4-C5 — The ONE live connection (socket.io, path /realtime) from this phone
// to the backend. hooks/useForceLogout.ts listens on it for force_logout;
// lib/messaging.ts listens for messages (and, from S4-C6, message status).
// One socket instead of two: the backend pushes every message to every socket
// of the device, so two sockets would mean every message twice.
//
// Every (re)connect sends the LATEST access token. When the backend refuses
// the token as expired ("Invalid token"), the token is refreshed (lib/api.ts)
// and the socket reconnects by itself.

import { io, type Socket } from 'socket.io-client';
import * as SecureStore from 'expo-secure-store';
import { BACKEND_URL, refreshAccessToken } from './api';

let socket: Socket | null = null;
let owner: string | null = null; // `${userId}:${deviceId}`

/** Open the connection for this user + device (once). */
export function connectRealtime(userId: string, deviceId: string): Socket {
  const key = `${userId}:${deviceId}`;
  if (socket && owner === key) return socket;
  disconnectRealtime();

  const s = io(BACKEND_URL, {
    // The server attaches Socket.IO to the "/realtime" HTTP path on the
    // default namespace (apps/backend/src/app.ts).
    path: '/realtime',
    transports: ['websocket', 'polling'],
    reconnection: true,
    auth: (cb) => {
      void SecureStore.getItemAsync('accessToken').then((token) => cb({ userId, deviceId, token }));
    },
  });

  s.on('connect_error', (err: Error) => {
    if (err.message !== 'Invalid token') {
      console.warn('Socket connection error:', err.message);
      return;
    }
    // A refused handshake is not retried by socket.io: refresh, then reconnect.
    void SecureStore.getItemAsync('accessToken')
      .then((stale) => refreshAccessToken(stale))
      .then((fresh) => {
        if (fresh && socket === s) s.connect();
      });
  });

  socket = s;
  owner = key;
  return s;
}

export function getRealtime(): Socket | null {
  return socket;
}

export function disconnectRealtime(): void {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
  owner = null;
}