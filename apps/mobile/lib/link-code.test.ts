// lib/link-code.test.ts — S4-B3
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/link-code.test.ts
import { parseLinkQr } from './link-code';

let passed = 0;

function check(name: string, ok: boolean): void {
  if (!ok) {
    console.error(`FAIL ${name}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const token = 'A'.repeat(20) + 'b_-9'.repeat(5) + 'xyz'; // 43 chars like the web makes

check('valid code returns the token', parseLinkQr(`sealine-link:v1:${token}`) === token);
check('spaces around are ignored', parseLinkQr(`  sealine-link:v1:${token}\n`) === token);
check('a normal website link is not a link code', parseLinkQr('https://example.com') === null);
check('wrong version is rejected', parseLinkQr(`sealine-link:v2:${token}`) === null);
check('too short token is rejected', parseLinkQr('sealine-link:v1:abc') === null);
check('bad characters are rejected', parseLinkQr(`sealine-link:v1:${'a'.repeat(40)}!`) === null);

console.log(`\nALL ${passed} TESTS PASSED`);
