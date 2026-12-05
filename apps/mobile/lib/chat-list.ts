// lib/chat-list.ts
//
// S4-C3 — What one row of the Chats list needs, plus the small pure helpers
// the list uses. No React here, so it can be unit-tested with tsx.
//
// S4-C5 fills the list (it calls upsertChat in lib/chat-store.ts whenever a
// message is sent or received). S4-C6 keeps lastMessageStatus up to date.

/** PRD §5.5 — the 4 message states: red clock, green clock, grey circle, blue circle. */
export type MessageStatus = 'failed' | 'sent' | 'delivered' | 'read';

export type ChatSummary = {
  /** Conversation id (for 1:1 chats: the other person's user id). */
  id: string;
  /** Name shown in the row. */
  name: string;
  /** Preview of the last message (already decrypted on this phone). Empty = no messages yet. */
  lastMessagePreview: string;
  /** When the last message was sent/received, in ms since 1970. null = no messages yet. */
  lastMessageAt: number | null;
  /** true when the last message is one this phone sent. */
  lastMessageFromMe: boolean;
  /** Status of the last message, only when lastMessageFromMe is true. */
  lastMessageStatus: MessageStatus | null;
  /** Messages received and not opened yet. */
  unreadCount: number;
};

/** "Ananya Krishnan" -> "AK", "dev" -> "D", "" -> "?" */
export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = Array.from(parts[0])[0] ?? '';
  if (parts.length === 1) return first.toUpperCase();
  const last = Array.from(parts[parts.length - 1])[0] ?? '';
  return (first + last).toUpperCase();
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Time shown on the right of a row (prototype: "09:41", "Yesterday", "Mon").
 *   today            -> 24-hour time  "09:41"
 *   yesterday        -> "Yesterday"
 *   2–6 days ago     -> weekday       "Mon"
 *   older, same year -> "12 Nov"
 *   older year       -> "12 Nov 2025"
 */
export function formatChatTime(at: number | null, now: number = Date.now()): string {
  if (at === null) return '';
  const d = new Date(at);
  const n = new Date(now);
  const dayMs = 24 * 60 * 60 * 1000;
  const daysAgo = Math.round((startOfDay(n) - startOfDay(d)) / dayMs);

  if (daysAgo <= 0) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  if (daysAgo === 1) return 'Yesterday';
  if (daysAgo < 7) return DAYS[d.getDay()];
  if (d.getFullYear() === n.getFullYear()) return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Newest first. Chats with no messages go to the bottom, by name. */
export function sortChats(chats: readonly ChatSummary[]): ChatSummary[] {
  return [...chats].sort((a, b) => {
    if (a.lastMessageAt === b.lastMessageAt) return a.name.localeCompare(b.name);
    if (a.lastMessageAt === null) return 1;
    if (b.lastMessageAt === null) return -1;
    return b.lastMessageAt - a.lastMessageAt;
  });
}

/** The "Search chats" box: matches the name or the last message, ignoring case and extra spaces. */
export function filterChats(chats: readonly ChatSummary[], query: string): ChatSummary[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return [...chats];
  return chats.filter(
    (c) => c.name.toLowerCase().includes(q) || c.lastMessagePreview.toLowerCase().includes(q),
  );
}

/** Unread badge text: 0 -> '' (no badge), 1..99 -> the number, 100+ -> '99+'. */
export function unreadBadgeText(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '';
  return count > 99 ? '99+' : String(Math.floor(count));
}
