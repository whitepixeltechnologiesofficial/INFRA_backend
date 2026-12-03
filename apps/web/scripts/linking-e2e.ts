/**
 * S4-B3 / S4-B4 — End-to-end test of Web linking against a RUNNING backend.
 *
 * It plays both sides exactly like the real apps do:
 *   - "browser": makes a token with the web app's own code (app/lib/link-code.ts),
 *     registers it on the backend "/linking" socket channel, waits for "accountLinked";
 *   - "phone":   logs in by reverse-SMS (signed fake gateway webhook) and calls
 *     POST /linking/scan with the token read from the QR text.
 *
 * Needs (same values the backend runs with):
 *   BACKEND_URL                 default http://localhost:4000
 *   SMS_GATEWAY_WEBHOOK_SECRET  to sign the fake webhooks
 *
 * Run from the repo root:
 *   pnpm --filter @wpt/web exec tsx scripts/linking-e2e.ts
 * Use a backend running on your LOCAL database only.
 */
import { createHmac } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { generateLinkToken, linkQrText, parseLinkQr } from "../app/lib/link-code";

const BACKEND = (process.env.BACKEND_URL ?? "http://localhost:4000").replace(/\/+$/, "");
const API = `${BACKEND}/api/v1`;
const SECRET = process.env.SMS_GATEWAY_WEBHOOK_SECRET ?? "";

if (!SECRET) {
  console.error("Set SMS_GATEWAY_WEBHOOK_SECRET first (same value as the backend).");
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

async function post(path: string, body: unknown, token?: string): Promise<{ status: number; json: Json }> {
  const r = await fetch(`${API}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
  let json: Json = null;
  try {
    json = await r.json();
  } catch {
    json = null;
  }
  return { status: r.status, json };
}

async function phoneLogin(phone: string): Promise<{ accessToken: string; deviceId: string }> {
  await post("/onboarding/accept-legal", { phoneNumber: phone });
  const start = await post("/onboarding/verify/start", { phoneNumber: phone, platform: "android" });
  if (start.status !== 200) throw new Error(`verify/start ${start.status} ${JSON.stringify(start.json)}`);

  const body = JSON.stringify({
    event: "sms:received",
    payload: { message: start.json.smsText, phoneNumber: phone },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", SECRET).update(body + ts).digest("hex");
  const hook = await fetch(`${API}/webhooks/sms-gateway`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": sig, "X-Timestamp": ts },
    body,
  });
  if (hook.status !== 200) throw new Error(`webhook ${hook.status}`);

  const done = await post("/onboarding/verify/check", {
    verificationId: start.json.verificationId,
    pollToken: start.json.pollToken,
  });
  if (done.json?.status !== "success") throw new Error(`verify/check ${JSON.stringify(done.json)}`);
  return { accessToken: done.json.accessToken, deviceId: done.json.deviceId };
}

type Browser = { socket: Socket; token: string; linked: Promise<Json> };

/** Open a "browser" exactly like app/wpt/link-gate.tsx does. */
async function openBrowser(): Promise<Browser> {
  const token = generateLinkToken();
  const socket = io(`${BACKEND}/linking`, {
    path: "/realtime",
    transports: ["websocket"],
    reconnection: false,
  });
  const linked = new Promise<Json>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("no accountLinked within 5 s")), 5000);
    socket.on("accountLinked", (p: Json) => {
      clearTimeout(t);
      resolve(p);
    });
  });
  linked.catch(() => undefined);
  await new Promise<void>((resolve, reject) => {
    socket.on("connect_error", (e) => reject(e));
    socket.on("connect", () => {
      socket.emit(
        "register",
        { token, identityPublicKey: `webstub_${token.slice(0, 16)}` },
        (ack: Json) => {
          if (ack?.ok) resolve();
          else reject(new Error(`register refused: ${JSON.stringify(ack)}`));
        },
      );
    });
  });
  return { socket, token, linked };
}

async function main() {
  console.log("S4-B3 web linking end-to-end test\n");
  const phone = "+9196" + String(Math.floor(10_000_000 + Math.random() * 89_999_999));
  const P = await phoneLogin(phone);
  check("phone logged in by reverse SMS", typeof P.accessToken === "string");

  // ── Browser 1 links ──
  const b1 = await openBrowser();
  check("browser 1 registered its token on /linking", true);

  const qr = linkQrText(b1.token);
  check(
    "QR text uses the sealine-link:v1: format",
    qr.startsWith("sealine-link:v1:") && parseLinkQr(qr) === b1.token,
    qr,
  );

  let r = await post("/linking/scan", { token: parseLinkQr(qr) }, P.accessToken);
  check("phone scans -> 200 linked", r.status === 200 && r.json.linked === true, r);

  const s1 = await b1.linked.catch((e: Error) => ({ error: e.message }));
  check(
    "browser 1 receives accountLinked with its own session",
    typeof s1.accessToken === "string" && typeof s1.deviceId === "string" && s1.deviceId !== P.deviceId,
    s1,
  );
  b1.socket.disconnect();

  r = await post("/onboarding/session/check", { deviceId: s1.deviceId }, s1.accessToken);
  check("browser 1 session is valid", r.status === 200 && r.json.isValid === true, r);

  r = await post("/linking/scan", { token: b1.token }, P.accessToken);
  check("the same code cannot be used twice -> 410", r.status === 410, r);

  r = await post("/linking/scan", { token: generateLinkToken() }, P.accessToken);
  check("an unknown code -> 410", r.status === 410, r);

  r = await post("/linking/scan", { token: b1.token });
  check("scan without the phone's token -> 401", r.status === 401, r);

  // ── Browser 2 links: browser 1 must be logged out, phone stays (S4-B4 rule) ──
  const b2 = await openBrowser();
  r = await post("/linking/scan", { token: b2.token }, P.accessToken);
  check("phone links a second browser -> 200", r.status === 200, r);

  const s2 = await b2.linked.catch((e: Error) => ({ error: e.message }));
  check("browser 2 receives its session", typeof s2.accessToken === "string", s2);
  b2.socket.disconnect();

  r = await post("/onboarding/session/check", { deviceId: s1.deviceId }, s1.accessToken);
  check("browser 1 is now logged out", r.status === 401 || r.json?.isValid === false, r);

  r = await post("/onboarding/session/check", { deviceId: P.deviceId }, P.accessToken);
  check("the phone is still logged in", r.status === 200 && r.json.isValid === true, r);

  // ── Log out from browser 2 ──
  r = await post("/linking/logoff", {}, s2.accessToken);
  check("browser 2 log out -> 200", r.status === 200 && r.json.ok === true, r);

  r = await post("/onboarding/session/check", { deviceId: s2.deviceId }, s2.accessToken);
  check("browser 2 session ended", r.status === 401 || r.json?.isValid === false, r);

  r = await post("/onboarding/session/check", { deviceId: P.deviceId }, P.accessToken);
  check("the phone is still logged in after web log out", r.status === 200 && r.json.isValid === true, r);

  // ── Bad registration ──
  const bad = io(`${BACKEND}/linking`, {
    path: "/realtime",
    transports: ["websocket"],
    reconnection: false,
  });
  const ack: Json = await new Promise((resolve) => {
    bad.on("connect", () => bad.emit("register", { token: "short", identityPublicKey: "x" }, resolve));
    bad.on("connect_error", () => resolve({ ok: "connect_error" }));
  });
  bad.disconnect();
  check("register with a malformed token is refused", ack?.ok === false, ack);

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("\nCRASHED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
