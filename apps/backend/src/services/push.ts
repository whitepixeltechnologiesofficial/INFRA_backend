/**
 * Push notifications (TAD 10). Sent only to devices with NO live connection.
 * The text never contains message content (PRD 5.12):
 *   1:1     "New message from <name>"
 *   groups  "New message in a group" (the server cannot read group names)
 *   calls   "Incoming call from <name>"
 *
 * Each service works as soon as its keys are set, and is skipped until then:
 *   Android  FCM_SERVICE_ACCOUNT_JSON  (the service-account file, as one line)
 *   iPhone   APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_SANDBOX=1 for test builds
 *   Web      VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:...)
 */
import http2 from "node:http2";
import { and, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { SignJWT, importPKCS8 } from "jose";
import webpush from "web-push";
import { getDb } from "../db/index.js";
import { chatMutes } from "../db/chat-mutes-schema.js";
import { pushTokens } from "../db/push-tokens-schema.js";
import { users } from "../db/users-schema.js";

export type PushJob = {
  kind: "message" | "call";
  deviceIds: string[];
  recipientUserId: string;
  senderUserId: string;
  groupId?: string;
};
export type PushNote = { kind: "message" | "call"; title: string; body: string; chatId: string };
type Outcome = "ok" | "gone" | "error" | "off";

const APP = process.env.APP_NAME ?? "Sealine";

// ── Android: FCM HTTP v1 ──
type ServiceAccount = { project_id: string; client_email: string; private_key: string };
let fcmToken: { value: string; until: number } | null = null;
function serviceAccount(): ServiceAccount | null {
  try {
    const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
    const sa = raw ? (JSON.parse(raw) as ServiceAccount) : null;
    return sa?.project_id && sa.client_email && sa.private_key ? sa : null;
  } catch {
    console.error("[push] FCM_SERVICE_ACCOUNT_JSON is not valid JSON");
    return null;
  }
}
async function fcmAccessToken(sa: ServiceAccount): Promise<string> {
  if (fcmToken && fcmToken.until > Date.now()) return fcmToken.value;
  const jwt = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(sa.client_email)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(await importPKCS8(sa.private_key, "RS256"));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
    signal: AbortSignal.timeout(10_000),
  });
  const j = (await r.json()) as { access_token?: string; expires_in?: number };
  if (!r.ok || !j.access_token) throw new Error(`Google refused the service account (${r.status})`);
  fcmToken = { value: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 120) * 1000 };
  return j.access_token;
}
async function sendFcm(token: string, n: PushNote): Promise<Outcome> {
  const sa = serviceAccount();
  if (!sa) return "off";
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await fcmAccessToken(sa)}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: n.title, body: n.body },
        data: { kind: n.kind, chatId: n.chatId },
        android: {
          priority: "HIGH",
          ttl: n.kind === "call" ? "45s" : "2419200s",
          notification: { channel_id: n.kind === "call" ? "calls" : "messages", tag: `${n.kind}:${n.chatId}` },
        },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (r.ok) return "ok";
  const text = await r.text();
  return r.status === 404 || text.includes("UNREGISTERED") ? "gone" : "error";
}

// ── iPhone: APNs ──
let apnsJwt: { value: string; until: number } | null = null;
async function sendApns(token: string, n: PushNote): Promise<Outcome> {
  const { APNS_KEY_P8, APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_SANDBOX } = process.env;
  if (!APNS_KEY_P8 || !APNS_KEY_ID || !APNS_TEAM_ID || !APNS_BUNDLE_ID) return "off";
  if (!apnsJwt || apnsJwt.until < Date.now()) {
    const value = await new SignJWT({})
      .setProtectedHeader({ alg: "ES256", kid: APNS_KEY_ID })
      .setIssuer(APNS_TEAM_ID)
      .setIssuedAt()
      .sign(await importPKCS8(APNS_KEY_P8.replace(/\\n/g, "\n"), "ES256"));
    apnsJwt = { value, until: Date.now() + 40 * 60_000 }; // Apple: refresh every 20 to 60 minutes
  }
  const jwt = apnsJwt.value;
  return new Promise<Outcome>((done) => {
    const c = http2.connect(APNS_SANDBOX === "1" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com");
    const end = (o: Outcome) => {
      c.close();
      done(o);
    };
    c.on("error", () => end("error"));
    const req = c.request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": APNS_BUNDLE_ID,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + (n.kind === "call" ? 45 : 2_419_200)),
      "apns-collapse-id": `${n.kind}:${n.chatId}`.slice(0, 64),
    });
    req.setTimeout(10_000, () => end("error"));
    let status = 0;
    req.on("response", (h) => {
      status = Number(h[":status"]);
    });
    req.on("data", () => undefined);
    req.on("end", () => end(status === 200 ? "ok" : status === 410 ? "gone" : "error"));
    req.on("error", () => end("error"));
    req.end(
      JSON.stringify({
        aps: { alert: { title: n.title, body: n.body }, sound: "default", ...(n.kind === "call" ? { "interruption-level": "time-sensitive" } : {}) },
        kind: n.kind,
        chatId: n.chatId,
      }),
    );
  });
}

