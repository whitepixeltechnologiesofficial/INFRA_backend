// providers/SessionProvider.tsx
// §7.3 — Root provider. Wires session management + force_logout socket
// so both are active from the moment the app mounts.
import React, { createContext, useContext, ReactNode } from 'react';
import { useSession } from '@/hooks/useSession';
import { useForceLogout } from '@/hooks/useForceLogout';

type SessionContextType = ReturnType<typeof useSession>;

const SessionContext = createContext<SessionContextType | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useSession();

  // When a force_logout arrives (handoff on another device), the session
  // is cleared silently and AuthGate (app/_layout.tsx) shows the splash.
  useForceLogout(session.userId, session.deviceId, session.silentLogout);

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