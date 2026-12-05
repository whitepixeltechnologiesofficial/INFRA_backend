/**
 * S4-C1 — tests for the crypto interface + stub.
 * Run from the repo root:  pnpm --filter @wpt/crypto exec tsx src/message-crypto.test.ts
 */

import { strict as assert } from "node:assert";
import {
  CryptoDecodeError,
  bytesToHex,
  createStubMessageCrypto,
  getMessageCrypto,
  hexToBytes,
  utf8Decode,
  utf8Encode,
} from "./message-crypto.js";

// Same values as packages/shared/src/text-limits.ts (BE-5.4). Kept here so this
// package does not depend on @wpt/shared.
const MAX_TEXT_LENGTH = 65536;
const MAX_TEXT_CIPHERTEXT_HEX = 532480;

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const samples = [
  "",
  "hi",
  "வணக்கம் 👋🏽", // Tamil + emoji with skin tone
  "नमस्ते",
  "line1\nline2\ttab",
  "😀".repeat(10),
  "a\u0000b", // NUL inside
];

async function main() {
  console.log("S4-C1 message crypto interface");

  await test("hand-written UTF-8 matches Node's encoder", () => {
    for (const s of samples) {
      assert.deepEqual(utf8Encode(s), [...Buffer.from(s, "utf8")]);
      assert.equal(utf8Decode(utf8Encode(s)), s);
    }
  });

  await test("hex round trip", () => {
    const bytes = [0, 1, 15, 16, 127, 128, 254, 255];
    assert.equal(bytesToHex(bytes), "00010f107f80feff");
    assert.deepEqual(hexToBytes("00010F107F80FEFF"), bytes);
  });

  await test("stub 1:1 round trip for every sample", async () => {
    const c = createStubMessageCrypto();
    for (const s of samples) {
      const hex = await c.encryptForDevice({ recipientDeviceId: "d1", plaintext: s });
      assert.match(hex, /^[0-9a-f]+$/);
      assert.equal(hex.length % 2, 0);
      assert.equal(await c.decryptFromDevice({ senderDeviceId: "d2", ciphertextHex: hex }), s);
    }
  });

  await test("stub group round trip", async () => {
    const c = createStubMessageCrypto();
    const hex = await c.encryptForGroup({ groupId: "g1", plaintext: "hello group 🎉" });
    assert.equal(await c.decryptFromGroup({ groupId: "g1", senderDeviceId: "d2", ciphertextHex: hex }), "hello group 🎉");
  });

  await test("envelope starts with WPT0 marker", async () => {
    const hex = await createStubMessageCrypto().encryptForDevice({ recipientDeviceId: "d", plaintext: "x" });
    assert.ok(hex.startsWith("57505430"));
  });

  await test("a max-length message (65,536 4-byte chars) fits the relay cap", async () => {
    const big = "😀".repeat(MAX_TEXT_LENGTH);
    const hex = await createStubMessageCrypto().encryptForDevice({ recipientDeviceId: "d", plaintext: big });
    assert.ok(hex.length <= MAX_TEXT_CIPHERTEXT_HEX, `${hex.length} > ${MAX_TEXT_CIPHERTEXT_HEX}`);
  });

  await test("bad input is rejected with CryptoDecodeError", async () => {
    const c = createStubMessageCrypto();
    for (const bad of ["", "abc", "zz", "00112233"]) {
      await assert.rejects(c.decryptFromDevice({ senderDeviceId: "d", ciphertextHex: bad }), CryptoDecodeError);
    }
    // Right marker, broken UTF-8 after it
    await assert.rejects(c.decryptFromDevice({ senderDeviceId: "d", ciphertextHex: "57505430ff" }), CryptoDecodeError);
  });

  await test("getMessageCrypto returns one shared stub", () => {
    const a = getMessageCrypto();
    assert.equal(a, getMessageCrypto());
    assert.equal(a.mode, "stub");
  });

  console.log(`\nALL ${passed} TESTS PASSED`);
}

main().catch((err) => {
  console.error("FAILED:", err);
  process.exit(1);
});
