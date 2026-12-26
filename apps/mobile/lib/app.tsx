// The heart of the phone app: who is logged in, the messaging client and the
// calls. All behaviour is in packages/messaging (shared with the web app).
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { CallManager, MessagingClient, previewOf, type Account, type ChatWithMessages, type Message } from '@wpt/messaging';
import { authGet, authPost, publicPost, whenSessionEnded } from './api';
import { clearContacts, contactNames, loadContacts, syncContacts } from './contacts-sync';
import { createFiles, type AppFiles } from './files';
import { newId } from './polyfills';
import { clearNotifications, isOnScreen, notifyLocal, registerPush } from './push';
import { rtc } from './rtc';
import { announceSession, forgetSession, getSession, readSession, saveSession, useSession, type Session } from './session';
import { createSocket } from './socket';
import { openStorage } from './storage';
import { useThemeContext } from '@/providers/ThemeProvider';

const OWNER = 'app:owner';

export type App = {
  session: Session;
  client: MessagingClient;
  calls: CallManager;
  files: AppFiles;
  account: Account | null;
  setAccount: (a: Account) => void;
};
const Ctx = createContext<App | null>(null);
export function useApp(): App {
  const a = useContext(Ctx);
  if (!a) throw new Error('useApp needs a logged-in account');
  return a;
}
export const useMaybeApp = (): App | null => useContext(Ctx);
export const useChats = () => {
  const { client } = useApp();
  return useSyncExternalStore(client.store.subscribe, client.store.get, client.store.get);
};
export const useChat = (id: string): ChatWithMessages | undefined => useChats().chats[id];
/** Redraws on presence, typing and connection changes. */
export const useLive = (): MessagingClient => {
  const { client } = useApp();
  useSyncExternalStore(client.subscribeLive, client.liveSnapshot, client.liveSnapshot);
  return client;
};
export const useCall = () => {
  const { calls } = useApp();
  return useSyncExternalStore(calls.subscribe, calls.get, calls.get);
};
export const shortPreview = (m: Message, nameOf: (id: string) => string): string => previewOf(m, nameOf).replace(/\s+/g, ' ').slice(0, 140);

/** After the number was verified. Whatever an earlier account left on this phone is removed first. */
export async function signIn(s: Session): Promise<void> {
  await wipeLocal();
  await (await openStorage()).kv.set({ [OWNER]: s.userId });
  await saveSession(s);
  announceSession(s);
}
async function wipeLocal(): Promise<void> {
  clearContacts();
  await clearNotifications();
  await (await openStorage()).reset();
  await createFiles().wipe();
}
let ending: Promise<void> | null = null;
/**
 * Log out. `tell` = also end it on the server (the person pressed Log out).
 * Without it the server already ended it: silently back to the start (PRD 5.3).
 */
export function signOut(tell: boolean): Promise<void> {
  ending ??= (async () => {
    if (tell) await Promise.race([authPost('/account/logout').catch(() => undefined), new Promise((ok) => setTimeout(ok, 5000))]);
    await forgetSession(); // the client stops here
    await wipeLocal();
  })().finally(() => (ending = null));
  return ending;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const session = useSession();
  const { colors } = useThemeContext();
  const [problem, setProblem] = useState('');

  useEffect(() => {
    void (async () => {
      const { kv } = await openStorage();
      const s = await readSession();
      // The iPhone keeps its key store when an app is deleted. A login without
      // our database is a fresh install: start clean.
      if (s && (await kv.get(OWNER)) !== s.userId) return forgetSession();
      announceSession(s);
    })().catch((e: unknown) => setProblem(e instanceof Error ? e.message : 'storage'));
    whenSessionEnded(() => void (getSession() && signOut(false)));
  }, []);

  if (problem || session === undefined) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, backgroundColor: colors.bg }}>
        {problem ? <Text style={{ color: colors.text, textAlign: 'center' }}>Your chats could not be opened safely on this phone. Restart the phone and try again. ({problem})</Text> : <ActivityIndicator color={colors.accent} />}
      </View>
    );
  }
  return session ? <LoggedIn key={session.deviceId} session={session}>{children}</LoggedIn> : <Ctx.Provider value={null}>{children}</Ctx.Provider>;
}

type Ready = { client: MessagingClient; calls: CallManager; files: AppFiles };
function LoggedIn({ session, children }: { session: Session; children: ReactNode }) {
  const { colors } = useThemeContext();
  const [ready, setReady] = useState<Ready | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const { userId, deviceId } = session;

  useEffect(() => {
    let dead = false;
    let cleanup = (): void => undefined;
    void (async () => {
      const storage = await openStorage();
      await loadContacts(storage.kv);
      if (dead) return;
      const files = createFiles();
      const { socket, close } = createSocket();
      const ref: { calls?: CallManager } = {};
      const client: MessagingClient = new MessagingClient({
        userId,
        deviceId,
        deviceType: 'phone',
        post: authPost,
        get: authGet,
        db: storage.db,
        kv: storage.kv,
        files,
        newId,
        contactName: (id: string) => contactNames().get(id),
        yieldToUi: () => new Promise((ok) => setTimeout(ok, 0)),
        onAccount: setAccount,
        onCall: (from, env, at) => ref.calls?.onMessage(from, env, at),
        // Who, never what (PRD 5.12).
        onIncoming: (chat: ChatWithMessages, m: Message) => {
          if (!chat.muted) void notifyLocal('message', chat.id, chat.kind === 'group' ? `New message from ${client.nameOf(m.senderUserId ?? '')} in ${chat.name}` : `New message from ${chat.name}`);
        },
        log: (t) => __DEV__ && console.log('[messaging]', t),
      });
      const calls = (ref.calls = new CallManager({ client, rtc, ice: () => authPost('/calls/ice'), newId, log: (t) => __DEV__ && console.log('[call]', t) }));
      await client.load();
      if (dead) return;
      const sub = AppState.addEventListener('change', (s) => {
        client.setOnScreen(s === 'active');
        if (s === 'active') {
          void clearNotifications();
          // The phone may have cut the line while it slept: do not wait for the next retry.
          if (!socket.connected) socket.connect();
        }
      });
      client.setOnScreen(isOnScreen());
      client.start(socket);
      socket.connect();
      cleanup = () => {
        sub.remove();
        calls.dispose();
        client.stop();
        close();
      };
      setReady({ client, calls, files });
      void registerPush();
      void syncContacts().then(() => client.refreshNames());
    })().catch((e: unknown) => console.error('[app] start', e));
    return () => {
      dead = true;
      cleanup();
    };
  }, [userId, deviceId]);

  const value = useMemo<App | null>(() => (ready ? { session, ...ready, account, setAccount } : null), [ready, account, session]);
  if (!value) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}><ActivityIndicator color={colors.accent} /></View>;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export { authPost, publicPost };
