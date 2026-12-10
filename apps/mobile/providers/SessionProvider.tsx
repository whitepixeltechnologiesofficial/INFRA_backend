// providers/SessionProvider.tsx
// §7.3 — Root provider. Wires session management + force_logout socket
// so both are active from the moment the app mounts.
import React, { createContext, useContext, useEffect, ReactNode } from 'react';
import { useSession } from '@/hooks/useSession';
import { useForceLogout } from '@/hooks/useForceLogout';
import { onSessionEnded } from '@/lib/api';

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