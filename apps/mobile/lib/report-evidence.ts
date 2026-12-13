// lib/report-evidence.ts
//
// S4-C7 — What a report sends (TAD §15.2): the reporter's OWN decrypted view
// of the chat, bounded to the last 20 messages or the last 7 days, whichever
// is smaller, ending at the message being reported. The backend applies the
// same bound again; this keeps the phone from sending more than it must.
// Pure function, unit-tested in lib/report-evidence.test.ts.

import type { ChatMessage } from './conversation-store';

export const MAX_EVIDENCE_MESSAGES = 20;
export const MAX_EVIDENCE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type Evidence = { content: string; createdAt: string };

export function buildEvidence(
  messages: readonly ChatMessage[],
  reportedId: string,
  partnerName: string,
  now: number,
): Evidence[] {
  const end = messages.findIndex((m) => m.id === reportedId);
  if (end < 0) return [];
  return messages
    .slice(0, end + 1)
    .filter((m) => now - m.at <= MAX_EVIDENCE_AGE_MS)
    .slice(-MAX_EVIDENCE_MESSAGES)
    .map((m) => ({
      content: `${m.mine ? 'Me' : partnerName}: ${m.text}`,
      createdAt: new Date(m.at).toISOString(),
    }));
}
