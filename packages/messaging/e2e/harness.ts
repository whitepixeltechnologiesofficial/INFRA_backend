/** Plays real phones and browsers with Node: real backend, real sockets, real encryption. LOCAL database only. */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { MessagingClient, memoryChatDb, type ChatDb, type ClientDeps, type FileStore, type KeyValueStore } from "../src/index.js";

export const BACKEND = (process.env.BACKEND_URL ?? "http://localhost:4000").replace(/\/+$/, "");
export const API = `${BACKEND}/api/v1`;
const SECRET = process.env.SMS_GATEWAY_WEBHOOK_SECRET ?? "";

let passed = 0;
let failed = 0;
export function check(name: string, ok: boolean, detail?: unknown): void {
  if (ok) passed++;
  else failed++;
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === undefined ? "" : `\n        -> ${JSON.stringify(detail).slice(0, 700)}`}`);
  // Shown on the run's page on GitHub, without opening the log.
  if (!ok && process.env.GITHUB_ACTIONS) console.log(`::error::${name}: ${JSON.stringify(detail ?? "").slice(0, 1800)}`);
}
export const section = (t: string): void => console.log(`\n[${t}]`);
export function finish(): never {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export async function until(what: () => boolean, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (what()) return true;
    await sleep(25);
  }
  return what();
}

let n = Math.floor(Math.random() * 60000);
export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, readonly body: unknown) {
    super(code);
  }
}
async function http<T>(method: string, path: string, body: unknown, token: string | null, ip: string): Promise<T> {
  const r = await fetch(API + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Forwarded-For": ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!r.ok) throw new HttpError(r.status, String(j?.error ?? r.status), j);
  return j as T;
}
export async function sms(from: string, message: string): Promise<void> {
  const raw = JSON.stringify({ event: "sms:received", payload: { phoneNumber: from, message } });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", SECRET).update(raw + ts).digest("hex");
  const r = await fetch(`${API}/webhooks/sms-gateway`, { method: "POST", headers: { "Content-Type": "application/json", "X-Signature": sig, "X-Timestamp": ts }, body: raw });
  if (r.status !== 200) throw new Error(`webhook ${r.status}`);
}

export const memoryFiles = (): FileStore & { all: Map<string, Uint8Array> } => {
  const all = new Map<string, Uint8Array>();
  return {
    all,
    read: async (uri) => all.get(uri)!,
    save: async (id, bytes) => (all.set(`mem:${id}`, bytes), `mem:${id}`),
    remove: async (uri) => void all.delete(uri),
    put: async (l, data, progress) => {
      const r = await fetch(l.url, { method: l.method, headers: l.headers, body: data as Uint8Array<ArrayBuffer> });
      if (!r.ok) throw new HttpError(r.status, "PUT", null);
      progress(data.length);
    },
    get: async (l) => {
      const r = await fetch(l.url, { headers: l.headers });
      if (!r.ok) throw new HttpError(r.status, "GET", null);
      return new Uint8Array(await r.arrayBuffer());
    },
  };
};
export function memoryKv(): KeyValueStore & { m: Map<string, string> } {
  const m = new Map<string, string>();
  return {
    m,
    get: async (k) => m.get(k) ?? null,
    set: async (e) => {
      for (const [k, v] of Object.entries(e)) if (v === null) m.delete(k);
      else m.set(k, v);
    },
    keys: async (p) => [...m.keys()].filter((k) => k.startsWith(p)),
    clear: async () => m.clear(),
  };
}

export type Session = { userId: string; deviceId: string; token: string; ip: string; phone: string };
export async function login(phone = "+9196" + String(10_000_000 + Math.floor(Math.random() * 89_999_999)), name?: string): Promise<Session> {
  n++;
  const ip = `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${(n & 255) || 1}`;
  await http("POST", "/onboarding/accept-legal", { phoneNumber: phone }, null, ip);
  const s = await http<{ verificationId: string; pollToken: string; smsText: string }>("POST", "/onboarding/verify/start", { phoneNumber: phone, platform: "android" }, null, ip);
  await sms(phone, s.smsText);
  const r = await http<{ userId: string; deviceId: string; accessToken: string }>("POST", "/onboarding/verify/check", s, null, ip);
  if (name) await http("POST", "/profile/create", { name }, r.accessToken, ip);
  return { userId: r.userId, deviceId: r.deviceId, token: r.accessToken, ip, phone };
}

export class Device {
  client: MessagingClient;
  socket: Socket;
  files = memoryFiles();
  kv = memoryKv();
  db: ChatDb = memoryChatDb();
  incoming: string[] = [];
  logs: string[] = [];
  accounts: { accountStatus: string }[] = [];
  /** Break things on purpose. */
  failNext: ((path: string) => boolean) | null = null;
  onCall: ClientDeps["onCall"];
  constructor(readonly s: Session, readonly type: "phone" | "web" = "phone") {
    this.client = this.make();
    this.socket = this.connect();
  }
  post = <T,>(path: string, body?: unknown): Promise<T> => {
    if (this.failNext?.(path)) return Promise.reject(new TypeError("network"));
    return http<T>("POST", path, body, this.s.token, this.s.ip);
  };
  private make(): MessagingClient {
    return new MessagingClient({
      userId: this.s.userId, deviceId: this.s.deviceId, deviceType: this.type,
      post: this.post,
      get: (path) => http("GET", path, null, this.s.token, this.s.ip),
      db: this.db, kv: this.kv, files: this.files, newId: randomUUID,
      onIncoming: (_c, m) => void this.incoming.push(m.text || m.kind),
      onCall: (f, e, at) => this.onCall?.(f, e, at),
      onAccount: (a) => void this.accounts.push(a),
      log: (t) => void this.logs.push(t),
    });
  }
  private connect(): Socket {
    return io(BACKEND, { path: "/realtime", transports: ["websocket"], autoConnect: false, forceNew: true, auth: { token: this.s.token, userId: this.s.userId, deviceId: this.s.deviceId } });
  }
  async up(): Promise<this> {
    await this.client.load();
    this.client.start(this.socket);
    this.socket.connect();
    if (!(await until(() => this.socket.connected))) throw new Error("socket did not connect");
    // Keys must be on the server before others can write.
    await until(() => this.kv.m.has("registered"));
    return this;
  }
  /** The app is closed and opened again: memory is gone, the disk is not. */
  async restart(): Promise<void> {
    this.client.stop();
    this.socket.disconnect();
    this.client = this.make();
    this.socket = this.connect();
    await this.up();
  }
  texts(chatId: string): string[] {
    return (this.client.store.chat(chatId)?.messages ?? []).filter((m) => m.kind !== "system").map((m) => (m.deleted ? "[deleted]" : m.waiting ? "[waiting]" : m.text || m.kind));
  }
  last(chatId: string) {
    return this.client.store.chat(chatId)?.messages.at(-1);
  }
  down(): void {
    this.client.stop();
    this.socket.disconnect();
  }
}

/** Link a browser to this phone with the real QR flow. */
export async function linkBrowser(phone: Device): Promise<Device> {
  const { SignalEngine } = await import("@wpt/crypto");
  const kv = memoryKv();
  const id = await new SignalEngine({ storage: kv, transport: null as never }).publicIdentity();
  const token = randomBytes(32).toString("base64url");
  const sock = io(`${BACKEND}/linking`, { path: "/realtime", transports: ["websocket"], forceNew: true });
  const linked = new Promise<{ userId: string; deviceId: string; accessToken: string }>((ok) => sock.on("accountLinked", ok));
  await new Promise((ok) => sock.emit("register", { token, identityPublicKey: id.identityKey, signingPublicKey: id.signingPublicKey }, ok));
  await phone.post("/linking/scan", { token });
  const w = await linked;
  sock.disconnect();
  const d = new Device({ userId: w.userId, deviceId: w.deviceId, token: w.accessToken, ip: phone.s.ip, phone: phone.s.phone }, "web");
  for (const [k, v] of kv.m) d.kv.m.set(k, v);
  return d;
}
