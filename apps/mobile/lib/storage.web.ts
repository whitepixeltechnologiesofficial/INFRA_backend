// Only for running the phone app in a browser during tests.
import { openBrowserStorage } from '@wpt/messaging/idb';
import type { ChatDb, KeyValueStore } from '@wpt/messaging';

export type Storage = { kv: KeyValueStore; db: ChatDb; reset(): Promise<void> };
let opened: Promise<Storage> | null = null;
export const openStorage = (): Promise<Storage> =>
  (opened ??= openBrowserStorage('phone-test').then((s) => ({ kv: s.kv, db: s.db, reset: async () => (await s.db.clear(), s.kv.clear()) })));
