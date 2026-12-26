/**
 * End-to-end test of everything added for launch: verification hardening,
 * strict (per-device) sending, groups, encrypted files, calls, presence,
 * notifications, account changes, moderation, admin dashboard, cleanup.
 *
 * Starts its own backend on a free port with the LOCAL database.
 * Run: ALLOW_DESTRUCTIVE_DB=1 pnpm --filter @wpt/backend exec tsx src/db/launch-e2e-test.ts
 */
process.env.SMS_GATEWAY_NUMBER ??= "+919876543210";
process.env.SMS_GATEWAY_WEBHOOK_SECRET ??= "test-webhook-secret";
process.env.MEDIA_DIR = "/tmp/launch-e2e-media";
process.env.TRUST_PROXY = "1";
process.env.ALERT_EMAIL = "owner@test.invalid";
process.env.DASHBOARD_URL = "https://web.test.invalid/console";
process.env.TURN_URLS = "turn:turn.test.invalid:3478";
process.env.TURN_SECRET = "turn-secret";

import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import bcrypt from "bcryptjs";
import pg from "pg";
import { io as connect, type Socket } from "socket.io-client";
import { createApp } from "../app.js";
import { SignalEngine } from "@wpt/crypto";
import { setMailSender, type Mail } from "../services/mailer.js";
import { setPushDelivery, type PushNote } from "../services/push.js";
import { checkGateway } from "../services/gateway-monitor.js";
import { resetMemoryLimits } from "../services/limits.js";
import { everyHour, everyMinute } from "../services/scheduler.js";
import { getPool } from "./index.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === undefined ? "" : `\n        -> ${JSON.stringify(detail).slice(0, 500)}`}`);
}
const section = (t: string) => console.log(`\n[${t}]`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let API = "";
let ipN = 0;
let ip = "10.0.0.1";
/** Every simulated person has their own network address (through the trusted proxy). */
const nextIp = () => (ip = `10.1.${Math.floor(++ipN / 250)}.${(ipN % 250) + 1}`);
async function call(path: string, body: unknown = {}, token?: string, method = "POST"): Promise<{ status: number; json: any }> {
  const r = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function sms(event: string, from: string, message: string): Promise<number> {
  const raw = JSON.stringify({ event, payload: { phoneNumber: from, message } });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", process.env.SMS_GATEWAY_WEBHOOK_SECRET!).update(raw + ts).digest("hex");
  const r = await fetch(`${API}/webhooks/sms-gateway`, { method: "POST", headers: { "Content-Type": "application/json", "X-Signature": sig, "X-Timestamp": ts }, body: raw });
  return r.status;
}
const phoneNo = () => "+9197" + String(Math.floor(10_000_000 + Math.random() * 89_999_999));

type Person = { phone: string; userId: string; deviceId: string; token: string; refresh: string; engine: SignalEngine; name: string };
function engineFor(token: () => string): SignalEngine {
  const m = new Map<string, string>();
  return new SignalEngine({
    storage: {
      get: async (k) => m.get(k) ?? null,
      set: async (e) => {
        for (const [k, v] of Object.entries(e)) if (v === null) m.delete(k); else m.set(k, v);
      },
    },
    transport: {
      upload: async (k) => {
        const r = await call("/prekeys/upload", k, token());
        if (r.status !== 200) throw new Error(`upload ${r.status} ${JSON.stringify(r.json)}`);
      },
      countOneTimePreKeys: async () => (await call("/prekeys/count", {}, token(), "GET")).json.oneTimePreKeysRemaining,
      fetchBundle: async (id) => {
        const b = (await call(`/prekeys/bundle/${id}`, {}, token(), "GET")).json;
        return {
          identityKey: b.identityKey, signingPublicKey: b.signingKey,
          signedPreKey: { keyId: b.signedPreKeyId, publicKey: b.signedPreKey, signature: b.signedPreKeySignature },
          oneTimePreKey: b.oneTimePreKey ? { keyId: b.oneTimePreKeyId, publicKey: b.oneTimePreKey } : null,
        };
      },
    },
  });
}
async function verify(phone: string): Promise<{ status: number; json: any }> {
  nextIp();
  await call("/onboarding/accept-legal", { phoneNumber: phone });
  const s = await call("/onboarding/verify/start", { phoneNumber: phone, platform: "android" });
  if (s.status !== 200) return s;
  await sms("sms:received", phone, s.json.smsText);
  return call("/onboarding/verify/check", { verificationId: s.json.verificationId, pollToken: s.json.pollToken });
}
async function person(name: string, phone = phoneNo(), keys = true): Promise<Person> {
  const r = await verify(phone);
  if (r.json?.status !== "success") throw new Error(`login ${JSON.stringify(r)}`);
  const p = { phone, userId: r.json.userId, deviceId: r.json.deviceId, token: r.json.accessToken, refresh: r.json.refreshToken, name } as Person;
  p.engine = engineFor(() => p.token);
  await call("/profile/create", { name }, p.token);
  if (keys) await p.engine.ensureKeys();
  return p;
}
const sockets: Socket[] = [];
async function online(p: { token: string; userId: string; deviceId: string }): Promise<Socket & { got: [string, any][] }> {
  const s = connect(API.replace("/api/v1", ""), { path: "/realtime", transports: ["websocket"], reconnection: false, auth: { token: p.token, userId: p.userId, deviceId: p.deviceId } }) as Socket & { got: [string, any][] };
  s.got = [];
  s.onAny((e: string, d: unknown) => s.got.push([e, d]));
  sockets.push(s);
  await new Promise<void>((ok, no) => {
    s.on("connect", () => ok());
    s.on("connect_error", no);
  });
  return s;
}
const events = (s: { got: [string, any][] }, e: string) => s.got.filter((g) => g[0] === e).map((g) => g[1]);

async function main(): Promise<void> {
  if (process.env.ALLOW_DESTRUCTIVE_DB !== "1") throw new Error("Set ALLOW_DESTRUCTIVE_DB=1 (local database only)");
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) throw new Error("Local database only");
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL! });
  await db.connect();
  await db.query("TRUNCATE rate_limit_counters; UPDATE sms_gateway_state SET last_seen_at = NULL, alerted_at = NULL");
  const { httpServer } = createApp();
  await new Promise<void>((r) => httpServer.listen(0, r));
  API = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}/api/v1`;
  const mails: Mail[] = [];
  setMailSender(async (m) => (mails.push(m), true));
  const pushes: { platform: string; note: PushNote }[] = [];
  setPushDelivery(async (platform, _t, note) => (pushes.push({ platform, note }), "ok"));

  section("1. Verification by SMS from the user's phone");
  const alice = await person("Alice");
  const bob = await person("Bob");
  const carol = await person("Carol");
  check("three people verified and logged in", !!alice.userId && !!bob.userId && !!carol.userId);
  nextIp();
  await call("/onboarding/accept-legal", { phoneNumber: phoneNo() });
  const many = [];
  for (let i = 0; i < 12; i++) many.push((await call("/onboarding/verify/start", { phoneNumber: phoneNo(), platform: "ios" })).status);
  check("one network: 11th start in a minute is refused", many.slice(0, 10).every((s) => s !== 429) && many[10] === 429, many);
  nextIp();
  check("another network is not affected (proxy address is not shared)", (await call("/onboarding/verify/start", { phoneNumber: phoneNo(), platform: "ios" })).status !== 429);
  const again = await verify(alice.phone);
  check("same number on a new phone: same account, goes to chats", again.json.userId === alice.userId && again.json.routing === "chats", again);
  check("the old phone is logged out at once", (await call("/account/get", {}, alice.token)).status === 401);
  Object.assign(alice, { deviceId: again.json.deviceId, token: again.json.accessToken, refresh: again.json.refreshToken });
  alice.engine = engineFor(() => alice.token);
  await alice.engine.ensureKeys();
  const race = phoneNo();
  nextIp();
  await call("/onboarding/accept-legal", { phoneNumber: race });
  const rs = (await call("/onboarding/verify/start", { phoneNumber: race, platform: "android" })).json;
  await sms("sms:received", race, rs.smsText);
  const both = await Promise.all([0, 1, 2].map(() => call("/onboarding/verify/check", { verificationId: rs.verificationId, pollToken: rs.pollToken })));
  check("three checks at the same moment: exactly one login", both.filter((b) => b.json?.status === "success").length === 1, both.map((b) => b.json?.status ?? b.json?.error));

  section("2. Gateway phone alarm");
  check("ping webhook -> 200", (await sms("system:ping", "", "")) === 200);
  check("alive -> ok, no mail", (await checkGateway()) === "ok" && mails.length === 0);
  await db.query("UPDATE sms_gateway_state SET last_seen_at = now() - interval '20 minutes'");
  check("silent for 20 minutes -> one mail", (await checkGateway()) === "alerted" && (await checkGateway()) === "down" && mails.length === 1 && mails[0]!.subject.includes("OFF"), mails);
  check("health/deep answers 503 while it is off", (await call("/health/deep", {}, undefined, "GET")).status === 503);
  await sms("system:ping", "", "");
  check("back -> second mail, health ok", mails.length === 2 && mails[1]!.subject.includes("back") && (await call("/health/deep", {}, undefined, "GET")).status === 200, mails);

  section("3. Refresh token: a lost answer does not log the user out");
  const attemptId = randomBytes(16).toString("base64url");
  const r1 = await call("/onboarding/refresh", { refreshToken: bob.refresh, attemptId });
  const r2 = await call("/onboarding/refresh", { refreshToken: bob.refresh, attemptId });
  check("the same refresh repeated with its attempt id works", r1.status === 200 && r2.status === 200 && r1.json.refreshToken !== r2.json.refreshToken, r2);
  check("the token from the lost answer is dead", (await call("/account/get", {}, r1.json.accessToken)).status === 401);
  bob.token = r2.json.accessToken;
  bob.refresh = r2.json.refreshToken;
  check("the new one works", (await call("/account/get", {}, bob.token)).status === 200);
  const dave = await person("Dave");
  const d1 = await call("/onboarding/refresh", { refreshToken: dave.refresh, attemptId: randomBytes(16).toString("base64url") });
  check("a thief without the attempt id is caught and the login ends", (await call("/onboarding/refresh", { refreshToken: dave.refresh })).json.error === "REFRESH_TOKEN_REUSE" && (await call("/account/get", {}, d1.json.accessToken)).status === 401);

  section("4. Encrypted 1:1 messages, one ciphertext per device");
  const send = async (from: Person, to: Person, text: string, extra: Record<string, unknown> = {}) =>
    call("/relay/send", { strict: true, clientMessageId: randomUUID(), messageType: "text", recipients: [{ deviceId: to.deviceId, ciphertext: await from.engine.encrypt(to.deviceId, text) }], ...extra }, from.token);
  const bobSock = await online(bob);
  let m = await send(alice, bob, "hello bob");
  check("strict send accepted", m.status === 200 && m.json.count === 1, m);
  await sleep(100);
  let got = "";
  const inc = events(bobSock, "message")[0];
  await bob.engine.decrypt(alice.deviceId, inc.ciphertext, (t) => { got = t; });
  check("Bob decrypts it; the sender is named", got === "hello bob" && inc.senderUserId === alice.userId);
  const stored = await db.query("SELECT ciphertext FROM pending_messages WHERE id = $1", [inc.id]);
  check("the database holds no readable text", !stored.rows[0].ciphertext.toString("latin1").includes("hello"));
  await call("/relay/ack", { messageId: inc.id }, bob.token);
  // Bob links a browser
  const webEngine = engineFor(() => web.token);
  const webId = await webEngine.publicIdentity();
  const token = randomBytes(32).toString("base64url");
  const link = connect(API.replace("/api/v1", "/linking"), { path: "/realtime", transports: ["websocket"] });
  sockets.push(link);
  const linked = new Promise<any>((r) => link.on("accountLinked", r));
  const noSign = await new Promise<any>((r) => link.emit("register", { token: randomBytes(32).toString("base64url"), identityPublicKey: webId.identityKey }, r));
  check("a browser without real keys cannot register", noSign.ok === false);
  await new Promise((r) => link.emit("register", { token, identityPublicKey: webId.identityKey, signingPublicKey: webId.signingPublicKey }, r));
  check("phone scans the code", (await call("/linking/scan", { token }, bob.token)).status === 200);
  const w = await linked;
  const web = { userId: bob.userId, deviceId: w.deviceId, token: w.accessToken } as Person;
  await webEngine.ensureKeys();
  web.engine = webEngine;
  m = await send(alice, bob, "only the phone");
  check("sending to the phone only is refused: the list changed", m.status === 409 && m.json.error === "DEVICES_CHANGED" && m.json.devices.length === 2, m);
  const env = async (from: Person, ids: string[], t: string) => Promise.all(ids.map(async (deviceId) => ({ deviceId, ciphertext: await from.engine.encrypt(deviceId, t) })));
  m = await send(alice, bob, "", { recipients: await env(alice, m.json.devices, "both of you") });
  check("with both devices it is accepted", m.status === 200 && m.json.count === 2, m);
  m = await send(bob, alice, "from bob");
  check("Bob must also give a copy to his own browser", m.status === 409 && m.json.ownDevices.length === 1, m);
  m = await send(bob, alice, "from bob", { selfCopies: await env(bob, [web.deviceId], "copy") });
  check("accepted with the copy; one status row (Alice), none for himself", m.status === 200 && m.json.status?.state === "sent" && (await db.query("SELECT 1 FROM message_status WHERE sender_user_id=$1 AND recipient_user_id=$1", [bob.userId])).rowCount === 0, m);
  check("somebody else's queue cannot be read", (await call("/relay/poll", { deviceId: bob.deviceId }, alice.token)).status === 403);
  check("device list", (await call("/prekeys/devices", { userIds: [bob.userId] }, alice.token)).json.devices.length === 2);

  section("5. Notifications");
  await call("/push/register", { token: "bob-phone-token", platform: "android" }, bob.token);
  await call("/push/register", { token: "bob-web-token", platform: "web" }, web.token);
  pushes.length = 0;
  const toBob = async (extra = {}) => send(alice, bob, "", { recipients: await env(alice, [bob.deviceId, web.deviceId], "secret text"), ...extra });
  await toBob();
  await sleep(100);
  check("only the offline browser is notified, with the name and no content", pushes.length === 1 && pushes[0]!.platform === "web" && pushes[0]!.note.body === "New message from Alice", pushes);
  await call("/account/mute", { userId: alice.userId, muted: true }, bob.token);
  await toBob();
  await sleep(100);
  check("muted chat: no notification", pushes.length === 1);
  await toBob({ messageType: "call" });
  await sleep(100);
  check("a call still rings in a muted chat", pushes.length === 2 && pushes[1]!.note.body === "Incoming call from Alice", pushes);
  await call("/account/settings", { notificationsEnabled: false }, bob.token);
  await toBob({ messageType: "call" });
  await sleep(100);
  check("global switch off: nothing at all", pushes.length === 2);
  await call("/account/settings", { notificationsEnabled: true }, bob.token);
  await call("/account/mute", { userId: alice.userId, muted: false }, bob.token);

  section("6. Calls");
  const ice = await call("/calls/ice", {}, alice.token);
  const turn = ice.json.iceServers[1];
  check("TURN password is made for this user and ends", ice.json.relayAvailable && turn.username.endsWith(alice.userId) && turn.credential === createHmac("sha1", "turn-secret").update(turn.username).digest("base64"), ice);
  const c1 = await toBob({ messageType: "call" });
  const ttl = await db.query("SELECT extract(epoch FROM expires_at - now()) AS s FROM pending_messages WHERE id = $1", [c1.json.rows[0].id]);
  check("call set-up waits at most a minute", Number(ttl.rows[0].s) <= 60, ttl.rows);
  check("an answer may go to just the calling device", (await call("/relay/send", { strict: true, messageType: "call", clientMessageId: randomUUID(), recipients: await env(alice, [bob.deviceId], "x") }, alice.token)).status === 200);
  check("no delivery status for calls", c1.json.status === undefined);

  section("7. Online, last seen, typing");
  const aliceSock = await online(alice);
  aliceSock.emit("watch", { userIds: [bob.userId] });
  await sleep(150);
  check("Bob connected but not on screen: offline", events(aliceSock, "presence").at(-1)?.online === false, events(aliceSock, "presence"));
  bobSock.emit("active", { active: true });
  await sleep(150);
  check("app on screen: online", events(aliceSock, "presence").at(-1)?.online === true);
  bobSock.emit("typing", { userId: alice.userId, on: true });
  await sleep(100);
  check("typing arrives", events(aliceSock, "typing").at(-1)?.userId === bob.userId);
  bobSock.emit("active", { active: false });
  await sleep(150);
  check("in the background: last seen", events(aliceSock, "presence").at(-1)?.online === false && !!events(aliceSock, "presence").at(-1)?.lastSeenAt);
  await call("/account/settings", { presenceVisible: false }, bob.token);
  await sleep(150);
  check("switched off: hidden completely", events(aliceSock, "presence").at(-1)?.online === null && events(aliceSock, "presence").at(-1)?.lastSeenAt === null);
  const bobWatch = events(bobSock, "presence").length;
  bobSock.emit("watch", { userIds: [alice.userId] });
  await sleep(150);
  check("and Bob cannot see others either", events(bobSock, "presence").length > bobWatch && events(bobSock, "presence").at(-1)?.online === null);
  await call("/account/settings", { presenceVisible: true }, bob.token);

  section("8. Encrypted files");
  const file = randomBytes(300_000);
  const upload = async (p: Person, bytes: Buffer) => {
    const c = await call("/media/create", { sizeBytes: bytes.length }, p.token);
    const put = await fetch(c.json.upload.url, { method: "PUT", headers: c.json.upload.headers, body: new Uint8Array(bytes) });
    return { id: c.json.mediaId as string, put: put.status, url: c.json.upload.url as string };
  };
  const up = await upload(alice, file);
  check("message before the upload is confirmed -> refused", (await toBob({ messageType: "image", mediaId: up.id })).json.error === "MEDIA_NOT_FOUND");
  check("upload confirmed", up.put === 200 && (await call("/media/uploaded", { mediaId: up.id }, alice.token)).status === 200);
  check("the same link cannot replace the file", (await fetch(up.url, { method: "PUT", body: new Uint8Array(file) })).status === 409);
  check("nobody can fetch before it is sent", (await call("/media/fetch", { mediaId: up.id }, bob.token)).status === 404);
  check("sent", (await toBob({ messageType: "image", mediaId: up.id })).status === 200);
  check("a stranger cannot fetch it", (await call("/media/fetch", { mediaId: up.id }, carol.token)).status === 404);
  const f = await call("/media/fetch", { mediaId: up.id }, bob.token);
  const bytes = Buffer.from(await (await fetch(f.json.url)).arrayBuffer());
  check("Bob gets the exact bytes", bytes.equals(file));
  check("a changed link is refused", (await fetch(f.json.url.replace(/sig=(.)/, (_: string, c: string) => `sig=${c === "0" ? "1" : "0"}`))).status === 403);
  await call("/media/done", { mediaId: up.id }, bob.token);
  check("kept until his browser has it too", existsSync(`/tmp/launch-e2e-media/${up.id}`));
  await call("/media/done", { mediaId: up.id }, web.token);
  check("then deleted from the server", !existsSync(`/tmp/launch-e2e-media/${up.id}`) && (await db.query("SELECT 1 FROM media_objects WHERE id=$1", [up.id])).rowCount === 0);
  check("over 50 MB -> 413", (await call("/media/create", { sizeBytes: 60 * 1024 * 1024 }, alice.token)).status === 413);
  const lie = await call("/media/create", { sizeBytes: 100 }, alice.token);
  check("more bytes than announced -> refused", (await fetch(lie.json.upload.url, { method: "PUT", body: new Uint8Array(5000) })).status === 413);

  section("9. Groups");
  const gid = randomUUID();
  const hex = randomBytes(40).toString("hex");
  check("no members -> refused", (await call("/groups/create", { groupId: gid, encryptedName: hex, memberIds: [] }, alice.token)).status === 400);
  check("created with Bob and Carol", (await call("/groups/create", { groupId: gid, encryptedName: hex, memberIds: [bob.userId, carol.userId] }, alice.token)).status === 200);
  check("a repeated create is the same group", (await call("/groups/create", { groupId: gid, encryptedName: hex, memberIds: [bob.userId] }, alice.token)).json.duplicate === true);
  let gl = (await call("/groups/list", {}, carol.token)).json.groups[0];
  check("Carol sees members, roles and the encrypted name only", gl.members.length === 3 && gl.members[0].role === "owner" && gl.encryptedName === hex, gl);
  const g1 = await alice.engine.encryptGroup({ groupId: gid, selfDeviceId: alice.deviceId, epoch: 0, deviceIds: [bob.deviceId], plaintext: "hi all" });
  let gs = await call("/relay/send", { strict: true, recipientGroupId: gid, clientMessageId: randomUUID(), messageType: "text", ciphertext: g1.ciphertext, epoch: 0, deviceIds: [bob.deviceId] }, alice.token);
  check("old device list -> 409 with the right one", gs.status === 409 && gs.json.devices.length === 3, gs);
  const all = gs.json.devices.map((d: any) => d.id) as string[];
  const g2 = await alice.engine.encryptGroup({ groupId: gid, selfDeviceId: alice.deviceId, epoch: 0, deviceIds: all, plaintext: "hi all" });
  const keyEnvelopes = await env(alice, g2.needKey, JSON.stringify(g2.share));
  gs = await call("/relay/send", { strict: true, recipientGroupId: gid, clientMessageId: randomUUID(), messageType: "text", ciphertext: g2.ciphertext, epoch: 0, deviceIds: all, keyEnvelopes }, alice.token);
  check("sent once for the whole group; status per member", gs.status === 200 && gs.json.recipientCount === 2 && gs.json.count === 3, gs);
  const q = (await call("/relay/poll", {}, carol.token)).json.messages;
  check("Carol gets the key first, then the message", q.length === 2 && q[0].messageType === "system" && q[1].messageType === "text", q.map((x: any) => x.messageType));
  let share = "";
  let gtext = "";
  await carol.engine.decrypt(alice.deviceId, q[0].ciphertext, (t) => { share = t; });
  await carol.engine.receiveShare(alice.deviceId, JSON.parse(share));
  await carol.engine.decryptGroup(gid, alice.deviceId, q[1].ciphertext, (t) => { gtext = t; });
  check("Carol reads the group message", gtext === "hi all");
  check("a member cannot add, remove or change settings", (await call("/groups/add", { groupId: gid, memberIds: [dave.userId] }, bob.token)).status === 403 && (await call("/groups/remove", { groupId: gid, userId: carol.userId }, bob.token)).status === 403 && (await call("/groups/settings", { groupId: gid, whoCanSend: "admins_only" }, bob.token)).status === 403);
  check("an outsider learns nothing", (await call("/groups/add", { groupId: gid, memberIds: [dave.userId] }, carol.token.replace(/.(?=.{20}$)/, (c) => (c === "A" ? "B" : "A")))).status === 401 && (await call("/groups/leave", { groupId: gid }, (await person("Eve", phoneNo(), false)).token)).status === 404);
  check("Alice makes Bob an admin", (await call("/groups/role", { groupId: gid, userId: bob.userId, role: "admin" }, alice.token)).status === 200);
  check("an admin cannot remove or demote the owner", (await call("/groups/remove", { groupId: gid, userId: alice.userId }, bob.token)).json.error === "OWNER_PROTECTED" && (await call("/groups/role", { groupId: gid, userId: alice.userId, role: "member" }, bob.token)).json.error === "OWNER_PROTECTED");
  await call("/groups/remove", { groupId: gid, userId: carol.userId }, bob.token);
  gl = (await call("/groups/list", {}, bob.token)).json.groups[0];
  check("Carol removed: new key epoch, event written", gl.epoch === 1 && gl.members.length === 2 && gl.events.at(-1).kind === "removed" && gl.events.at(-1).targetUserId === carol.userId, gl);
  check("sending with the old epoch is refused", (await call("/relay/send", { strict: true, recipientGroupId: gid, clientMessageId: randomUUID(), messageType: "text", ciphertext: g2.ciphertext, epoch: 0, deviceIds: all }, alice.token)).status === 409);
  check("re-encrypted name accepted only for the current epoch", (await call("/groups/info", { groupId: gid, epoch: 0, encryptedName: hex }, alice.token)).status === 409 && (await call("/groups/info", { groupId: gid, epoch: 1, encryptedName: hex, rekey: true }, alice.token)).status === 200);
  await call("/groups/add", { groupId: gid, memberIds: [carol.userId] }, bob.token);
  await call("/groups/leave", { groupId: gid }, alice.token);
  gl = (await call("/groups/list", {}, bob.token)).json.groups[0];
  check("owner leaves while an admin is there: nobody is promoted", gl.members.find((x: any) => x.userId === carol.userId).role === "member" && gl.members.find((x: any) => x.userId === bob.userId).role === "admin", gl.members);
  await call("/groups/leave", { groupId: gid }, bob.token);
  gl = (await call("/groups/list", {}, carol.token)).json.groups[0];
  check("last admin leaves: the longest member becomes owner", gl.members.length === 1 && gl.members[0].role === "owner", gl.members);
  check("the last person must confirm deleting the group", (await call("/groups/leave", { groupId: gid }, carol.token)).json.error === "LAST_MEMBER" && (await call("/groups/leave", { groupId: gid, dissolve: true }, carol.token)).json.dissolved === true);

  section("10. Blocking");
  await call("/blocks/block", { userId: alice.userId }, bob.token);
  check("neither side can write", (await toBob()).json.error === "BLOCKED" && (await send(bob, alice, "x", { selfCopies: await env(bob, [web.deviceId], "c") })).json.error === "BLOCKED");
  await sleep(100);
  check("online status is hidden", events(aliceSock, "presence").at(-1)?.online === null);
  const bl = (await call("/blocks/list", {}, bob.token)).json.blocked;
  check("the blocked list shows the name", bl[0].name === "Alice");
  check("a blocked person cannot pull me into a group", (await call("/groups/create", { groupId: randomUUID(), encryptedName: hex, memberIds: [bob.userId] }, alice.token)).json.error === "NO_MEMBERS");

  section("11. Changing the number");
  const newNo = phoneNo();
  const ns = await call("/account/number/start", { phoneNumber: newNo }, alice.token);
  check("number in use -> refused; from the browser -> refused", (await call("/account/number/start", { phoneNumber: carol.phone }, alice.token)).json.error === "NUMBER_IN_USE" && (await call("/account/number/start", { phoneNumber: phoneNo() }, web.token)).json.error === "PHONE_ONLY");
  await sms("sms:received", alice.phone, ns.json.smsText);
  const checkNo = () => call("/account/number/check", { verificationId: ns.json.verificationId, pollToken: ns.json.pollToken }, alice.token);
  check("SMS from the OLD number does not count", (await checkNo()).json.status === "wrong_number");
  check("this attempt cannot be used to log in", (await call("/onboarding/verify/check", { verificationId: ns.json.verificationId, pollToken: ns.json.pollToken })).status === 404);
  await sms("sms:received", newNo, ns.json.smsText);
  check("SMS from the new number changes it", (await checkNo()).json.status === "success" && (await call("/account/get", {}, alice.token)).json.phoneNumber === newNo);
  check("still blocked by Bob after the change", (await toBob()).json.error === "BLOCKED");
  await call("/blocks/unblock", { userId: alice.userId }, bob.token);
  alice.phone = newNo;
  check("unblocked: messages work again", (await toBob()).status === 200);

  section("12. Reports and moderation");
  const rep = await call("/reports/file", { reportedUserId: alice.userId, category: "harassment", reason: "rude", messages: [{ content: "bad words", createdAt: new Date().toISOString() }] }, bob.token);
  check("report with a reason", rep.status === 200, rep);
  check("unknown reason -> refused", (await call("/reports/file", { reportedUserId: alice.userId, category: "nope" }, bob.token)).status === 400);
  const mk = async (role: string, test = false) => {
    const email = `${randomUUID()}@test.invalid`;
    await db.query("INSERT INTO dashboard_admins (email, password_hash, role, is_test_account) VALUES ($1,$2,$3,$4)", [email, await bcrypt.hash("correct horse battery", 4), role, test]);
    nextIp();
    return { email, token: (await call("/admin/login", { email, password: "correct horse battery" })).json.token as string };
  };
  await db.query("DELETE FROM dashboard_admins");
  const owner = await mk("owner");
  const admin = await mk("admin");
  const tester = await mk("admin", true);
  const det = await call(`/admin/reports/${rep.json.reportId}`, {}, admin.token, "GET");
  check("admin sees reason, evidence and account state", det.json.report.reasonDetail === "rude" && det.json.evidence[0].content === "bad words" && det.json.account.status === "active", det);
  check("a test admin sees none of it", (await call("/admin/reports", {}, tester.token, "GET")).json.reports.length === 0 && (await call(`/admin/reports/${rep.json.reportId}`, {}, tester.token, "GET")).status === 404 && (await call("/moderation/ban", { reportId: rep.json.reportId }, tester.token)).status === 404);
  check("a user token opens nothing", (await call("/admin/reports", {}, alice.token, "GET")).status === 401);
  aliceSock.got.length = 0;
  await call("/moderation/warn", { reportId: rep.json.reportId }, admin.token);
  await sleep(100);
  check("warn: the app is told, the status is visible", events(aliceSock, "account_changed").length === 1 && (await call("/account/get", {}, alice.token)).json.accountStatus === "warned");
  resetMemoryLimits();
  await call("/moderation/restrict", { reportId: rep.json.reportId }, admin.token);
  check("restrict: no new groups, no new chats, old chats still work",
    (await call("/groups/create", { groupId: randomUUID(), encryptedName: hex, memberIds: [bob.userId] }, alice.token)).json.error === "ACCOUNT_RESTRICTED" &&
      (await send(alice, dave, "hi")).json.error === "ACCOUNT_RESTRICTED" && (await toBob()).status === 200);
  let limited = 0;
  for (let i = 0; i < 14; i++) if ((await toBob()).status === 429) limited++;
  check("restricted: 12 messages a minute instead of 60", limited >= 2, limited);
  await call("/moderation/ban", { reportId: rep.json.reportId }, admin.token);
  await sleep(700);
  check("ban: signed out everywhere, connection closed", (await call("/account/get", {}, alice.token)).status === 401 && !aliceSock.connected);
  check("ban: cannot come back", (await verify(alice.phone)).json.error === "ACCOUNT_BANNED");
  await call("/moderation/reinstate", { reportId: rep.json.reportId }, admin.token);
  const back = await verify(alice.phone);
  check("undo: can log in again", back.json.status === "success", back);
  alice.token = back.json.accessToken;
  const hist = (await call(`/admin/reports/${rep.json.reportId}`, {}, admin.token, "GET")).json.history;
  check("every action is in the log with who did it", hist.length === 4 && hist.every((h: any) => h.adminEmail === admin.email), hist);

  section("13. Dashboard staff");
  check("only the owner manages staff", (await call("/admin/admins", {}, admin.token, "GET")).status === 403 && (await call("/admin/admins", {}, owner.token, "GET")).json.admins.length === 3);
  const addR = await call("/admin/admins/add", { email: "New@Test.invalid", password: "long enough password" }, owner.token);
  nextIp();
  check("owner adds an admin, who can sign in", addR.status === 200 && (await call("/admin/login", { email: "new@test.invalid", password: "long enough password" })).status === 200);
  check("short password refused", (await call("/admin/admins/add", { email: "x@test.invalid", password: "short" }, owner.token)).json.error === "WEAK_PASSWORD");
  mails.length = 0;
  nextIp();
  await call("/admin/reset/request", { email: admin.email });
  await call("/admin/reset/request", { email: owner.email });
  await sleep(100);
  const resetToken = /#reset=(\S+)/.exec(mails[0]?.text ?? "")?.[1] ?? "";
  check("reset mail goes to the owner only", mails.length === 1 && mails[0]!.to === owner.email && resetToken.length > 40, mails);
  check("reset works once and ends old sign-ins", (await call("/admin/reset/confirm", { token: resetToken, password: "a brand new password" })).status === 200 && (await call("/admin/reset/confirm", { token: resetToken, password: "a brand new password" })).status === 400 && (await call("/admin/me", {}, owner.token, "GET")).status === 401);

  section("14. Profile");
  const photo = "data:image/jpeg;base64," + randomBytes(30_000).toString("base64");
  check("a real photo is stored whole", (await call("/profile/update", { photo }, carol.token)).status === 200 && (await call("/account/people", { userIds: [carol.userId] }, bob.token)).json.people[0].photo === photo);
  check("a web address or script as photo is refused", (await call("/profile/update", { photo: "https://evil.example/x.png" }, carol.token)).status === 400 && (await call("/profile/update", { photo: "data:text/html;base64,AAAA" }, carol.token)).status === 400);
  check("name and about cannot be emptied", (await call("/profile/update", { name: "  " }, carol.token)).status === 400 && (await call("/profile/update", { about: "" }, carol.token)).status === 400);

  section("15. Log out, unlink, delete account");
  check("the phone unlinks the browser", (await call("/account/unlink-web", {}, bob.token)).json.unlinked === 1 && (await call("/account/get", {}, web.token)).status === 401);
  check("the phone itself stays logged in", (await call("/account/get", {}, bob.token)).status === 200);
  const g3 = randomUUID();
  await call("/groups/create", { groupId: g3, encryptedName: hex, memberIds: [bob.userId] }, carol.token);
  check("delete needs the word DELETE", (await call("/account/delete", { confirm: "yes" }, carol.token)).status === 400);
  check("deleted", (await call("/account/delete", { confirm: "DELETE" }, carol.token)).status === 200);
  const row = (await db.query("SELECT phone_number, name, photo, about FROM users WHERE id=$1", [carol.userId])).rows[0];
  check("number, name, photo and about are gone from the database", Object.values(row).every((v) => v === null || v === ""), row);
  const after = (await call("/groups/list", {}, bob.token)).json.groups.find((x: any) => x.groupId === g3);
  check("she left her groups; the next member is owner", after.members.length === 1 && after.members[0].role === "owner");
  check("writing to her fails", (await send(bob, carol, "hi").catch(() => ({ status: 404 }))).status === 404);
  check("the number is locked for 48 hours", (await verify(carol.phone)).json.error === "NUMBER_COOLDOWN");
  await db.query("UPDATE phone_reuse_cooldowns SET cooldown_until = now()");
  const fresh = await verify(carol.phone);
  check("after that: a completely new account", fresh.json.status === "success" && fresh.json.userId !== carol.userId, fresh);

  section("16. Cleaning up");
  await db.query("UPDATE pending_messages SET expires_at = now() - interval '1 day'");
  await everyMinute();
  await everyHour();
  check("expired and delivered messages are gone", (await db.query("SELECT 1 FROM pending_messages")).rowCount === 0);
  check("ended devices have no keys left on the server", (await db.query("SELECT 1 FROM one_time_prekeys k JOIN devices d ON d.id=k.device_id WHERE d.revoked_at IS NOT NULL")).rowCount === 0);
  check("live devices still have theirs", Number((await db.query("SELECT count(*) AS n FROM signed_prekeys WHERE device_id=$1", [bob.deviceId])).rows[0].n) === 1);

  for (const s of sockets) s.disconnect();
  await db.end();
  httpServer.close();
  await getPool().end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}
main().catch((e) => {
  console.error("\nCRASHED:", e);
  console.log(`${passed} passed, ${failed} failed before the crash`);
  process.exit(1);
});
