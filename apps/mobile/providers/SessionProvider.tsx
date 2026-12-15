// providers/SessionProvider.tsx
// §7.3 — Root provider. Wires session management + force_logout socket
// so both are active from the moment the app mounts.
import React, { createContext, useContext, useEffect, ReactNode } from 'react';
import { useSession } from '@/hooks/useSession';
import { useForceLogout } from '@/hooks/useForceLogout';
import { onSessionEnded } from '@/lib/api';
import { loadContacts } from '@/lib/contacts-sync';
import { startMessaging } from '@/lib/messaging';
import { registerPushToken } from '@/lib/push';
import { connectRealtime } from '@/lib/realtime';

type SessionContextType = ReturnType<typeof useSession>;

const SessionContext = createContext<SessionContextType | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useSession();

  // When a force_logout arrives (handoff on another device), the session
  // is cleared silently and AuthGate (app/_layout.tsx) shows the splash.
  useForceLogout(session.userId, session.deviceId, session.silentLogout);

  // S4-C4: the refresh token was refused (lib/api.ts) -> same silent logout.
  const { silentLogout } = session;
  useEffect(() => onSessionEnded(() => void silentLogout()), [silentLogout]);

  // S4-C5: load this account's contacts + chats, then send and receive messages
  // on the same live connection useForceLogout uses.
  const { userId, deviceId } = session;
  useEffect(() => {
    if (!userId || !deviceId) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    void loadContacts()
      .then(() => startMessaging(userId, connectRealtime(userId, deviceId)))
      .then((s) => {
        if (cancelled) s();
        else stop = s;
      })
      // S4-C8: register this phone's push token (skipped quietly where not available).
      .then(() => (cancelled ? undefined : registerPushToken()))
      .then((r) => {
        if (r && r !== 'registered') console.log(`[push] token not registered: ${r}`);
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [userId, deviceId]);

  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSessionContext() {
  const context = useContext(SessionContext);
  if (context === undefined) {
    throw new Error('useSessionContext must be used within a SessionProvider');
  }
  return context;
}
