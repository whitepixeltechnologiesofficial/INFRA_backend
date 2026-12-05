// lib/chat-list.test.ts — S4-C3
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/chat-list.test.ts

import {
  filterChats,
  formatChatTime,
  initialsOf,
  sortChats,
  unreadBadgeText,
  type ChatSummary,
} from './chat-list';
import { clearChats, getChat, getChats, removeChat, setChats, subscribeChats, upsertChat } from './chat-store';
import { previewChats } from './chat-preview-data';

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) {
    console.error(`FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

function chat(id: string, name: string, at: number | null, preview = ''): ChatSummary {
  return {
    id,
    name,
    lastMessagePreview: preview,
    lastMessageAt: at,
    lastMessageFromMe: false,
    lastMessageStatus: null,
    unreadCount: 0,
  };
}

// ── initials ──
check('two words -> first + last letter', initialsOf('Ananya Krishnan') === 'AK');
check('three words -> first + last', initialsOf('Sara  Mary   Varghese') === 'SV');
check('one word -> one letter', initialsOf('dev') === 'D');
check('empty name -> ?', initialsOf('   ') === '?');
check('Tamil name does not crash', initialsOf('மீரா நடராஜன்').length >= 1);

// ── time label (local time; fixed "now" = Wed 3 Dec 2026, 15:00) ──
const now = new Date(2026, 11, 3, 15, 0).getTime();
check('today -> 24h time', formatChatTime(new Date(2026, 11, 3, 9, 41).getTime(), now) === '09:41');
check('yesterday -> Yesterday', formatChatTime(new Date(2026, 11, 2, 23, 59).getTime(), now) === 'Yesterday');
check('within a week -> weekday', formatChatTime(new Date(2026, 10, 30, 10, 0).getTime(), now) === 'Mon');
check('older same year -> day month', formatChatTime(new Date(2026, 10, 12, 10, 0).getTime(), now) === '12 Nov');
check('older year -> day month year', formatChatTime(new Date(2025, 10, 12, 10, 0).getTime(), now) === '12 Nov 2025');
check('no message -> empty', formatChatTime(null, now) === '');

// ── sort ──
const sorted = sortChats([chat('a', 'Zed', null), chat('b', 'Old', 100), chat('c', 'New', 200), chat('d', 'Amy', null)]);
check('newest first, empty chats last by name', sorted.map((c) => c.id).join(',') === 'c,b,d,a', sorted.map((c) => c.id));

// ── search ──
const list = [chat('1', 'Ananya K.', 1, 'see you then'), chat('2', 'Rahul M.', 2, 'files sent')];
check('empty search keeps all', filterChats(list, '  ').length === 2);
check('search by name, any case', filterChats(list, 'rAhUl').map((c) => c.id).join() === '2');
check('search by last message', filterChats(list, 'see you').map((c) => c.id).join() === '1');
check('no match -> empty', filterChats(list, 'zzz').length === 0);

// ── unread badge ──
check('0 unread -> no badge', unreadBadgeText(0) === '');
check('3 unread -> "3"', unreadBadgeText(3) === '3');
check('150 unread -> "99+"', unreadBadgeText(150) === '99+');

// ── store ──
let calls = 0;
const stop = subscribeChats(() => {
  calls += 1;
});
clearChats();
const before = getChats();
upsertChat(chat('x', 'Xavier', 10));
upsertChat(chat('y', 'Yamini', 20));
check('store sorts newest first', getChats().map((c) => c.id).join() === 'y,x');
check('store returns a new array after a change', getChats() !== before);
upsertChat(chat('x', 'Xavier', 30, 'hi again'));
check('upsert replaces by id (no duplicate)', getChats().length === 2 && getChats()[0].id === 'x');
check('getChat finds by id', getChat('x')?.lastMessagePreview === 'hi again');
const same = getChats();
check('reading twice gives the same array', getChats() === same);
removeChat('x');
check('removeChat removes', getChats().map((c) => c.id).join() === 'y');
setChats(previewChats(now));
check('preview data has 6 rows covering all 4 statuses', getChats().length === 6 &&
  ['failed', 'sent', 'delivered', 'read'].every((s) => getChats().some((c) => c.lastMessageStatus === s)));
clearChats();
check('clearChats empties', getChats().length === 0);
check('listeners were told about every change', calls === 6, calls);
stop();
upsertChat(chat('z', 'Zara', 1));
check('after unsubscribe no more calls', calls === 6, calls);
clearChats();

console.log(`\nALL ${passed} TESTS PASSED`);
