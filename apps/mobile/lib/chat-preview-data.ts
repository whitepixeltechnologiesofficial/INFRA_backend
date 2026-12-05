// lib/chat-preview-data.ts
//
// S4-C3 — Sample rows to SEE the populated Chats list before S4-C5 sends real
// messages. Used only in development builds: long-press the "Chats" title.
// Release builds never show this (the long-press is wrapped in __DEV__).
// Names are made up and match the Phase 4 prototype.

import type { ChatSummary } from './chat-list';

export function previewChats(now: number = Date.now()): ChatSummary[] {
  const minute = 60 * 1000;
  const day = 24 * 60 * minute;
  return [
    {
      id: 'preview-ananya',
      name: 'Ananya K.',
      lastMessagePreview: 'Sounds good, see you then',
      lastMessageAt: now - 5 * minute,
      lastMessageFromMe: true,
      lastMessageStatus: 'read',
      unreadCount: 0,
    },
    {
      id: 'preview-rahul',
      name: 'Rahul M.',
      lastMessagePreview: 'Sent the files, check when free',
      lastMessageAt: now - day,
      lastMessageFromMe: true,
      lastMessageStatus: 'delivered',
      unreadCount: 0,
    },
    {
      id: 'preview-project',
      name: 'Priya S.',
      lastMessagePreview: 'Pushed the update to staging',
      lastMessageAt: now - day - 2 * 60 * minute,
      lastMessageFromMe: false,
      lastMessageStatus: null,
      unreadCount: 3,
    },
    {
      id: 'preview-sara',
      name: 'Sara V.',
      lastMessagePreview: 'On my way 🚗',
      lastMessageAt: now - 3 * day,
      lastMessageFromMe: true,
      lastMessageStatus: 'sent',
      unreadCount: 0,
    },
    {
      id: 'preview-meera',
      name: 'Meera N.',
      lastMessagePreview: 'நாளைக்கு பார்க்கலாம்',
      lastMessageAt: now - 4 * day,
      lastMessageFromMe: true,
      lastMessageStatus: 'failed',
      unreadCount: 0,
    },
    {
      id: 'preview-dev',
      name: 'Dev Batra',
      lastMessagePreview: '👍',
      lastMessageAt: now - 40 * day,
      lastMessageFromMe: false,
      lastMessageStatus: null,
      unreadCount: 0,
    },
  ];
}
