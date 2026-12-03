/**
 * S4-B1 — unit tests for the reverse-SMS helpers. No database needed.
 * Run: pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms.test.ts
 */

import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import {
  VERIFY_CODE_ALPHABET,
  VERIFY_CODE_LENGTH,
  buildVerifySmsText,
  generatePollToken,
  generateVerifyCode,
  hashPollToken,
  hashVerifyCode,
  hexEqual,
  normalizeSender,
  parseVerifyCode,
  senderMatches,
  verifyWebhookSignature,
} from "./reverse-sms.js";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

console.log("S4-B1 reverse-SMS helpers");

test("code has the right length and alphabet", () => {
  for (let i = 0; i < 500; i++) {
    const c = generateVerifyCode();
    assert.equal(c.length, VERIFY_CODE_LENGTH);
    for (const ch of c) assert.ok(VERIFY_CODE_ALPHABET.includes(ch));
  }
});

test("SMS text round-trips through the parser", () => {
  const c = generateVerifyCode();
  assert.equal(parseVerifyCode(buildVerifySmsText(c)), c);
});

test("parser accepts lower case, extra spaces and extra text", () => {
  assert.equal(parseVerifyCode("sealine   verify   abcd2345"), "ABCD2345");
  assert.equal(parseVerifyCode("Hi! SEALINE VERIFY ABCD2345\nSent from my phone"), "ABCD2345");
});

test("parser rejects wrong length, banned characters and missing prefix", () => {
  assert.equal(parseVerifyCode("SEALINE VERIFY ABC2345"), null); // 7 chars
  assert.equal(parseVerifyCode("SEALINE VERIFY ABCD23456"), null); // 9 chars
  assert.equal(parseVerifyCode("SEALINE VERIFY ABCD2340"), null); // 0 not allowed
  assert.equal(parseVerifyCode("VERIFY ABCD2345"), null);
  assert.equal(parseVerifyCode(""), null);
});

test("code hash is stable and case-insensitive", () => {
  const s = "x".repeat(40);
  assert.equal(hashVerifyCode("abcd2345", s), hashVerifyCode("ABCD2345", s));
  assert.notEqual(hashVerifyCode("ABCD2345", s), hashVerifyCode("ABCD2346", s));
});

test("poll tokens are random and hash consistently", () => {
  const a = generatePollToken();
  const b = generatePollToken();
  assert.notEqual(a, b);
  assert.ok(hexEqual(hashPollToken(a), hashPollToken(a)));
  assert.ok(!hexEqual(hashPollToken(a), hashPollToken(b)));
});

test("sender normalization handles carrier formats (India)", () => {
  const claimed = "+919876543210";
  assert.equal(normalizeSender("+919876543210", claimed), claimed);
  assert.equal(normalizeSender("919876543210", claimed), claimed);
  assert.equal(normalizeSender("09876543210", claimed), claimed);
  assert.equal(normalizeSender("9876543210", claimed), claimed);
  assert.equal(normalizeSender("+91 98765 43210", claimed), claimed);
});

test("sender match is exact", () => {
  assert.ok(senderMatches("9876543210", "+919876543210"));
  assert.ok(!senderMatches("9876543211", "+919876543210"));
  assert.ok(!senderMatches("AD-SEALIN", "+919876543210"));
  assert.ok(!senderMatches("", "+919876543210"));
});

test("sender match works outside India too (US)", () => {
  assert.ok(senderMatches("+14155550123", "+14155550123"));
  assert.ok(senderMatches("4155550123", "+14155550123"));
});

const secret = "webhook-test-secret";
const body = Buffer.from(JSON.stringify({ event: "sms:received", payload: { message: "x" } }));
const ts = "1765000000";
const sig = createHmac("sha256", secret).update(body.toString("utf8") + ts).digest("hex");

test("valid webhook signature passes", () => {
  assert.ok(verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 }));
  assert.ok(verifyWebhookSignature({ rawBody: body, signatureHex: sig.toUpperCase(), timestamp: ts, secret, nowSeconds: 1765000100 }));
});

test("bad webhook signatures fail", () => {
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret: "other", nowSeconds: 1765000000 }));
  assert.ok(!verifyWebhookSignature({ rawBody: Buffer.from("changed"), signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: undefined, timestamp: ts, secret }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: undefined, secret }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: "zz", timestamp: ts, secret, nowSeconds: 1765000000 }));
});

test("old or future timestamps fail (replay protection)", () => {
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 + 301 }));
  assert.ok(!verifyWebhookSignature({ rawBody: body, signatureHex: sig, timestamp: ts, secret, nowSeconds: 1765000000 - 301 }));
});

console.log(`\nALL ${passed} TESTS PASSED`);
