import { strict as assert } from "node:assert";
import { ChatStore, memoryChatDb } from "./store.js";
import { parseEnvelope, safeFileName } from "./envelope.js";
import { callText, systemText } from "./client.js";
import type { Message } from "./types.js";

const msg = (id: string, at: number, p: Partial<Message> = {}): Message => ({ id, mine: true, kind: "text", text: id, at, status: "sent", ...p });
async function main() {
  const db = memoryChatDb();
  const s = new ChatStore(db);
  s.ensure("a", "direct", "A", 1);
  assert.equal(s.add("a", msg("1", 10), false), true);
  assert.equal(s.add("a", msg("1", 10), false), false, "same id twice");
  assert.equal(s.add("nobody", msg("9", 1), false), false);
  s.add("a", msg("3", 30, { mine: false }), true);
  s.add("a", msg("2", 20), false);
  assert.deepEqual(s.chat("a")!.messages.map((m) => m.id), ["1", "2", "3"], "by time");
  assert.equal(s.chat("a")!.unread, 1);
  s.escalate("1", "read"); s.escalate("1", "delivered");
  assert.equal(s.message("1")!.message.status, "read", "never backwards");
  s.escalate("2", "failed"); assert.equal(s.message("2")!.message.status, "failed");
  s.escalate("2", "delivered"); assert.equal(s.message("2")!.message.status, "delivered", "it arrived after all");
  const g = { group: true, members: ["x", "y"] };
  s.add("a", msg("4", 40), false);
  s.escalate("4", "read", { ...g, userId: "x" }); assert.equal(s.message("4")!.message.status, "sent");
  s.escalate("4", "delivered", { ...g, userId: "y" }); assert.equal(s.message("4")!.message.status, "delivered");
  s.escalate("4", "read", { ...g, userId: "y" }); assert.equal(s.message("4")!.message.status, "read");
  await s.saved();
  const again = new ChatStore(db); await again.load();
  assert.deepEqual(again.get(), s.get(), "disk = memory");
  again.removeChat("a"); await again.saved(); assert.equal((await db.load()).messages.length, 0);

  const id = "11111111-1111-4111-8111-111111111111";
  const bad = ["", "null", "[]", "{}", '{"t":"msg"}', '{"t":"call","callId":"x","a":"offer"}', JSON.stringify({ t: "msg", id, chat: id, kind: "image", text: "" }),
    JSON.stringify({ t: "msg", id, chat: id, kind: "text", text: " " }), JSON.stringify({ t: "gk", id: "zz", key: "1" }), '{"t":"__proto__"}'];
  for (const b of bad) assert.equal(parseEnvelope(b), null, b);
  const m = parseEnvelope(JSON.stringify({ t: "msg", id, chat: id, kind: "image", text: "", extra: 1, media: { id, key: "a".repeat(64), mime: "image/png", size: 5, thumb: "javascript:alert(1)", name: "a/b" } }));
  assert.deepEqual(m, { t: "msg", id, chat: id, kind: "image", text: "", media: { id, key: "a".repeat(64), mime: "image/png", size: 5, name: "ab" } }, "unknown and dangerous fields dropped");
  assert.equal(safeFileName("..\\x\u202Etxt.exe"), "..xtxt.exe");
  const c = (mine: boolean, outcome: "answered" | "missed", seconds = 0, video = false) => callText(msg("c", 1, { mine, kind: "call", call: { video, outcome, seconds } }));
  assert.equal(c(true, "answered", 3725), "Voice call, 1:02:05"); assert.equal(c(false, "missed", 0, true), "Missed video call"); assert.equal(c(true, "missed"), "Voice call: no answer");
  assert.equal(systemText({ event: "promoted", actor: null, target: "y" }, () => "You"), "You are now in charge of the group");
  console.log("store + envelope: all checks passed");
}
main().catch((e) => { console.error(e); process.exit(1); });
