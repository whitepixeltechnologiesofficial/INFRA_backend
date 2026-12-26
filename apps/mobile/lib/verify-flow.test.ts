// lib/verify-flow.test.ts
// S4-C2 — run from the repo root:
//   pnpm --filter sealine-mobile exec tsx lib/verify-flow.test.ts

import {
  formatClock,
  shouldPoll,
  stateAfterComposer,
  stateFromCheck,
  stateFromStartError,
} from './verify-flow';

let passed = 0;

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

function eq(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`Expected ${b}, got ${a}`);
}

console.log('S4-C2 verify-flow');

check('check answers map to screen states', () => {
  eq(stateFromCheck({ status: 'waiting' }), { kind: 'waiting' });
  eq(stateFromCheck({ status: 'wrong_number', attemptsRemaining: 2 }), { kind: 'wrong_number', attemptsRemaining: 2 });
  eq(stateFromCheck({ status: 'too_many_attempts', secondsRemaining: 30 }), { kind: 'too_many_attempts', secondsRemaining: 30 });
  eq(stateFromCheck({ status: 'expired' }), { kind: 'expired' });
  eq(
    stateFromCheck({
      status: 'success',
      routing: 'chats',
      accessToken: 'a',
      refreshToken: 'r',
      userId: 'u',
      sessionId: 's',
      deviceId: 'd',
    }),
    { kind: 'success' },
  );
});

check('only waiting and wrong_number keep polling', () => {
  eq(shouldPoll({ kind: 'waiting' }), true);
  eq(shouldPoll({ kind: 'wrong_number', attemptsRemaining: 1 }), true);
  for (const kind of ['starting', 'ready', 'not_sent', 'expired', 'unavailable', 'success'] as const) {
    eq(shouldPoll({ kind } as never), false);
  }
  eq(shouldPoll({ kind: 'too_many_attempts', secondsRemaining: 5 }), false);
});

check('start errors map to the right states', () => {
  eq(stateFromStartError({ status: 429, body: { error: 'LOCKED_OUT', secondsRemaining: 12 } }), {
    kind: 'too_many_attempts',
    secondsRemaining: 12,
  });
  eq(stateFromStartError({ status: 429, body: { error: 'RESEND_COOLDOWN_ACTIVE', secondsRemaining: 7.2 } }), {
    kind: 'cooldown',
    secondsRemaining: 8,
  });
  eq(stateFromStartError({ status: 429, body: { error: 'Too many requests' } }), { kind: 'cooldown', secondsRemaining: 60 });
  eq(stateFromStartError({ status: 503, body: { error: 'VERIFICATION_UNAVAILABLE' } }), { kind: 'unavailable' });
  eq(stateFromStartError({ status: 403, body: { error: 'ACCOUNT_BANNED' } }), { kind: 'banned' });
  eq(stateFromStartError({ status: 403, body: { error: 'NUMBER_COOLDOWN', secondsRemaining: 7200 } }), { kind: 'number_cooldown', secondsRemaining: 7200 });
  eq(stateFromStartError({ status: 409, body: { error: 'NUMBER_IN_USE' } }).kind, 'error');
  eq(stateFromStartError({ status: 400, body: { error: 'INVALID_PHONE' } }).kind, 'error');
  eq(stateFromStartError(new Error('Network request failed')).kind, 'error');
  eq(stateFromStartError(null).kind, 'error');
});

check('composer result: cancelled -> not_sent, otherwise waiting', () => {
  eq(stateAfterComposer('cancelled'), { kind: 'not_sent' });
  eq(stateAfterComposer('sent'), { kind: 'waiting' });
  eq(stateAfterComposer('unknown'), { kind: 'waiting' });
});

check('clock format', () => {
  eq(formatClock(600), '10:00');
  eq(formatClock(61), '01:01');
  eq(formatClock(0), '00:00');
  eq(formatClock(-5), '00:00');
});

console.log(`\nALL ${passed} TESTS PASSED`);