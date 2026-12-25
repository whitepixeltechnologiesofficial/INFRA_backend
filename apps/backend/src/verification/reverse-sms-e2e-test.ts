/**
 * S4-B1 — end-to-end test of reverse-SMS verification against a RUNNING backend.
 *
 * It plays the gateway phone: it signs fake "sms:received" webhooks exactly
 * like the SMS Gateway app does, so no real SMS is needed.
 *
 * Needs (same values the backend runs with):
 *   BASE_URL                    default http://localhost:4000/api/v1
 *   DATABASE_URL                to read results from the database
 *   SMS_GATEWAY_WEBHOOK_SECRET  to sign the fake webhooks
 *
 * Run: pnpm --filter @wpt/backend exec tsx src/verification/reverse-sms-e2e-test.ts
 * NEVER point DATABASE_URL at the live Supabase database for this test —
 * it creates test users. Use your local database.
 */

import "dotenv/config";
import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import pg from "pg";

const BASE = process.env.BASE_URL ?? "http://localhost:4000/api/v1";
const SECRET = process.env.SMS_GATEWAY_WEBHOOK_SECRET ?? "";
const DB_URL = process.env.DATABASE_URL ?? "";

if (!SECRET || !DB_URL) {
  console.error("Set SMS_GATEWAY_WEBHOOK_SECRET and DATABASE_URL first.");
  process.exit(2);
}
if (/supabase\.(co|com)/i.test(DB_URL)) {
  console.error("STOP: DATABASE_URL points at Supabase. Run this against your LOCAL database only.");
  process.exit(2);
}

// Random test numbers each run, so the test can be repeated.
function randomIndianMobile(): string {
  return "+9198" + String(Math.floor(10_000_000 + Math.random() * 89_999_999));
}

async function post(path: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: (await r.json()) as Record<string, unknown> };
}

