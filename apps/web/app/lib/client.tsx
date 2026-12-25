"use client";
/**
 * The messaging client of this browser, handed to every screen through React
 * context. All behaviour is in packages/messaging (shared with the phone).
 */
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type JSX, type ReactNode } from "react";
import { CallManager, MessagingClient, previewOf, type Account, type ChatWithMessages, type Message } from "@wpt/messaging";
import { openBrowserStorage, type BrowserStorage } from "@wpt/messaging/idb";
import { browserRtc } from "@wpt/messaging/rtc-browser";
import { apiGet, apiPost } from "./api-client";
import { createWebFiles, type WebFiles } from "./files";
import { ding, notifyInTab } from "./notify";
import { createMainSocket } from "./socket";
import type { WebSession } from "./web-session";

/** One account per browser at a time; emptied on log out. */
export const STORAGE = "sealine-web";

export type App = {
  session: WebSession;
  client: MessagingClient;
  calls: CallManager;
  files: WebFiles;
  account: Account | null;
  setAccount: (a: Account) => void;
  reloadAccount: () => Promise<void>;
};
const Ctx = createContext<App | null>(null);
export function useApp(): App {
  const a = useContext(Ctx);
  if (!a) throw new Error("useApp outside AppProvider");
  return a;
}
export const useChats = () => {
  const { client } = useApp();
  return useSyncExternalStore(client.store.subscribe, client.store.get, client.store.get);
};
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

type Ready = { client: MessagingClient; calls: CallManager; files: WebFiles; storage: BrowserStorage };

export function AppProvider({ session, children }: { session: WebSession; children: ReactNode }): JSX.Element {
  const [ready, setReady] = useState<Ready | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    let dead = false;
    let cleanup = (): void => undefined;
    void (async () => {
      const storage = await openBrowserStorage(STORAGE);
      if (dead) return storage.close();
      const files = createWebFiles(storage.kv);
      const socket = createMainSocket();
      const ref: { calls?: CallManager } = {};
      const client: MessagingClient = new MessagingClient({
        userId: session.userId,
        deviceId: session.deviceId,
        deviceType: "web",
        post: apiPost,
        get: apiGet,
        db: storage.db,
        kv: storage.kv,
        files,
        newId: () => crypto.randomUUID(),
        onAccount: setAccount,
        onCall: (from, env, at) => ref.calls?.onMessage(from, env, at),
        onIncoming: (chat: ChatWithMessages, m: Message) => {
          if (chat.muted) return;
          ding();
          // Same rule as push: who, never what (PRD 5.12).
          notifyInTab(chat.kind === "group" ? `New message from ${client.nameOf(m.senderUserId ?? "")} in ${chat.name}` : `New message from ${chat.name}`, chat.id);
        },
        log: (t) => console.debug("[messaging]", t),
      });
      const calls = (ref.calls = new CallManager({ client, rtc: browserRtc, ice: () => apiPost("/calls/ice"), newId: () => crypto.randomUUID() }));
      await client.load();
      if (dead) return storage.close();
      const seen = () => client.setOnScreen(document.visibilityState === "visible");
      document.addEventListener("visibilitychange", seen);
      seen();
      client.start(socket);
      socket.connect();
      cleanup = () => {
        document.removeEventListener("visibilitychange", seen);
        calls.dispose();
        client.stop();
        socket.disconnect();
        files.dispose();
        void client.store.saved().catch(() => undefined).finally(() => storage.close());
      };
      setReady({ client, calls, files, storage });
    })().catch(() => !dead && setProblem(true));
    return () => {
      dead = true;
      cleanup();
    };
  }, [session.userId, session.deviceId]);

  // A call must not end because of a slip on the reload button.
  const phase = useSyncExternalStore(ready?.calls.subscribe ?? (() => () => undefined), () => ready?.calls.get().phase ?? "idle", () => "idle");
  useEffect(() => {
    if (phase === "idle" || phase === "ended") return;
    const stop = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", stop);
    return () => window.removeEventListener("beforeunload", stop);
  }, [phase]);

  if (problem) {
    return (
      <main className="linking">
        <div className="linking-inner">
          <h1 className="linking-title">This browser blocks storage</h1>
          <p className="linking-sub">Your messages and keys are kept in this browser. Turn off private mode or allow site data, then reload.</p>
        </div>
      </main>
    );
  }
  if (!ready) return <div className="linking" aria-busy="true"><span className="spinner" aria-label="Loading your chats" /></div>;
  return (
    <Ctx.Provider value={{ session, ...ready, account, setAccount, reloadAccount: () => ready.client.syncAccount().then(() => undefined) }}>
      {children}
    </Ctx.Provider>
  );
}

export const usePreview = (): ((m: Message) => string) => {
  const { client } = useApp();
  return (m) => previewOf(m, client.nameOf);
};
