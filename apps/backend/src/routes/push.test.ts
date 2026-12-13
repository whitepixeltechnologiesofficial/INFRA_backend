/**
 * S4-C8 — unit test for the /push/register body check (no database needed).
 * Run: pnpm --filter @wpt/backend exec tsx src/routes/push.test.ts
 */
import assert from "node:assert/strict";
import { parsePushBody } from "./push.js";

assert.deepEqual(parsePushBody({ token: " abc:DEF-123_x ", platform: "android" }), { token: "abc:DEF-123_x", platform: "android" });
assert.deepEqual(parsePushBody({ token: "a1b2", platform: "ios" }), { token: "a1b2", platform: "ios" });
assert.equal(parsePushBody({ token: "x", platform: "windows" }), null, "unknown platform");
assert.equal(parsePushBody({ token: "", platform: "android" }), null, "empty token");
assert.equal(parsePushBody({ token: "has space", platform: "android" }), null, "spaces inside");
assert.equal(parsePushBody({ token: "x".repeat(4097), platform: "android" }), null, "too long");
assert.equal(parsePushBody({ token: 42, platform: "android" }), null, "not a string");
assert.equal(parsePushBody(null), null, "no body");

console.log("push.test.ts: all checks passed");
