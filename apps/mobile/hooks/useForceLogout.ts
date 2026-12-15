// hooks/useForceLogout.ts
// §7.3 — Force logout listener (ONB-1.7).
//
// Listens on the app's live connection (lib/realtime.ts, S4-C5) once the
// user has a valid session (userId + deviceId). On receiving `force_logout`
// from the server (pushed after a handoff transaction commits), it calls
// onForceLogout, which clears the session SILENTLY. PRD 5.2/5.3: the old
// phone shows NO warning and goes back to the SPLASH screen. The AuthGate in
// app/_layout.tsx does the navigation as soon as the session becomes
// logged-out.
//
// SECURITY: lib/realtime.ts passes the JWT access token in the handshake auth
// so the server can verify the connection belongs to a legitimate session.

import { useEffect, useRef } from 'react';
import * as SecureStore from 'expo-secure-store';
import { connectRealtime, disconnectRealtime } from '@/lib/realtime';

export function useForceLogout(
  userId: string | null,
  deviceId: string | null,
  onForceLogout: () => Promise<void>,
) {
  // Keep the latest callback without reconnecting the socket on every render.
  const onForceLogoutRef = useRef(onForceLogout);
  onForceLogoutRef.current = onForceLogout;

  useEffect(() => {
    if (!userId || !deviceId) return;

    const socket = connectRealtime(userId, deviceId);

    // §7.3 — force_logout received: old device was superseded.
    const onForce = async () => {
      // This socket speaks for the identity captured in `deviceId`. If the
      // store now holds a different device, this device re-logged in after
      // the push was queued — honouring it would wipe the session the user
      // just created (self-inflicted logout on the same phone).
      const currentDeviceId = await SecureStore.getItemAsync('deviceId');
      if (currentDeviceId !== deviceId) return;

      // Silent: no Alert, no message. AuthGate sends the phone to splash.
      await onForceLogoutRef.current();
    };
    socket.on('force_logout', onForce);

    return () => {
      socket.off('force_logout', onForce);
      disconnectRealtime();
    };
  }, [userId, deviceId]);
}