/** Send a webhook signed exactly like the SMS Gateway app. */
async function gatewaySms(sender: string, message: string, secret = SECRET): Promise<number> {
  const body = JSON.stringify({
    deviceId: "test-gateway",
    event: "sms:received",
    id: "evt-" + Math.random().toString(36).slice(2),
    webhookId: "wpt-verify",
    payload: {
      messageId: "msg-" + Math.random().toString(36).slice(2),
      message,
      phoneNumber: sender,
      simNumber: 1,
      receivedAt: new Date().toISOString(),
    },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", secret).update(body + ts).digest("hex");
  const r = await fetch(`${BASE}/webhooks/sms-gateway`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": sig, "X-Timestamp": ts },
    body,
  });
  return r.status;
}

let step = 0;
function ok(name: string) {
  step++;
  console.log(`  ok ${String(step).padStart(2, " ")}  ${name}`);
}

async function startFor(phone: string, platform: "android" | "ios") {
  const legal = await post("/onboarding/accept-legal", { phoneNumber: phone });
  assert.equal(legal.status, 200, "accept-legal failed: " + JSON.stringify(legal.json));
  const start = await post("/onboarding/verify/start", { phoneNumber: phone, platform });
  assert.equal(start.status, 200, "verify/start failed: " + JSON.stringify(start.json));
  return start.json as {
    verificationId: string;
    pollToken: string;
    smsText: string;
    gatewayNumber: string;
    expiresInSeconds: number;
  };
}

async function main() {
  const db = new pg.Client({ connectionString: DB_URL });
  await db.connect();
  console.log("S4-B1 reverse-SMS end-to-end test");

  // ── Happy path (Android, sender written without +91) ──
  const phoneA = randomIndianMobile();
  const a = await startFor(phoneA, "android");
  assert.match(a.smsText, /^SEALINE VERIFY [23456789A-HJKMNP-Z]{8}\nSend only if YOU are signing in now\./);
  assert.ok(a.gatewayNumber.startsWith("+"));
  assert.equal(a.expiresInSeconds, 600);
  ok("start returns SMS text, gateway number and 10-minute expiry");

  const raw = await db.query("SELECT code_hash, poll_token_hash FROM phone_verifications WHERE id = $1", [a.verificationId]);
  assert.equal(raw.rowCount, 1);
  assert.ok(!JSON.stringify(raw.rows[0]).includes(a.smsText.split(" ")[2]!), "raw code must not be stored");
  assert.ok(!JSON.stringify(raw.rows[0]).includes(a.pollToken), "raw poll token must not be stored");
  ok("database stores only hashes (no raw code, no raw poll token)");

  let c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.deepEqual(c.json, { status: "waiting" });
  ok("check before SMS -> waiting");

  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: "x".repeat(43) });
  assert.equal(c.status, 404);
  ok("check with wrong poll token -> 404");

  assert.equal(await gatewaySms("+919000000999", a.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.deepEqual(c.json, { status: "wrong_number", attemptsRemaining: 2 });
  ok("SMS from another number -> wrong_number, 2 attempts left");

  assert.equal(await gatewaySms(phoneA.replace("+91", ""), a.smsText.toLowerCase()), 200);
  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.equal(c.json.status, "success", JSON.stringify(c.json));
  assert.equal(c.json.routing, "profile_setup");
  for (const k of ["accessToken", "refreshToken", "userId", "sessionId", "deviceId"]) {
    assert.equal(typeof c.json[k], "string", k);
  }
  ok("SMS from the right number (no +91, lower case) -> success with tokens, new user -> profile_setup");

  const dev = await db.query("SELECT platform FROM devices WHERE id = $1", [c.json.deviceId]);
  assert.equal(dev.rows[0]?.platform, "android");
  const left = await db.query("SELECT 1 FROM phone_verifications WHERE phone_number = $1", [phoneA]);
  assert.equal(left.rowCount, 0);
  ok("device saved as android; verification rows deleted after success");

  c = await post("/onboarding/verify/check", { verificationId: a.verificationId, pollToken: a.pollToken });
  assert.equal(c.status, 404);
  ok("result can be collected only once");

  assert.equal(await gatewaySms(phoneA, a.smsText), 200);
  ok("late duplicate SMS is ignored with 200 (gateway will not retry)");

  // ── Existing user signs in again on iPhone ──
  await db.query("UPDATE users SET name = 'Test' WHERE phone_number = $1", [phoneA]); // finished the profile
  const b = await startFor(phoneA, "ios");
  assert.equal(await gatewaySms(phoneA, b.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: b.verificationId, pollToken: b.pollToken });
  assert.equal(c.json.status, "success");
  assert.equal(c.json.routing, "chats");
  const dev2 = await db.query("SELECT platform FROM devices WHERE id = $1", [c.json.deviceId]);
  assert.equal(dev2.rows[0]?.platform, "ios");
  ok("existing user -> routing chats; device saved as ios");
  const livePhones = await db.query("SELECT d.id FROM devices d JOIN users u ON u.id = d.user_id WHERE u.phone_number = $1 AND d.revoked_at IS NULL", [phoneA]);
  assert.deepEqual(livePhones.rows.map((r: { id: string }) => r.id), [c.json.deviceId]);
  ok("new phone login ends the old phone's device row (nobody writes to it any more)");

  // ── Cooldown, wrong-number lockout ──
  const phoneC = randomIndianMobile();
  const d = await startFor(phoneC, "android");
  const again = await post("/onboarding/verify/start", { phoneNumber: phoneC, platform: "android" });
  assert.equal(again.status, 429);
  assert.equal(again.json.error, "RESEND_COOLDOWN_ACTIVE");
  ok("second start within 30 s -> RESEND_COOLDOWN_ACTIVE");

  for (let i = 0; i < 3; i++) assert.equal(await gatewaySms("+919000000888", d.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: d.verificationId, pollToken: d.pollToken });
  assert.equal(c.json.status, "too_many_attempts");
  ok("3 SMS from a wrong number -> too_many_attempts");

  // The right number is now too late for this attempt.
  assert.equal(await gatewaySms(phoneC, d.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: d.verificationId, pollToken: d.pollToken });
  assert.equal(c.json.status, "too_many_attempts");
  const locked = await post("/onboarding/verify/start", { phoneNumber: phoneC, platform: "android" });
  assert.equal(locked.status, 429);
  assert.equal(locked.json.error, "LOCKED_OUT");
  ok("failed attempt stays failed; new start -> LOCKED_OUT for 30 s");

  // ── Expiry (forced in the DB) ──
  const phoneE = randomIndianMobile();
  const e = await startFor(phoneE, "android");
  await db.query("UPDATE phone_verifications SET expires_at = now() - interval '1 second' WHERE id = $1", [e.verificationId]);
  assert.equal(await gatewaySms(phoneE, e.smsText), 200);
  c = await post("/onboarding/verify/check", { verificationId: e.verificationId, pollToken: e.pollToken });
  assert.deepEqual(c.json, { status: "expired" });
  ok("SMS after 10 minutes -> expired");

  // ── Webhook security ──
  assert.equal(await gatewaySms(phoneE, e.smsText, "wrong-secret"), 401);
  const noSig = await fetch(`${BASE}/webhooks/sms-gateway`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(noSig.status, 401);
  assert.equal(await gatewaySms(phoneE, "hello, not a verify sms"), 200);
  ok("unsigned / wrongly signed webhooks -> 401; normal SMS ignored");

  // ── Input checks ──
  const badPlatform = await post("/onboarding/verify/start", { phoneNumber: randomIndianMobile(), platform: "web" });
  assert.equal(badPlatform.status, 400);
  const badPhone = await post("/onboarding/verify/start", { phoneNumber: "12345", platform: "ios" });
  assert.equal(badPhone.status, 400);
  ok("bad platform / bad phone -> 400");

  const oldOtp = await fetch(`${BASE}/onboarding/otp/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phoneNumber: randomIndianMobile() }),
  });
  assert.equal(oldOtp.status, 404);
  ok("old /otp/send route is gone");

  await db.end();
  console.log(`\nALL ${step} CHECKS PASSED`);
}

main().catch((err) => {
  console.error("\nFAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
