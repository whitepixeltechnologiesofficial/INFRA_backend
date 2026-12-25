/** Tests of the real engine: two and three devices talking through a fake prekey server. */
import { strict as assert } from "node:assert";
import { DecryptError, IdentityChangedError, SignalEngine, fromBase64, openText, newSecretKey, sealText, toBase64, type CryptoStorage, type KeyUpload } from "./signal-engine.js";
import { decryptMedia, encryptMedia, encryptedSize, MEDIA_CHUNK } from "./media-crypto.js";
import { utf8DecodeBytes } from "./utf8.js";

let n = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  n++;
  console.log(`  ok ${n} ${name}`);
}

class Mem implements CryptoStorage {
  m = new Map<string, string>();
  async get(k: string) { return this.m.get(k) ?? null; }
  async set(e: Record<string, string | null>) {
    for (const [k, v] of Object.entries(e)) if (v === null) this.m.delete(k); else this.m.set(k, v);
  }
}
class Server {
  dev = new Map<string, { id: KeyUpload; spk?: KeyUpload["signedPreKey"]; opk: { keyId: number; publicKey: string }[] }>();
  transport(self: string) {
    return {
      upload: async (k: KeyUpload) => {
        const d = this.dev.get(self) ?? { id: k, opk: [] };
        if (k.signedPreKey) d.spk = k.signedPreKey;
        d.opk.push(...(k.oneTimePreKeys ?? []));
        this.dev.set(self, d);
      },
      countOneTimePreKeys: async () => this.dev.get(self)?.opk.length ?? 0,
      fetchBundle: async (id: string) => {
        const d = this.dev.get(id)!;
        return { identityKey: d.id.identityKey, signingPublicKey: d.id.signingPublicKey, signedPreKey: d.spk!, oneTimePreKey: d.opk.shift() ?? null };
      },
    };
  }
}
let clock = 1_700_000_000_000;
async function device(server: Server, id: string) {
  const storage = new Mem();
  const e = new SignalEngine({ storage, transport: server.transport(id), now: () => clock });
  await e.ensureKeys();
  return { id, storage, e };
}
type D = Awaited<ReturnType<typeof device>>;
async function dec(to: D, from: D, hex: string): Promise<string> {
  let got = "";
  await to.e.decrypt(from.id, hex, (t) => { got = t; });
  return got;
}
const fails = (p: Promise<unknown>, reason: string) =>
  assert.rejects(p, (e: unknown) => e instanceof DecryptError && e.reason === reason);

