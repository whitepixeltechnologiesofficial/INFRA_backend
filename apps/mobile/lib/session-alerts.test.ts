import * as alerts from './session-alerts';
import { LOGIN_HERE_ALERT } from './session-alerts';

let passed = 0;

function check(name: string, fn: () => void): void {
  try {
    fn();
    passed += 1;
  } catch (error) {
    console.error(`FAIL ${name}`);
    throw error;
  }
}

function assertEqual<T>(actual: T, expected: T): void {
  if (actual !== expected) {
    throw new Error(`Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

check('new-device login popup matches restored text', () => {
  assertEqual(LOGIN_HERE_ALERT.title, 'Logged in here');
  assertEqual(LOGIN_HERE_ALERT.message, "You're now logged in here. This phone is your active device.");
  assertEqual(LOGIN_HERE_ALERT.button, 'Continue');
});

check('old device gets NO force-logout popup (PRD 5.2/5.3)', () => {
  assertEqual('FORCE_LOGOUT_ALERT' in alerts, false);
});

console.log(`${passed} passed, 0 failed`);
