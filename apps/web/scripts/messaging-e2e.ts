/**
* S4-B6 — 1:1 messaging end-to-end test against a RUNNING backend.
*
* Plays Asha's BROWSER and Bala's PHONE with the same calls the web app
* makes (lib/messaging.ts) and the same stub encryption (@wpt/crypto).
* 1. live: browser sends -> phone gets "message" with senderUserId
* 2. phone acks -> browser gets message_status "delivered" (grey circle)
* 3. phone reads -> browser gets "read" (blue circle)
* 4. the same clientMessageId sent again is not stored twice
* 5. phone -> browser while the browser is CLOSED: delivered on its next
* connect, with senderUserId (offline queue, TAD §9.2)
* 6. /relay/status/sync returns the current status (used on every connect)
* 7. a message over 65,536 characters is refused (413)
*
* Run from the repo root:
* pnpm --filter @wpt/web exec tsx scripts/messaging-e2e.ts
*/
import { randomUUID } from "node:crypto";
import { getMessageCrypto } from "@wpt/crypto/message-crypto";
import { MAX_TEXT_LENGTH } from "@wpt/shared";
import {
check,
finish,
linkBrowser,
mainSocket,
phoneLogin,
post,
randomPhone,
requireSecret,
sleep,
waitFor,
type Json,
} from "./e2e-helpers";
async function main() {
requireSecret();
console.log("S4-B6 messaging end-to-end test\n");
const crypto = getMessageCrypto();
const asha = await phoneLogin(randomPhone(), "Asha Tester");
const bala = await phoneLogin(randomPhone(), "Bala Tester");
const web = await linkBrowser(asha);
const webSock = await mainSocket(web);
const balaSock = await mainSocket({ accessToken: bala.accessToken, userId:
bala.userId, deviceId: bala.deviceId });
// ── 1. live send ──
const id1 = randomUUID();
const incoming = waitFor<Json>(balaSock, "message");
let r = await post(
"/relay/send",
{
clientMessageId: id1,
recipientUserId: bala.userId,
ciphertext: await crypto.encryptForDevice({ recipientDeviceId: bala.userId,
plaintext: "வணக்கம் Bala 👋" }),
messageType: "text",
},
web.accessToken,
);
check("browser sends -> 200", r.status === 200 && r.json.success === true, r);
check("server status starts at sent (green clock)", r.json?.status?.state ===
"sent", r.json?.status);
const m1 = await incoming;
check("phone receives it live with senderUserId", m1.senderUserId === asha.userId && m1.clientMessageId === id1, m1);
const text = await crypto.decryptFromDevice({ senderDeviceId: m1.senderDeviceId, ciphertextHex: m1.ciphertext });
check("text survives the round trip (Tamil + emoji)", text === "வணக்கம் Bala 👋", text);
// ── 2. delivered ──
const delivered = waitFor<Json>(webSock, "message_status");
r = await post("/relay/ack", { messageId: m1.id }, bala.accessToken);
check("phone acks -> 200", r.status === 200, r);
const s2 = await delivered;
check("browser gets status delivered (grey circle)", s2.clientMessageId === id1 && s2.state === "delivered", s2);
// ── 3. read ──
const read = waitFor<Json>(webSock, "message_status");
r = await post("/relay/status/read", { senderDeviceId: m1.senderDeviceId,
clientMessageId: id1 }, bala.accessToken);
check("phone reports read -> 200", r.status === 200, r);
const s3 = await read;
check("browser gets status read (blue circle)", s3.clientMessageId === id1 && s3.state === "read", s3);
// ── 4. retry with the same id ──
r = await post(
"/relay/send",
{
clientMessageId: id1,
recipientUserId: bala.userId,
ciphertext: await crypto.encryptForDevice({ recipientDeviceId: bala.userId,
plaintext: "x" }),
messageType: "text",
},
web.accessToken,
);
check("same clientMessageId again -> duplicate, nothing new stored", r.status === 200 && r.json.duplicate === true, r);
// ── 5. browser closed, phone sends ──
webSock.disconnect();
await sleep(300);
const id5 = randomUUID();
r = await post(
"/relay/send",
{
clientMessageId: id5,
recipientUserId: asha.userId,
ciphertext: await crypto.encryptForDevice({ recipientDeviceId: asha.userId, plaintext: "Seen my message?" }),
messageType: "text",
},
bala.accessToken,
);
check("phone sends while the browser is closed -> 200", r.status === 200, r);
const back = await mainSocket(web);
const queued = await waitFor<Json>(back, "message").catch((e: Error) => ({ error: e.message }));
check(
"browser gets it on reconnect, with senderUserId",
queued.clientMessageId === id5 && queued.senderUserId === bala.userId,
queued,
);
r = await post("/relay/ack", { messageId: queued.id }, web.accessToken);
check("browser acks -> 200", r.status === 200, r);
// ── 6. status sync ──
r = await post("/relay/status/sync", { clientMessageIds: [id1] },
web.accessToken);
check("status sync on connect returns read", r.status === 200 && r.json.statuses?.[0]?.clientMessageId === id1 && r.json.statuses[0].state === "read", r);
// ── 7. too long ──
r = await post(
"/relay/send",
{
clientMessageId: randomUUID(),
recipientUserId: bala.userId,
ciphertext: await crypto.encryptForDevice({ recipientDeviceId: bala.userId, plaintext: "a".repeat(MAX_TEXT_LENGTH * 5) }),
messageType: "text",
},
web.accessToken,
);
check("a message far over the limit -> 413", r.status === 413, r.status);
back.disconnect();
balaSock.disconnect();
finish();
}
main().catch((err) => {
console.error("\nCRASHED:", err instanceof Error ? err.message : err);
process.exit(1);
});