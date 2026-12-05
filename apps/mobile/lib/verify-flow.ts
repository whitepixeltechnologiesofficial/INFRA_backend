// lib/verify-flow.ts
//
// S4-C2 — Pure helpers for the "Verify your number" screen (reverse SMS).
// No React, no network: everything here is unit-tested in verify-flow.test.ts.

/** What the server answers on POST /onboarding/verify/check (S4-B1). */
export type VerifyCheckResult =
  | { status: 'waiting' }
  | { status: 'wrong_number'; attemptsRemaining: number }
  | { status: 'too_many_attempts'; secondsRemaining: number }
  | { status: 'expired' }
  | {
      status: 'success';
      routing: 'chats' | 'profile_setup';
      accessToken: string;
      refreshToken: string;
      userId: string;
      sessionId: string;
      deviceId: string;
    };

/** Everything the screen can show. */
export type VerifyScreenState =
  | { kind: 'starting' }
  | { kind: 'ready' } // code received, waiting for the user to tap "Send SMS"
  | { kind: 'not_sent' } // the user closed Messages without sending (iPhone tells us)
  | { kind: 'waiting' } // SMS (probably) sent, asking the server every 2 s
  | { kind: 'wrong_number'; attemptsRemaining: number }
  | { kind: 'too_many_attempts'; secondsRemaining: number }
  | { kind: 'cooldown'; secondsRemaining: number } // start refused: wait, then retry
  | { kind: 'expired' }
  | { kind: 'unavailable' } // server has no gateway configured
  | { kind: 'error'; message: string }
  | { kind: 'success' };

/** How often the app asks the server for the result. */
export const VERIFY_POLL_MS = 2000;

/** After this many failed checks in a row (no network etc.), show an error. */
export const VERIFY_MAX_POLL_FAILURES = 5;

/** States in which the app keeps asking the server. */
export function shouldPoll(state: VerifyScreenState): boolean {
  return state.kind === 'waiting' || state.kind === 'wrong_number';
}

/** Turn one verify/check answer into the next screen state. */
export function stateFromCheck(result: VerifyCheckResult): VerifyScreenState {
  switch (result.status) {
    case 'waiting':
      return { kind: 'waiting' };
    case 'wrong_number':
      return { kind: 'wrong_number', attemptsRemaining: result.attemptsRemaining };
    case 'too_many_attempts':
      return { kind: 'too_many_attempts', secondsRemaining: result.secondsRemaining };
    case 'expired':
      return { kind: 'expired' };
    case 'success':
      return { kind: 'success' };
    default:
      return { kind: 'error', message: 'Unexpected answer from the server. Please try again.' };
  }
}

/**
 * Turn an error thrown by verify/start into a screen state.
 * The API layer throws errors with { status, body: { error, secondsRemaining } }.
 */
export function stateFromStartError(err: unknown): VerifyScreenState {
  const e = err as { status?: number; body?: { error?: string; secondsRemaining?: unknown } } | null;
  const code = e?.body?.error;
  const seconds = Number(e?.body?.secondsRemaining);
  const wait = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 30;

  if (code === 'LOCKED_OUT') return { kind: 'too_many_attempts', secondsRemaining: wait };
  if (code === 'RESEND_COOLDOWN_ACTIVE') return { kind: 'cooldown', secondsRemaining: wait };
  if (e?.status === 429) return { kind: 'cooldown', secondsRemaining: 60 };
  if (code === 'VERIFICATION_UNAVAILABLE' || e?.status === 503) return { kind: 'unavailable' };
  if (code === 'INVALID_PHONE') {
    return { kind: 'error', message: 'This phone number is not valid. Go back and check it.' };
  }
  return { kind: 'error', message: 'Could not start verification. Check your internet and try again.' };
}

/**
 * expo-sms result -> next state.
 * iPhone reports "sent" or "cancelled". Android always reports "unknown"
 * (it cannot tell), so on Android we simply start waiting.
 */
export function stateAfterComposer(result: 'sent' | 'cancelled' | 'unknown'): VerifyScreenState {
  return result === 'cancelled' ? { kind: 'not_sent' } : { kind: 'waiting' };
}

/** mm:ss for a countdown. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}