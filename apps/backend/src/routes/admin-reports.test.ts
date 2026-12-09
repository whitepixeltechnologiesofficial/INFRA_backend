/**
 * S4-B8 — unit test for the /admin/reports query check (no database needed).
 * Run: pnpm --filter @wpt/backend exec tsx src/routes/admin-reports.test.ts
 */

import assert from "node:assert/strict";
import { parseReportsQuery } from "./admin.js";

assert.deepEqual(parseReportsQuery({}), { status: null, limit: 50, offset: 0 }, "defaults");
assert.deepEqual(parseReportsQuery({ status: "pending", limit: "10", offset: "20" }), {
  status: "pending",
  limit: 10,
  offset: 20,
});
assert.equal(parseReportsQuery({ status: "deleted" }).status, null, "unknown status ignored");
assert.equal(parseReportsQuery({ status: ["pending"] }).status, null, "array ignored");
assert.equal(parseReportsQuery({ limit: "5000" }).limit, 100, "limit capped at 100");
assert.equal(parseReportsQuery({ limit: "0" }).limit, 1, "limit at least 1");
assert.equal(parseReportsQuery({ limit: "abc" }).limit, 50, "bad limit -> default");
assert.equal(parseReportsQuery({ offset: "-3" }).offset, 0, "negative offset -> 0");

console.log("admin-reports.test.ts: all checks passed");
