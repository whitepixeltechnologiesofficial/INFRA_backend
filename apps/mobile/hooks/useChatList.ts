// hooks/useChatList.ts
//
// S4-C3 — Read the chat list in a screen. The screen re-draws by itself
// whenever lib/chat-store.ts changes.

import { useSyncExternalStore } from 'react';
import { getChats, subscribeChats } from '@/lib/chat-store';
import type { ChatSummary } from '@/lib/chat-list';

export function useChatList(): ChatSummary[] {
  return useSyncExternalStore(subscribeChats, getChats, getChats);
}
