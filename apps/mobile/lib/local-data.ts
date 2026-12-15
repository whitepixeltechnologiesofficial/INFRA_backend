// lib/local-data.ts
//
// S4-C4 — Everything this phone keeps for the logged-in account, wiped in
// one call when the account logs out or is logged out (PRD 5.3).

import { clearContacts } from './contacts-sync';
import { clearConversations } from './messaging';

export async function clearLocalData(): Promise<void> {
  await clearContacts();
  await clearConversations(); // S4-C5
}