// Who is logged in on this phone. All four values are saved in ONE entry, so a
// crash can never leave a new access token next to an old refresh token.
import { useSyncExternalStore } from 'react';
import { secure } from './secure';

export type Session = { userId: string; deviceId: string; accessToken: string; refreshToken: string };
const KEY = 'session.v2';

/** undefined = still reading the key store. */
let current: Session | null | undefined;
const listeners = new Set<() => void>();
const tell = () => [...listeners].forEach((l) => l());

export const getSession = (): Session | null | undefined => current;
export const subscribeSession = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export const useSession = (): Session | null | undefined => useSyncExternalStore(subscribeSession, getSession, getSession);

export async function readSession(): Promise<Session | null> {
  try {
    const s = JSON.parse((await secure.get(KEY)) ?? 'null') as Session | null;
    return s && s.userId && s.deviceId && s.accessToken && s.refreshToken ? s : null;
  } catch {
    return null;
  }
}
export function announceSession(s: Session | null): void {
  current = s;
  tell();
}
/** Saved first, then used: the tokens must survive the app being closed right now. */
export async function saveSession(s: Session): Promise<void> {
  await secure.set(KEY, JSON.stringify(s));
  const before = current;
  current = s;
  if (before?.userId !== s.userId || before.deviceId !== s.deviceId) tell();
}
export async function forgetSession(): Promise<void> {
  await secure.remove(KEY);
  announceSession(null);
}
