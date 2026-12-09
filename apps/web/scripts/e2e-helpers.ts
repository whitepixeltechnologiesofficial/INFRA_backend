/**
* Shared helpers for the Web end-to-end scripts (S4-B4, S4-B5, S4-B6).
*
* They play the phone and the browser exactly like the real apps:
* - phoneLogin(): logs a phone in by reverse SMS (signed fake gateway webhook)
* - linkBrowser(): a browser registers a QR token, the phone scans it
* - mainSocket(): opens the browser's live connection (same auth as
* app/lib/socket.ts)
*
* Needs (same values the backend runs with):
* BACKEND_URL default http://localhost:4000
* SMS_GATEWAY_WEBHOOK_SECRET to sign the fake webhooks
* Use a backend running on your LOCAL database only.
*/
import { createHmac } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { generateLinkToken } from "../app/lib/link-code";
export const BACKEND = (process.env.BACKEND_URL ??
"http://localhost:4000").replace(/\/+$/, "");
export const API = `${BACKEND}/api/v1`;
const SECRET = process.env.SMS_GATEWAY_WEBHOOK_SECRET ?? "";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;
export type Phone = { phone: string; userId: string; accessToken: string; deviceId: string };
export type BrowserSession = {
accessToken: string;
refreshToken: string;
userId: string;
deviceId: string;
sessionId: string;
};
let passed = 0;
let failed = 0;
export function check(name: string, ok: boolean, detail?: unknown): void {
if (ok) {
passed++;
console.log(` PASS ${name}`);
} else {
failed++;
console.log(` FAIL ${name}${detail !== undefined ? `\n ->
${JSON.stringify(detail)}` : ""}`);
}
}
export function finish(): never {
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
}
export function requireSecret(): void {
if (!SECRET) {
console.error("Set SMS_GATEWAY_WEBHOOK_SECRET first (same value as the backend).");
process.exit(2);
}
}
export async function post(path: string, body: unknown, token?: string): Promise<{
status: number; json: Json }> {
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
export function randomPhone(): string {
return "+9196" + String(Math.floor(10_000_000 + Math.random() * 89_999_999));
}
/** Log a phone in by reverse SMS. A new number also gets a profile name. */
export async function phoneLogin(phone: string, name?: string): Promise<Phone> {
await post("/onboarding/accept-legal", { phoneNumber: phone });
const start = await post("/onboarding/verify/start", { phoneNumber: phone,
platform: "android" });
if (start.status !== 200) throw new Error(`verify/start ${start.status}
${JSON.stringify(start.json)}`);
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
const p: Phone = {
phone,
userId: done.json.userId,
accessToken: done.json.accessToken,
deviceId: done.json.deviceId,
};
if (name) {
const r = await post("/profile/create", { name }, p.accessToken);
if (r.status !== 200 && r.status !== 201) throw new Error(`profile/create
${r.status} ${JSON.stringify(r.json)}`);
}
return p;
}
/** A browser shows a QR code and the phone scans it. Returns the browser's
session. */
export async function linkBrowser(phone: Phone): Promise<BrowserSession> {
const token = generateLinkToken();
const socket = io(`${BACKEND}/linking`, { path: "/realtime", transports:
["websocket"], reconnection: false });
const linked = new Promise<Json>((resolve, reject) => {
const t = setTimeout(() => reject(new Error("no accountLinked within 5 s")),
5000);
socket.on("accountLinked", (p: Json) => {
clearTimeout(t);
resolve(p);
});
});
linked.catch(() => undefined);
await new Promise<void>((resolve, reject) => {
socket.on("connect_error", (e) => reject(e));
socket.on("connect", () => {
socket.emit("register", { token, identityPublicKey: `webstub_${token.slice(0,
16)}` }, (ack: Json) =>
ack?.ok ? resolve() : reject(new Error(`register refused:
${JSON.stringify(ack)}`)),
);
});
});
const r = await post("/linking/scan", { token }, phone.accessToken);
if (r.status !== 200) throw new Error(`linking/scan ${r.status}
${JSON.stringify(r.json)}`);
const s = await linked;
socket.disconnect();
return {
accessToken: s.accessToken,
refreshToken: s.refreshToken,
userId: s.userId,
deviceId: s.deviceId,
sessionId: s.sessionId,
};
}
/**
* Open a live connection with the same auth the web app sends.
* Resolves with the socket once connected, or rejects with the backend's
* refusal message (for example "Session revoked").
*/
export function mainSocket(auth: { accessToken: string; userId: string; deviceId: string }): Promise<Socket> {
const socket = io(BACKEND, {
path: "/realtime",
transports: ["websocket"],
reconnection: false,
auth: { token: auth.accessToken, userId: auth.userId, deviceId: auth.deviceId },
});
return new Promise((resolve, reject) => {
socket.on("connect", () => resolve(socket));
socket.on("connect_error", (e) => {
socket.disconnect();
reject(e);
});
});
}
/** Wait for one event on a socket, or fail after `ms`. */
export function waitFor<T = Json>(socket: Socket, event: string, ms = 5000):
Promise<T> {
return new Promise((resolve, reject) => {
const t = setTimeout(() => reject(new Error(`no "${event}" within ${ms} ms`)),
ms);
socket.once(event, (payload: T) => {
clearTimeout(t);
resolve(payload);
});
});
}
export function sleep(ms: number): Promise<void> {
return new Promise((r) => setTimeout(r, ms));
}