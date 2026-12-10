/**
 * S4-A3 — End-to-end test of the backend routes that had no e2e test yet:
 *   onboarding (check-existing-user, refresh, session/check, login/handoff),
 *   profile, blocks, reports, moderation, linking (scan/logoff).
 * (Relay, message status, groups, prekeys and X3DH already have their own
 *  e2e tests in src/db/*-e2e-test.ts.)
 *
 * Runs against a RUNNING backend on the LOCAL database. Users are created the
 * real way: reverse-SMS verification with a signed fake gateway webhook.
 *
 * Needs the same values the backend runs with:
 *   BASE_URL                    default http://localhost:4000/api/v1
 *   DATABASE_URL                local database only
 *   SMS_GATEWAY_WEBHOOK_SECRET  to sign the fake webhooks
 *   DASHBOARD_JWT_SECRET        to mint an admin token for the moderation checks
 *
 * Run: pnpm --filter @wpt/backend exec tsx src/db/routes-e2e-test.ts
 */

import "dotenv/config";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { issueAdminToken } from "../auth/jwt.js";

const BASE = process.env.BASE_URL ?? "http://localhost:4000/api/v1";
const SECRET = process.env.SMS_GATEWAY_WEBHOOK_SECRET ?? "";
const DB_URL = process.env.DATABASE_URL ?? "";

if (!SECRET || !DB_URL || !process.env.DASHBOARD_JWT_SECRET) {
  console.error("Set SMS_GATEWAY_WEBHOOK_SECRET, DASHBOARD_JWT_SECRET and DATABASE_URL first.");
  process.exit(2);
}
if (/supabase\.(co|com)/i.test(DB_URL)) {
  console.error("STOP: DATABASE_URL points at Supabase. Run this against your LOCAL database only.");
  process.exit(2);
}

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

async function call(
  path: string,
  body: unknown,
  token?: string,
  method: "POST" | "GET" = "POST",
): Promise<{ status: number; json: Json }> {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  let json: Json = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status, json };
}

function randomIndianMobile(): string {
  return "+9197" + String(Math.floor(10_000_000 + Math.random() * 89_999_999));
}

