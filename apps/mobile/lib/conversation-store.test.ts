// lib/conversation-store.test.ts — S4-C5
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/conversation-store.test.ts

import { createConversationStore, toSummaries } from './conversation-store';

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) {
    console.error(`FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const s = createConversationStore();
let changes = 0;
s.subscribe(() => changes++);

s.ensure('u1', 'Asha', 1000);
check('ensure creates an empty chat', s.get().chats.u1?.messages.length === 0);
check('empty chat row: no time, no preview', toSummaries(s.get())[0]?.lastMessageAt === null);

check('add mine', s.add('u1', 'Asha', { id: 'm1', mine: true, text: 'hi', at: 2000, status: 'sent', queued: true }, false));
check('duplicate id ignored', !s.add('u1', 'Asha', { id: 'm1', mine: true, text: 'again', at: 2001 }, false));
check('add theirs, counted unread', s.add('u1', 'Asha', { id: 'm0', mine: false, text: 'earlier', at: 1500 }, true));
check('messages kept in time order', s.get().chats.u1?.messages.map((m) => m.id).join() === 'm0,m1');
check('unread 1', s.get().chats.u1?.unread === 1);
check('outbox lists the queued message', s.queued().map((q) => q.message.id).join() === 'm1');
check('findMine finds by id', s.findMine('m1')?.partnerUserId === 'u1');
check('findMine ignores their messages', s.findMine('m0') === null);

s.update('u1', 'm1', { queued: false, status: 'delivered' });
check('update changes one message', s.get().chats.u1?.messages[1]?.status === 'delivered' && s.queued().length === 0);
s.clearUnread('u1');
check('clearUnread', s.get().chats.u1?.unread === 0);

const row = toSummaries(s.get())[0];
check('row shows the last message + its status', row?.lastMessagePreview === 'hi' && row.lastMessageFromMe && row.lastMessageStatus === 'delivered', row);
check('ensure with a better name renames', s.ensure('u1', 'Asha K', 0).name === 'Asha K');
check('listeners were told about changes', changes > 5);
s.reset();
check('reset empties everything', Object.keys(s.get().chats).length === 0);

console.log(`\nconversation-store.test.ts: ${passed} checks passed`);