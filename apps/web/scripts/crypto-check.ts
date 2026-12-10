/**
 * S4-B7 — Checks the web app's crypto door (app/lib/message-crypto.ts).
 * No backend needed.
 *
 * Run from the repo root:
 *   pnpm --filter @wpt/web exec tsx scripts/crypto-check.ts
 */
import { MAX_TEXT_LENGTH } from "@wpt/shared";
import { CryptoDecodeError, cryptoMode, decryptText, encryptText } from "../app/lib/message-crypto";

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${name}`);
  } else {
    failed++;
    console.log(`  FAIL  ${name}${detail !== undefined ? `\n        -> ${JSON.stringify(detail)}` : ""}`);
  }
}

async function roundTrip(text: string): Promise<boolean> {
  const hex = await encryptText("11111111-1111-4111-8111-111111111111", text);
  const back = await decryptText("22222222-2222-4222-8222-222222222222", hex);
  return /^[0-9a-f]+$/.test(hex) && hex.length % 2 === 0 && back === text;
}

async function main() {
  console.log("S4-B7 web crypto interface check\n");

  const mode = cryptoMode();
  check(`mode is "stub" or "signal" (now: ${mode})`, mode === "stub" || mode === "signal", mode);
  check("English round trip", await roundTrip("Hello Bala"));
  check("Tamil + emoji round trip", await roundTrip("வணக்கம் 󰗜 சீைலன்"));
  check("new lines and spaces kept", await roundTrip("line 1\n line 2\n\n"));
  check(
    `a full ${MAX_TEXT_LENGTH.toLocaleString()}-character message`,
    await roundTrip("அ".repeat(MAX_TEXT_LENGTH)),
  );

  const hex = await encryptText("11111111-1111-4111-8111-111111111111", "tamper test");
  let threw: unknown = null;
  try {
    await decryptText("22222222-2222-4222-8222-222222222222", "00" + hex.slice(2));
  } catch (err) {
    threw = err;
  }
  check("a damaged message throws CryptoDecodeError (never shows garbage)", threw instanceof CryptoDecodeError, String(threw));

  threw = null;
  try {
    await decryptText("22222222-2222-4222-8222-222222222222", "zz");
  } catch (err) {
    threw = err;
  }
  check("non-hex input throws CryptoDecodeError", threw instanceof CryptoDecodeError, String(threw));

  if (mode === "stub") {
    console.log("\n  NOTE  mode is STUB: messages are NOT really encrypted yet. Expected until the security review.");
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
