// hooks/useForceLogout.ts
// §7.3 — Force logout listener (ONB-1.7).
//
// Connects to socket.io once the user has a valid session (userId + deviceId
// in SecureStore). On receiving `force_logout` from the server (pushed after
// a handoff transaction commits), it calls onForceLogout, which clears the
// session SILENTLY. PRD 5.2/5.3: the old phone shows NO warning and goes back
// to the SPLASH screen. The AuthGate in app/_layout.tsx does the navigation
// as soon as the session becomes logged-out.
//
// SECURITY: Passes JWT access token in handshake auth so the server can
// verify the connection belongs to a legitimate session.

import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import * as SecureStore from 'expo-secure-store';

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? 'http://localhost:4000';

export function useForceLogout(
  userId: string | null,
  deviceId: string | null,
  onForceLogout: () => Promise<void>,
) {
  const socketRef = useRef<Socket | null>(null);
  // Keep the latest callback without reconnecting the socket on every render.
  const onForceLogoutRef = useRef(onForceLogout);
  onForceLogoutRef.current = onForceLogout;

  useEffect(() => {
    if (!userId || !deviceId) return;

    let cancelled = false;

    const connect = async () => {
      const accessToken = await SecureStore.getItemAsync('accessToken');

      // The server attaches Socket.IO to the "/realtime" HTTP path (see
      // apps/backend/src/app.ts). The default namespace is used, so the path
      // must be passed as an option — not appended to the URL, which would
      // target a non-existent namespace.
      const socket = io(BACKEND_URL, {
        path: '/realtime',
        transports: ['websocket', 'polling'],
        auth: { userId, deviceId, token: accessToken },
      });

      if (cancelled) {
        socket.disconnect();
        return;
      }

      socketRef.current = socket;

      // §7.3 — force_logout received: old device was superseded.
      socket.on('force_logout', async () => {
        // This socket speaks for the identity captured in `deviceId`. If the
        // store now holds a different device, this device re-logged in after
        // the push was queued — honouring it would wipe the session the user
        // just created (self-inflicted logout on the same phone).
        const currentDeviceId = await SecureStore.getItemAsync('deviceId');
        if (currentDeviceId !== deviceId) return;

<<<<<<< HEAD
        await SecureStore.deleteItemAsync('userId');
        await SecureStore.deleteItemAsync('deviceId');
        await SecureStore.deleteItemAsync('accessToken');
        await SecureStore.deleteItemAsync('refreshToken');

        router.replace('/');
        Alert.alert(FORCE_LOGOUT_ALERT.title, FORCE_LOGOUT_ALERT.message);
=======
        // Silent: no Alert, no message. AuthGate sends the phone to splash.
        await onForceLogoutRef.current();
>>>>>>> d2021bd8b2629fb1b947e6a1a0aba0a866cf7058
      });

      socket.on('connect_error', (err) => {
        console.warn('Socket connection error:', err.message);
      });
    };

    connect();

    return () => {
      cancelled = true;
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, [userId, deviceId]);
}