async function main() {
  await test("first message, answer, and 50 messages each way", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    assert.equal(await dec(b, a, await a.e.encrypt("b", "வணக்கம் 👋")), "வணக்கம் 👋");
    assert.equal(await dec(a, b, await b.e.encrypt("a", "hello")), "hello");
    for (let i = 0; i < 50; i++) {
      assert.equal(await dec(b, a, await a.e.encrypt("b", `a${i}`)), `a${i}`);
      assert.equal(await dec(a, b, await b.e.encrypt("a", `b${i}`)), `b${i}`);
    }
  });
  await test("the text is not in the ciphertext; equal texts give different ciphertexts; length is hidden", async () => {
    const s = new Server(); const a = await device(s, "a"); await device(s, "b");
    const x = await a.e.encrypt("b", "attack at dawn"); const y = await a.e.encrypt("b", "attack at dawn");
    assert.notEqual(x, y);
    assert.ok(!x.includes(Buffer.from("attack").toString("hex")));
    assert.equal((await a.e.encrypt("b", "a")).length, (await a.e.encrypt("b", "a".repeat(150))).length);
  });
  await test("out of order, and several messages before the first answer", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    const m = [] as string[]; for (let i = 0; i < 6; i++) m.push(await a.e.encrypt("b", `m${i}`));
    for (const i of [3, 0, 5, 1, 4, 2]) assert.equal(await dec(b, a, m[i]!), `m${i}`);
  });
  await test("the same ciphertext cannot be opened twice", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    const x = await a.e.encrypt("b", "once"); await dec(b, a, x);
    await fails(dec(b, a, x), "bad_message");
  });
  await test("changing any byte is detected", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    await dec(b, a, await a.e.encrypt("b", "hi")); await dec(a, b, await b.e.encrypt("a", "yo"));
    const good = await a.e.encrypt("b", "pay 10");
    for (const pos of [4, 40, 70, 78, 90, good.length - 2]) {
      const flip = (parseInt(good.slice(pos, pos + 2), 16) ^ 1).toString(16).padStart(2, "0");
      await assert.rejects(dec(b, a, good.slice(0, pos) + flip + good.slice(pos + 2)));
    }
    assert.equal(await dec(b, a, good), "pay 10");
  });
  await test("crash while saving the message: the second delivery still opens", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    const x = await a.e.encrypt("b", "keep me");
    await assert.rejects(b.e.decrypt("a", x, () => { throw new Error("disk full"); }));
    assert.equal(await dec(b, a, x), "keep me");
  });
  await test("both write first at the same time", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    const x = await a.e.encrypt("b", "from a"); const y = await b.e.encrypt("a", "from b");
    assert.equal(await dec(b, a, x), "from a"); assert.equal(await dec(a, b, y), "from b");
    for (let i = 0; i < 4; i++) {
      assert.equal(await dec(b, a, await a.e.encrypt("b", `x${i}`)), `x${i}`);
      assert.equal(await dec(a, b, await b.e.encrypt("a", `y${i}`)), `y${i}`);
    }
  });
  await test("no one-time prekeys left still works", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    s.dev.get("b")!.opk = [];
    assert.equal(await dec(b, a, await a.e.encrypt("b", "ok")), "ok");
  });
  await test("one-time prekeys are refilled below 20 and are used once", async () => {
    const s = new Server(); const b = await device(s, "b"); const a = await device(s, "a");
    await dec(b, a, await a.e.encrypt("b", "x"));
    assert.equal(await b.storage.get("opk:1"), null);
    s.dev.get("b")!.opk = s.dev.get("b")!.opk.slice(0, 19);
    await b.e.ensureKeys();
    assert.equal(s.dev.get("b")!.opk.length, 119);
    assert.equal(new Set(s.dev.get("b")!.opk.map((o) => o.keyId)).size, 119);
  });
  await test("signed prekey rotates weekly; a message to the old one still opens", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    const x = await a.e.encrypt("b", "slow post"); const before = s.dev.get("b")!.spk!.keyId;
    clock += 8 * 86_400_000; await b.e.ensureKeys();
    assert.ok(s.dev.get("b")!.spk!.keyId > before);
    assert.equal(await dec(b, a, x), "slow post");
  });
  await test("a forged signed prekey is refused", async () => {
    const s = new Server(); const a = await device(s, "a"); await device(s, "b"); const evil = await device(s, "e");
    s.dev.get("b")!.spk = { ...s.dev.get("b")!.spk!, publicKey: s.dev.get("e")!.spk!.publicKey };
    void evil; await assert.rejects(a.e.encrypt("b", "x"), /signature/);
  });
  await test("a swapped identity key is refused", async () => {
    const s = new Server(); const a = await device(s, "a"); await device(s, "b"); await a.e.encrypt("b", "x");
    const other = new Server(); await device(other, "b"); s.dev.set("b", other.dev.get("b")!);
    await a.e.resetSession("b");
    await assert.rejects(a.e.encrypt("b", "y"), (e: unknown) => e instanceof IdentityChangedError);
  });
  await test("lost session: receiver says no_session, a reset heals it", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    await dec(b, a, await a.e.encrypt("b", "1")); await dec(a, b, await b.e.encrypt("a", "2"));
    await b.storage.set({ "session:a": null });
    await fails(dec(b, a, await a.e.encrypt("b", "lost")), "no_session");
    await dec(a, b, await b.e.encrypt("a", "reset"));
    assert.equal(await dec(b, a, await a.e.encrypt("b", "healed")), "healed");
  });
  await test("group: everyone reads, a member who left cannot, a new member cannot read old messages", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b"); const c = await device(s, "c");
    const send = async (epoch: number, to: string[], text: string) => {
      const r = await a.e.encryptGroup({ groupId: "g", selfDeviceId: "a", epoch, deviceIds: to, plaintext: text });
      return r;
    };
    const read = async (d: D, hex: string) => { let t = ""; await d.e.decryptGroup("g", "a", hex, (x) => { t = x; }); return t; };
    const r1 = await send(0, ["b"], "one"); assert.deepEqual(r1.needKey, ["b"]);
    await b.e.receiveShare("a", r1.share); await a.e.markShared("g", r1.keyId, ["b"]);
    assert.equal(await read(b, r1.ciphertext), "one");
    const r2 = await send(0, ["b", "c"], "two"); assert.deepEqual(r2.needKey, ["c"]); assert.equal(r2.keyId, r1.keyId);
    await c.e.receiveShare("a", r2.share); await a.e.markShared("g", r2.keyId, ["c"]);
    assert.equal(await read(c, r2.ciphertext), "two"); assert.equal(await read(b, r2.ciphertext), "two");
    await fails(read(c, r1.ciphertext), "bad_message");
    const r3 = await send(1, ["b"], "without c"); assert.notEqual(r3.keyId, r2.keyId); assert.deepEqual(r3.needKey, ["b"]);
    await fails(read(c, r3.ciphertext), "no_sender_key");
    await b.e.receiveShare("a", r3.share); assert.equal(await read(b, r3.ciphertext), "without c");
  });
  await test("group: a member cannot forge a message from another member", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    const r = await a.e.encryptGroup({ groupId: "g", selfDeviceId: "a", epoch: 0, deviceIds: ["b"], plaintext: "x" });
    await b.e.receiveShare("a", r.share);
    await fails(b.e.decryptGroup("other-group", "a", r.ciphertext, () => undefined), "no_sender_key");
    const bad = r.ciphertext.slice(0, -2) + (r.ciphertext.endsWith("00") ? "01" : "00");
    await fails(b.e.decryptGroup("g", "a", bad, () => undefined), "bad_message");
  });
  await test("group key seals names", async () => {
    const k = newSecretKey(); const x = sealText(k, "குடும்பம்", "g|name");
    assert.equal(openText(k, x, "g|name"), "குடும்பம்");
    assert.throws(() => openText(k, x, "g|description")); assert.throws(() => openText(newSecretKey(), x, "g|name"));
  });
  await test("media: sizes around the piece border, tampering and cutting detected", async () => {
    for (const size of [0, 1, MEDIA_CHUNK - 1, MEDIA_CHUNK, MEDIA_CHUNK + 1, MEDIA_CHUNK * 2 + 77]) {
      const plain = new Uint8Array(size).map((_, i) => (i * 7) & 255);
      const { keyHex, data } = await encryptMedia(plain);
      assert.equal(data.length, encryptedSize(size));
      assert.deepEqual(await decryptMedia(keyHex, data), plain);
      const t = data.slice(); t[t.length - 1]! ^= 1; await assert.rejects(decryptMedia(keyHex, t));
    }
    const { keyHex, data } = await encryptMedia(new Uint8Array(MEDIA_CHUNK * 3));
    await assert.rejects(decryptMedia(keyHex, data.slice(0, 8 + (MEDIA_CHUNK + 16) * 2)));
  });
  await test("65,536 characters of the worst case fit the relay limit", async () => {
    const s = new Server(); const a = await device(s, "a"); const b = await device(s, "b");
    const text = "அ".repeat(65_536); const x = await a.e.encrypt("b", text);
    assert.ok(x.length <= 532_480, String(x.length)); assert.equal(await dec(b, a, x), text);
  });
  await test("base64 and UTF-8 helpers match Node", async () => {
    for (let i = 0; i < 50; i++) { const b = crypto.getRandomValues(new Uint8Array(i)); assert.equal(toBase64(b), Buffer.from(b).toString("base64")); assert.deepEqual(fromBase64(toBase64(b)), b); }
    assert.equal(utf8DecodeBytes(new TextEncoder().encode("a é அ 👩‍🚀")), "a é அ 👩‍🚀"); assert.throws(() => utf8DecodeBytes(new Uint8Array([0xc0, 0x80])));
  });
  console.log(`\nALL ${n} ENGINE TESTS PASSED`);
}
main().catch((e) => { console.error(e); process.exit(1); });