async function gatewaySms(sender: string, message: string): Promise<number> {
  const body = JSON.stringify({
    event: "sms:received",
    payload: { message, phoneNumber: sender, receivedAt: new Date().toISOString() },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", SECRET).update(body + ts).digest("hex");
  const r = await fetch(`${BASE}/webhooks/sms-gateway`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": sig, "X-Timestamp": ts },
    body,
  });
  return r.status;
}

type Session = {
  phone: string;
  accessToken: string;
  refreshToken: string;
  userId: string;
  deviceId: string;
  routing: string;
};

/** Register / log in a number through the real reverse-SMS flow. */
async function login(phone: string): Promise<Session> {
  await call("/onboarding/accept-legal", { phoneNumber: phone });
  const start = await call("/onboarding/verify/start", { phoneNumber: phone, platform: "android" });
  if (start.status !== 200) throw new Error(`verify/start ${start.status} ${JSON.stringify(start.json)}`);
  const status = await gatewaySms(phone, start.json.smsText);
  if (status !== 200) throw new Error(`webhook ${status}`);
  const done = await call("/onboarding/verify/check", {
    verificationId: start.json.verificationId,
    pollToken: start.json.pollToken,
  });
  if (done.json?.status !== "success") throw new Error(`verify/check ${JSON.stringify(done.json)}`);
  return { phone, ...done.json };
}

async function main() {
  const db = new pg.Client({ connectionString: DB_URL });
  await db.connect();
  console.log("S4-A3 routes end-to-end test\n");

  // ── Onboarding ──────────────────────────────────────────────
  console.log("onboarding");
  const phoneA = randomIndianMobile();
  const phoneB = randomIndianMobile();

  let r = await call("/onboarding/check-existing-user", { phoneNumber: phoneA });
  check("check-existing-user: new number -> exists false", r.status === 200 && r.json.exists === false, r);
  r = await call("/onboarding/check-existing-user", { phoneNumber: "123" });
  check("check-existing-user: bad number -> 400", r.status === 400, r);

  const A = await login(phoneA);
  const B = await login(phoneB);
  check("reverse-SMS login creates new users (profile_setup)", A.routing === "profile_setup" && B.routing === "profile_setup");

  r = await call("/onboarding/check-existing-user", { phoneNumber: phoneA });
  check("check-existing-user: after login -> exists true", r.json?.exists === true, r);

  r = await call("/onboarding/session/check", { deviceId: A.deviceId }, A.accessToken);
  check("session/check: own device -> isValid true", r.status === 200 && r.json.isValid === true, r);
  r = await call("/onboarding/session/check", { deviceId: A.deviceId });
  check("session/check: no token -> 401", r.status === 401, r);

  r = await call("/onboarding/refresh", { refreshToken: A.refreshToken });
  check(
    "refresh: valid token -> new access + refresh token",
    r.status === 200 && typeof r.json.accessToken === "string" && typeof r.json.refreshToken === "string",
    r,
  );
  const rotated = r.json?.refreshToken as string;
  const reuse = await call("/onboarding/refresh", { refreshToken: A.refreshToken });
  check("refresh: re-using the OLD refresh token -> 401", reuse.status === 401, reuse);
  r = await call("/onboarding/refresh", {});
  check("refresh: missing token -> 400", r.status === 400, r);

  // Reuse detection revokes the family, so log A in again for the rest.
  const A2 = await login(phoneA);
  check("existing user logs in again -> routing chats", A2.routing === "chats", A2.routing);
  void rotated;

  r = await call("/onboarding/session/check", { deviceId: A.deviceId }, A2.accessToken);
  check(
    "session/check: old device after new login -> not valid",
    r.status === 401 || (r.status === 200 && r.json.isValid === false),
    r,
  );

  r = await call("/onboarding/login/handoff", { refreshToken: A2.refreshToken });
  check("login/handoff: missing deviceInfo -> 400", r.status === 400, r);
  r = await call("/onboarding/login/handoff", {
    refreshToken: "not-a-real-token",
    deviceInfo: { deviceId: randomUUID(), deviceName: "Test", platform: "ios" },
  });
  check("login/handoff: bad refresh token -> 401", r.status === 401, r);

  // ── Profile ─────────────────────────────────────────────────
  console.log("\nprofile");
  r = await call("/profile/get", {});
  check("profile/get: no token -> 401", r.status === 401, r);
  r = await call("/profile/create", { about: "x" }, A2.accessToken);
  check("profile/create: missing name -> 400", r.status === 400, r);
  r = await call("/profile/create", { name: "Test A", about: "hello" }, A2.accessToken);
  check("profile/create: ok", r.status === 200 && r.json.success === true, r);
  r = await call("/profile/get", {}, A2.accessToken);
  check("profile/get: returns name + about", r.status === 200 && r.json.name === "Test A" && r.json.about === "hello", r);
  r = await call("/profile/update", { about: "updated" }, A2.accessToken);
  check("profile/update: ok", r.status === 200 && r.json.success === true, r);
  r = await call("/profile/get", {}, A2.accessToken);
  check("profile/get: shows the update", r.json?.about === "updated" && r.json?.name === "Test A", r);
  await call("/profile/create", { name: "Test B", about: "" }, B.accessToken);

  // ── Blocks ──────────────────────────────────────────────────
  console.log("\nblocks");
  r = await call("/blocks/block", { blockedPhone: phoneA }, A2.accessToken);
  check("block self -> 400 CANNOT_BLOCK_SELF", r.status === 400 && r.json.error === "CANNOT_BLOCK_SELF", r);
  r = await call("/blocks/block", {}, A2.accessToken);
  check("block: missing phone -> 400", r.status === 400, r);
  r = await call("/blocks/block", { blockedPhone: phoneB }, A2.accessToken);
  check("A blocks B -> success", r.status === 200 && r.json.success === true, r);
  const bHash = r.json?.blockedPhoneHash;
  r = await call("/blocks/check", { blockedPhone: phoneB }, A2.accessToken);
  check("check -> isBlocked true", r.json?.isBlocked === true, r);
  r = await call("/blocks/list", {}, A2.accessToken);
  check("list contains B's hash", Array.isArray(r.json?.blockedPhoneHashes) && r.json.blockedPhoneHashes.includes(bHash), r);
  r = await call("/blocks/block", { blockedPhone: phoneB }, A2.accessToken);
  check("blocking twice is harmless (200)", r.status === 200, r);
  r = await call("/blocks/unblock", { blockedPhone: phoneB }, A2.accessToken);
  check("unblock -> success", r.status === 200 && r.json.success === true, r);
  r = await call("/blocks/check", { blockedPhone: phoneB }, A2.accessToken);
  check("check after unblock -> isBlocked false", r.json?.isBlocked === false, r);

  // ── Reports ─────────────────────────────────────────────────
  console.log("\nreports");
  r = await call("/reports/file", { reportedPhone: phoneA }, A2.accessToken);
  check("report self -> 400 CANNOT_REPORT_SELF", r.status === 400 && r.json.error === "CANNOT_REPORT_SELF", r);
  const old = new Date(Date.now() - 8 * 24 * 3600_000).toISOString();
  const evidence = [
    ...Array.from({ length: 25 }, (_, i) => ({ content: `msg ${i}`, createdAt: new Date(Date.now() - i * 60_000).toISOString() })),
    { content: "too old", createdAt: old },
  ];
  r = await call("/reports/file", { reportedPhone: phoneB, reason: "spam", messages: evidence }, A2.accessToken);
  check("A reports B with 26 messages -> success", r.status === 200 && typeof r.json.reportId === "string", r);
  const reportId = r.json?.reportId as string;

  const ev = await db.query("SELECT count(*)::int AS n FROM report_evidence WHERE report_id = $1", [reportId]);
  check("evidence is bounded: at most 20 messages stored, none older than 7 days", ev.rows[0].n <= 20 && ev.rows[0].n > 0, ev.rows[0]);
  const tooOld = await db.query(
    "SELECT count(*)::int AS n FROM report_evidence WHERE report_id = $1 AND message_content = 'too old'",
    [reportId],
  );
  check("8-day-old message is not stored", tooOld.rows[0].n === 0, tooOld.rows[0]);

  r = await call("/reports/list", {}, A2.accessToken);
  check("list shows the report", Array.isArray(r.json?.reports) && r.json.reports.some((x: Json) => x.id === reportId), r.json);
  r = await call("/reports/get", { reportId }, A2.accessToken);
  check("get: reporter can read it", r.status === 200 && r.json.id === reportId, r);
  r = await call("/reports/get", { reportId }, B.accessToken);
  check("get: another user cannot read it -> 404", r.status === 404, r);
  r = await call("/reports/get", { reportId: "not-a-uuid" }, A2.accessToken);
  check("get: malformed reportId -> 400 (not 500)", r.status === 400, r);

  // ── Moderation ──────────────────────────────────────────────
  console.log("\nmoderation");
  r = await call("/moderation/warn", { reportId });
  check("no admin token -> 401", r.status === 401, r);
  r = await call("/moderation/warn", { reportId }, A2.accessToken);
  check("user token -> 401", r.status === 401, r);
  const ghostAdmin = await issueAdminToken(randomUUID());
  r = await call("/moderation/warn", { reportId }, ghostAdmin);
  check("token for an unknown admin -> 404 ADMIN_NOT_FOUND", r.status === 404, r);

  const adminId = randomUUID();
  await db.query(
    `INSERT INTO dashboard_admins (id, email, password_hash, role, is_test_account)
     VALUES ($1, $2, 'not-a-real-hash', 'admin', true)`,
    [adminId, `a3-${adminId}@test.invalid`],
  );
  const adminToken = await issueAdminToken(adminId);
  r = await call("/moderation/warn", {}, adminToken);
  check("missing reportId -> 400", r.status === 400, r);
  r = await call("/moderation/warn", { reportId: "not-a-uuid" }, adminToken);
  check("malformed reportId -> 400 (not 500)", r.status === 400, r);
  r = await call("/moderation/warn", { reportId: randomUUID() }, adminToken);
  check("unknown report -> 404 REPORT_NOT_FOUND", r.status === 404, r);
  r = await call("/moderation/warn", { reportId }, adminToken);
  check("warn a real report -> success", r.status === 200 && r.json.success === true && r.json.action === "warn", r);
  const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE report_id = $1", [reportId]);
  check("the action is written to audit_log", audit.rows[0].n >= 1, audit.rows[0]);

  // ── Linking ─────────────────────────────────────────────────
  console.log("\nlinking");
  r = await call("/linking/scan", { token: "short" }, A2.accessToken);
  check("scan: malformed token -> 400 INVALID_TOKEN", r.status === 400, r);
  r = await call("/linking/scan", { token: "a".repeat(43) }, A2.accessToken);
  check("scan: unknown token -> 410", r.status === 410, r);
  r = await call("/linking/scan", { token: "a".repeat(43) });
  check("scan: no token -> 401", r.status === 401, r);
  r = await call("/linking/logoff", {}, A2.accessToken);
  check("logoff from a PHONE session -> 403 NOT_A_WEB_SESSION", r.status === 403, r);

  // ── Clean up the test admin ─────────────────────────────────
  await db.query("DELETE FROM dashboard_admins WHERE id = $1", [adminId]).catch(() => undefined);
  await db.end();

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("\nCRASHED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
