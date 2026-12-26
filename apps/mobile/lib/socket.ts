// The one live connection from this phone to the backend.
import { io, type Socket } from 'socket.io-client';
import { BACKEND_URL, refreshSession, sessionEnded } from './api';
import { getSession } from './session';

const OVER = new Set(['Authentication required', 'Session revoked', 'Session not found', 'Session userId mismatch', 'Token userId mismatch', 'Token deviceId mismatch']);

/** Not connected yet: start listening first, then call connect(). */
export function createSocket(): { socket: Socket; close: () => void } {
  let closed = false;
  const s = io(BACKEND_URL, {
    path: '/realtime',
    transports: ['websocket', 'polling'],
    autoConnect: false,
    forceNew: true,
    // A function, so every (re)connect sends the LATEST token.
    auth: (cb) => {
      const c = getSession();
      cb(c ? { token: c.accessToken, userId: c.userId, deviceId: c.deviceId } : {});
    },
  });
  s.on('force_logout', () => sessionEnded());
  s.on('connect_error', (err: Error) => {
    if (closed) return;
    if (OVER.has(err.message)) return sessionEnded();
    if (err.message !== 'Invalid token') return; // network: socket.io tries again itself
    const now = getSession();
    if (!now) return;
    // A refused handshake is not retried by socket.io, so reconnect ourselves.
    void refreshSession(now).then((next) => {
      if (closed || !next) return;
      setTimeout(() => !closed && s.connect(), next.accessToken === now.accessToken ? 5000 : 0);
    });
  });
  s.on('disconnect', (reason) => {
    if (reason === 'io server disconnect' && !closed && getSession()) setTimeout(() => !closed && s.connect(), 2000);
  });
  return {
    socket: s,
    close: () => {
      closed = true;
      s.removeAllListeners();
      s.disconnect();
    },
  };
}
