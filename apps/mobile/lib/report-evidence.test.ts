// lib/report-evidence.test.ts — S4-C7
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/report-evidence.test.ts

import { buildEvidence } from './report-evidence';
import type { ChatMessage } from './conversation-store';

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) {
    console.error(`FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const DAY = 24 * 60 * 60 * 1000;
const now = 100 * DAY;
const msgs: ChatMessage[] = Array.from({ length: 30 }, (_, i) => ({
  id: `m${i}`,
  mine: i % 2 === 0,
  text: `text ${i}`,
  at: now - (30 - i) * 60_000, // one per minute, all today
}));

let ev = buildEvidence(msgs, 'm29', 'Ravi', now);
check('at most 20 messages', ev.length === 20, ev.length);
check('ends with the reported message', ev.at(-1)?.content === 'Ravi: text 29', ev.at(-1));
check('labels who said it', ev[0]?.content === 'Me: text 10', ev[0]);

ev = buildEvidence(msgs, 'm5', 'Ravi', now);
check('reporting an older message sends only messages up to it', ev.length === 6 && ev.at(-1)?.content === 'Ravi: text 5', ev);

const old: ChatMessage[] = [
  { id: 'a', mine: false, text: 'eight days ago', at: now - 8 * DAY },
  { id: 'b', mine: false, text: 'six days ago', at: now - 6 * DAY },
  { id: 'c', mine: true, text: 'today', at: now - 1000 },
];
ev = buildEvidence(old, 'c', 'Ravi', now);
check('nothing older than 7 days', ev.length === 2 && ev[0]?.content === 'Ravi: six days ago', ev);
check('createdAt is ISO', ev[1]?.createdAt === new Date(now - 1000).toISOString());
check('unknown id -> nothing', buildEvidence(old, 'zz', 'Ravi', now).length === 0);

console.log(`\nreport-evidence.test.ts: ${passed} checks passed`);