// ── Browser: Web Push. The token column holds the subscription JSON, base64url. ──
export const vapidPublicKey = (): string | null => process.env.VAPID_PUBLIC_KEY ?? null;
async function sendWeb(token: string, n: PushNote): Promise<Outcome> {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY || !VAPID_SUBJECT) return "off";
  try {
    const sub = JSON.parse(Buffer.from(token, "base64url").toString("utf8")) as webpush.PushSubscription;
    await webpush.sendNotification(sub, JSON.stringify(n), {
      TTL: n.kind === "call" ? 45 : 2_419_200,
      urgency: "high",
      vapidDetails: { subject: VAPID_SUBJECT, publicKey: VAPID_PUBLIC_KEY, privateKey: VAPID_PRIVATE_KEY },
      timeout: 10_000,
    });
    return "ok";
  } catch (err) {
    const code = (err as { statusCode?: number }).statusCode;
    return code === 404 || code === 410 ? "gone" : "error";
  }
}

type Deliver = (platform: string, token: string, n: PushNote) => Promise<Outcome>;
const deliverReal: Deliver = (platform, token, n) =>
  platform === "android" ? sendFcm(token, n) : platform === "ios" ? sendApns(token, n) : sendWeb(token, n);
let deliver: Deliver = deliverReal;
/** Tests only. */
export function setPushDelivery(d: Deliver | null): void {
  deliver = d ?? deliverReal;
}

/** Global switch first, then per-chat mute (TAD 10.4). A muted chat still rings for calls. */
export async function notifyDevices(job: PushJob): Promise<void> {
  if (job.deviceIds.length === 0) return;
  try {
    const db = getDb();
    const tokens = await db.select().from(pushTokens).where(inArray(pushTokens.deviceId, job.deviceIds));
    if (tokens.length === 0) return;
    const people = await db
      .select({ id: users.id, name: users.name, on: users.globalNotificationsEnabled })
      .from(users)
      .where(inArray(users.id, [job.recipientUserId, job.senderUserId]));
    if (!people.find((p) => p.id === job.recipientUserId)?.on) return;
    if (job.kind === "message") {
      const [muted] = await db
        .select({ id: chatMutes.id })
        .from(chatMutes)
        .where(
          and(
            eq(chatMutes.userId, job.recipientUserId),
            job.groupId ? eq(chatMutes.groupId, job.groupId) : eq(chatMutes.mutedUserId, job.senderUserId),
            or(isNull(chatMutes.mutedUntil), gt(chatMutes.mutedUntil, new Date())),
          ),
        )
        .limit(1);
      if (muted) return;
    }
    const from = people.find((p) => p.id === job.senderUserId)?.name || `${APP} user`;
    const note: PushNote = {
      kind: job.kind,
      title: APP,
      body: job.kind === "call" ? `Incoming call from ${from}` : job.groupId ? "New message in a group" : `New message from ${from}`,
      chatId: job.groupId ?? job.senderUserId,
    };
    await Promise.all(
      tokens.map(async (t) => {
        const r = await deliver(t.platform, t.token, note).catch((): Outcome => "error");
        if (r === "gone") await db.delete(pushTokens).where(eq(pushTokens.id, t.id));
        if (r === "error") console.error(`[push] ${t.platform} delivery failed`);
      }),
    );
  } catch {
    console.error("[push] failed"); // a push must never break sending
  }
}
