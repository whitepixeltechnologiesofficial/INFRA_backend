// lib/moderation.ts
//
// S4-C7 — Block / unblock and report, from inside a conversation.
// Existing backend routes (DB-2.4): blocks and reports are keyed by the
// phone number's hash, so the phone sends the other person's E.164 number
// and the server hashes it. Blocking is two-way: neither side can message
// the other (TAD §15.1). Uses lib/api.ts, so an expired token is refreshed.

import { authPost } from './api';
import type { Evidence } from './report-evidence';

export async function isBlocked(e164: string): Promise<boolean> {
  const r = await authPost<{ isBlocked?: boolean }>('/blocks/check', { blockedPhone: e164 });
  return r.isBlocked === true;
}

export async function block(e164: string): Promise<void> {
  await authPost('/blocks/block', { blockedPhone: e164 });
}

export async function unblock(e164: string): Promise<void> {
  await authPost('/blocks/unblock', { blockedPhone: e164 });
}

/** File a report with the bounded evidence (lib/report-evidence.ts). */
export async function report(e164: string, messages: Evidence[]): Promise<void> {
  await authPost('/reports/file', { reportedPhone: e164, messages });
}
