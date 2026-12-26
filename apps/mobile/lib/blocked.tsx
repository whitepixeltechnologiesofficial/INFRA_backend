// People this account blocked. One list for all screens.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { authPost } from './api';
import { useMaybeApp } from './app';

export type BlockedPerson = { blockedPhoneHash: string; userId: string | null; name: string | null };
type Blocked = {
  list: BlockedPerson[];
  has: (userId: string) => boolean;
  block: (userId: string) => Promise<void>;
  unblock: (who: { userId?: string | null; blockedPhoneHash?: string }) => Promise<void>;
  reload: () => Promise<void>;
};
const Ctx = createContext<Blocked | null>(null);
export const useBlocked = (): Blocked => useContext(Ctx)!;

export function BlockedProvider({ children }: { children: ReactNode }) {
  const app = useMaybeApp();
  const user = app?.session.userId;
  const [list, setList] = useState<BlockedPerson[]>([]);
  const reload = useCallback(async () => setList((await authPost<{ blocked: BlockedPerson[] }>('/blocks/list')).blocked), []);
  useEffect(() => {
    setList([]);
    if (user) void reload().catch(() => undefined);
  }, [user, reload]);
  const value = useMemo<Blocked>(() => ({
    list,
    reload,
    has: (id) => list.some((b) => b.userId === id),
    block: async (userId) => (await authPost('/blocks/block', { userId }), reload()),
    unblock: async (w) => (await authPost('/blocks/unblock', w.userId ? { userId: w.userId } : { blockedPhoneHash: w.blockedPhoneHash }), reload()),
  }), [list, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
