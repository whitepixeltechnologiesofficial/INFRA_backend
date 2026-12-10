/**
 * S4-B5 — unit test for the /contacts/match body check (no database needed).
 * Run: pnpm --filter @wpt/backend exec tsx src/routes/contacts.test.ts
 */
import assert from "node:assert/strict";
import { MAX_HASHES_PER_REQUEST, parsePhoneHashes } from "./contacts.js";

const h = (c: string) => c.repeat(64);

assert.deepEqual(
  parsePhoneHashes({ phoneHashes: [h("a"), h("b"), h("a")] }),
  [h("a"), h("b")],
  "duplicates removed",
);
assert.equal(parsePhoneHashes({}), null, "missing list");
assert.equal(parsePhoneHashes({ phoneHashes: [] }), null, "empty list");
assert.equal(parsePhoneHashes({ phoneHashes: "abc" }), null, "not a list");
assert.equal(parsePhoneHashes({ phoneHashes: ["+919876543210"] }), null, "raw number refused");
assert.equal(parsePhoneHashes({ phoneHashes: [h("A")] }), null, "upper-case hex refused");
assert.equal(parsePhoneHashes({ phoneHashes: [h("a").slice(1)] }), null, "63 chars refused");
assert.equal(
  parsePhoneHashes({
    phoneHashes: Array.from({ length: MAX_HASHES_PER_REQUEST + 1 }, () => h("c")),
  }),
  null,
  "over the batch limit",
);
assert.equal(parsePhoneHashes(null), null, "null body");

console.log("contacts.test.ts: all checks passed");
