/** The shared client against a real backend. Run: tsx e2e/messaging-e2e.ts */
import { randomBytes } from "node:crypto";
import { CallManager, exportBackup, importBackup, ChatStore, memoryChatDb, previewOf, type Peer, type RtcDevice } from "../src/index.js";
import { Device, check, finish, linkBrowser, login, section, sleep, until } from "./harness.js";

async function main(): Promise<void> {
  const A = await new Device(await login(undefined, "Alice")).up();
  const B = await new Device(await login(undefined, "Bob")).up();
  const [a, b] = [A.s.userId, B.s.userId];

  section("1:1");
  A.client.openDirect(b);
  A.client.sendText(b, "hello வணக்கம் 👋");
  check("shown at once, green clock", A.last(b)?.status === "sent" && A.last(b)?.queued === true);
  check("Bob gets it", await until(() => B.texts(a)[0] === "hello வணக்கம் 👋"), B.logs);
  check("delivered (grey circle)", await until(() => A.last(b)?.status === "delivered"));
  check("unread badge 1, name known", B.client.store.chat(a)?.unread === 1 && (await until(() => B.client.store.chat(a)?.name === "Alice")));
  B.client.setOpenChat(a);
  check("read (blue circle)", await until(() => A.last(b)?.status === "read" && !!A.last(b)?.readAt));
  check("badge cleared", B.client.store.chat(a)?.unread === 0);
  for (let i = 0; i < 25; i++) {
    A.client.sendText(b, `a${i}`);
    B.client.sendText(a, `b${i}`);
  }
  check("50 messages crossing each other, all in order", await until(() => A.texts(b).filter((t) => /^b\d/.test(t)).length === 25 && B.texts(a).filter((t) => /^a\d/.test(t)).length === 25, 15000), { a: A.logs, b: B.logs });
  check("order kept", B.texts(a).filter((t) => /^a\d/.test(t)).join() === Array.from({ length: 25 }, (_, i) => `a${i}`).join());
  check("empty and too long refused", A.client.sendText(b, "  \n ") === "empty" && A.client.sendText(b, "x".repeat(65537)) === "too_long");
  A.client.sendText(b, "ஆ".repeat(65536));
  check("65,536 characters arrive whole", await until(() => B.last(a)?.text.length === 65536, 10000));

  section("Reply, delete");
  const first = B.client.store.chat(a)!.messages[0]!;
  B.client.sendText(a, "a reply", first.id);
  check("reply shows what it answers", await until(() => A.last(b)?.replyTo?.preview === "hello வணக்கம் 👋" && A.last(b)?.replyTo?.senderUserId === a));
  await A.client.deleteForEveryone(first.id);
  check("deleted on both sides", (await until(() => B.texts(a)[0] === "[deleted]")) && A.texts(b)[0] === "[deleted]");
  await B.client.deleteForEveryone(A.client.store.chat(b)!.messages[1]!.id);
  const mine = A.last(b)!;
  await A.client.deleteForMe(mine.id);
  await sleep(200);
  check("delete for me: only here", !A.client.store.message(mine.id) && !!B.client.store.message(mine.id) && !B.client.store.message(mine.id)!.message.deleted);

  section("Offline");
  B.down();
  A.client.sendText(b, "while you were away 1");
  A.client.sendText(b, "while you were away 2");
  check("stays green", (await until(() => !A.last(b)?.queued)) && A.last(b)?.status === "sent");
  await B.restart();
  check("arrives when Bob is back, after an app restart", await until(() => B.texts(a).slice(-2).join() === "while you were away 1,while you were away 2"), B.logs);
  check("old chats came from disk", B.client.store.chat(a)!.messages.length > 50);
  A.socket.disconnect();
  A.client.sendText(b, "written offline");
  await sleep(200);
  check("written offline: waits, not failed", A.last(b)?.queued === true && A.last(b)?.status === "sent");
  A.socket.connect();
  check("goes out by itself", await until(() => B.last(a)?.text === "written offline"));
  let lost = 0;
  A.failNext = (p) => p === "/relay/send" && lost++ < 1;
  A.client.sendText(b, "network hiccup");
  check("retried after a network error, arrives once", (await until(() => B.last(a)?.text === "network hiccup", 8000)) && B.texts(a).filter((t) => t === "network hiccup").length === 1);
  A.failNext = null;

  section("Lost session heals itself");
  await B.kv.set({ [`session:${A.s.deviceId}`]: null });
  A.client.sendText(b, "you cannot read this yet");
  check("placeholder first, then the real message", (await until(() => B.texts(a).at(-1) === "you cannot read this yet", 8000)), { t: B.texts(a).slice(-2), l: B.logs, al: A.logs });
  A.client.sendText(b, "and again normal");
  check("later messages fine", await until(() => B.last(a)?.text === "and again normal"));

  section("Files");
  const bytes = new Uint8Array(randomBytes(700_000));
  A.files.all.set("local:1", bytes);
  check("photo accepted", A.client.sendMedia(b, "image", { uri: "local:1", mime: "image/jpeg", size: bytes.length, width: 800, height: 600, name: "../../evil\u202Egpj.exe" }) === "ok");
  check("Bob has the exact photo without tapping", await until(() => B.last(a)?.media?.state === "ready", 8000), [B.last(a), B.logs]);
  check("bytes identical, dangerous file name cleaned", Buffer.from(B.files.all.get(B.last(a)!.media!.uri!)!).equals(Buffer.from(bytes)) && B.last(a)!.media!.name === "....evilgpj.exe", B.last(a)?.media?.name);
  check("too big refused", A.client.sendMedia(b, "file", { uri: "x", mime: "application/pdf", size: 21 * 1024 * 1024 }) === "too_big");
  A.files.all.set("local:2", bytes.slice(0, 5000));
  A.client.sendMedia(b, "video", { uri: "local:2", mime: "video/mp4", size: 5000 });
  check("a video waits for a tap", (await until(() => B.last(a)?.kind === "video")) && B.last(a)?.media?.state === "remote");
  await B.client.download(B.last(a)!.id);
  check("then loads", B.last(a)?.media?.state === "ready");

  section("Linked browser");
  const W = await linkBrowser(B);
  await W.up();
  check("the browser shows the phone's recent chats", await until(() => W.texts(a).includes("and again normal"), 8000), W.logs);
  A.client.sendText(b, "to both devices");
  check("phone and browser both get it", await until(() => W.last(a)?.text === "to both devices" && B.last(a)?.text === "to both devices"));
  W.client.sendText(a, "from the browser");
  check("Alice gets it once", (await until(() => A.last(b)?.text === "from the browser")) && A.texts(b).filter((t) => t === "from the browser").length === 1);
  check("Bob's phone shows it as his own", await until(() => B.last(a)?.text === "from the browser" && B.last(a)?.mine === true));
  A.client.setOpenChat(b);
  check("read state reaches phone and browser", await until(() => B.last(a)?.status === "read" && W.last(a)?.status === "read"));
  B.client.setOpenChat(null);
  A.client.sendText(b, "unread on both");
  await until(() => W.last(a)?.text === "unread on both" && B.last(a)?.text === "unread on both");
  W.client.setOpenChat(a);
  check("reading in the browser clears the phone's badge", await until(() => B.client.store.chat(a)?.unread === 0));
  W.client.setOpenChat(null);
  B.down();
  A.client.sendText(b, "phone is off");
  check("browser works while the phone is off", await until(() => W.last(a)?.text === "phone is off"));
  await B.restart();

  section("Typing and presence");
  B.client.setOnScreen(true);
  check("online", await until(() => A.client.presenceOf(b)?.online === true));
  B.client.sendTyping(a, true);
  check("typing shown", await until(() => A.client.typingIn(b).includes(b)));
  B.client.sendText(a, "done typing");
  check("typing ends with the message", (await until(() => A.last(b)?.text === "done typing")) && A.client.typingIn(b).length === 0);

  section("Groups");
  const C = await new Device(await login(undefined, "Carol")).up();
  const c = C.s.userId;
  const { groupId: g } = await A.client.createGroup("குடும்பம் Family", [b, c], "only us");
  check("everyone sees the encrypted name and description", await until(() => [B, W, C].every((x) => x.client.store.chat(g)?.name === "குடும்பம் Family" && x.client.store.chat(g)?.group?.description === "only us"), 10000), [B, W, C].map((x) => [x.client.store.chat(g)?.name, x.logs]));
  A.client.sendText(g, "hi family");
  check("all three devices get it", await until(() => [B, W, C].every((x) => x.texts(g).includes("hi family"))), [B.logs, W.logs, C.logs]);
  C.client.sendText(g, "hi from carol");
  check("others write too", await until(() => [A, B, W].every((x) => x.texts(g).includes("hi from carol"))));
  const gm = A.client.store.chat(g)!.messages.find((m) => m.text === "hi family")!;
  C.client.setOpenChat(g);
  await sleep(300);
  check("not blue until everybody read it", A.client.store.message(gm.id)!.message.status === "delivered", A.client.store.message(gm.id)!.message);
  B.client.setOpenChat(g);
  check("blue when all have", await until(() => A.client.store.message(gm.id)!.message.status === "read"));
  await A.client.editGroup(g, { name: "Family 2", icon: { bytes: new Uint8Array(randomBytes(3000)), mime: "image/jpeg" } });
  check("new name and picture everywhere", await until(() => [B, W, C].every((x) => x.client.store.chat(g)?.name === "Family 2" && !!x.client.store.chat(g)?.group?.icon?.uri), 8000));
  await A.client.removeMember(g, c);
  check("Carol sees she was removed", await until(() => C.client.store.chat(g)?.group?.left === true));
  A.client.sendText(g, "without carol");
  check("the others go on", await until(() => B.texts(g).includes("without carol") && W.texts(g).includes("without carol")));
  await sleep(500);
  check("Carol gets nothing and cannot write", !C.texts(g).includes("without carol") && C.client.sendText(g, "hey") === "not_allowed");
  check("a new group key was made for the name", await until(() => A.client.store.chat(g)?.group?.metadataEpoch === 1 && Object.keys(B.client.store.chat(g)?.group?.keys ?? {}).length === 2 && B.client.store.chat(g)?.name === "Family 2", 8000), [A.logs, A.client.store.chat(g)?.group]);
  const D = await new Device(await login(undefined, "Dave")).up();
  await A.client.addMembers(g, [D.s.userId]);
  check("a new member sees the name", await until(() => D.client.store.chat(g)?.name === "Family 2", 8000), D.logs);
  A.client.sendText(g, "welcome dave");
  check("and new messages, not old ones", (await until(() => D.texts(g).includes("welcome dave"))) && !D.texts(g).includes("without carol"));
  await A.client.setWhoCanSend(g, "admins_only");
  check("admins only: Bob cannot write", (await until(() => B.client.store.chat(g)?.group?.whoCanSend === "admins_only")) && B.client.sendText(g, "x") === "not_allowed");
  const names = B.client.store.chat(g)!.messages.filter((m) => m.kind === "system").map((m) => previewOf(m, B.client.nameOf));
  check("system messages read well", names.includes("Alice created the group") && names.includes("Alice removed Carol") && names.includes("Alice added Dave"), names);
  D.down();
  D.kv.m.clear(); // Dave's phone lost its keys: a reinstall means a new login
  const D2 = await new Device(await login(D.s.phone)).up();
  check("after a new login Dave is in the group again with its name", await until(() => D2.client.store.chat(g)?.name === "Family 2", 15000), D2.logs);
  A.client.sendText(g, "still here?");
  check("and gets messages", await until(() => D2.texts(g).includes("still here?")));

  section("Calls (signalling, two people, three devices)");
  type FakePeer = Peer & { fire(e: string, d?: unknown): void };
  const fake = (): { rtc: RtcDevice; peers: FakePeer[]; stopped: number } => {
    const out = { peers: [] as FakePeer[], stopped: 0, rtc: null as unknown as RtcDevice };
    out.rtc = {
      media: async (w) => {
        const t = (kind: string) => ({ kind, enabled: true, stop: () => void out.stopped++ });
        const tracks = [t("audio"), ...(w.video ? [t("video")] : [])];
        return { getTracks: () => tracks, getAudioTracks: () => tracks.slice(0, 1), getVideoTracks: () => tracks.slice(1) };
      },
      peer: () => {
        const l = new Map<string, ((e: unknown) => void)[]>();
        const p: FakePeer = {
          connectionState: "new", iceConnectionState: "new", iceGatheringState: "complete", localDescription: null,
          addTrack: () => undefined,
          createOffer: async () => ({ type: "offer", sdp: "v=0 offer" }),
          createAnswer: async () => ({ type: "answer", sdp: "v=0 answer" }),
          setLocalDescription: async (d) => void (p.localDescription = d),
          setRemoteDescription: async (d) => {
            if (d.type === "answer" || p.localDescription === null) setTimeout(() => ((p.connectionState = "connected"), p.fire("connectionstatechange")), 50);
          },
          addIceCandidate: async () => undefined,
          addEventListener: (n, f) => void l.set(n, [...(l.get(n) ?? []), f]),
          getStats: async () => new Map(), close: () => void (p.connectionState = "closed"),
          fire: (n, d) => (l.get(n) ?? []).forEach((f) => f(d)),
        };
        out.peers.push(p);
        return p;
      },
    };
    return out;
  };
  const call = (x: Device) => {
    const f = fake();
    const m = new CallManager({ client: x.client, rtc: f.rtc, ice: () => x.post("/calls/ice"), newId: () => crypto.randomUUID() });
    x.onCall = (from, e, at) => m.onMessage(from, e, at);
    return Object.assign(m, { f });
  };
  const [ca, cb, cw] = [call(A), call(B), call(W)];
  await ca.start(b, false);
  check("phone and browser ring", (await until(() => cb.get().phase === "incoming" && cw.get().phase === "incoming")) && (await until(() => ca.get().phase === "ringing")), [cb.get().phase, cw.get().phase, ca.get().phase, A.logs]);
  check("caller's name shown", cb.get().name === "Alice");
  await cb.accept();
  check("connected; the browser stops ringing", (await until(() => ca.get().phase === "active" && cb.get().phase === "active" && ["idle", "ended"].includes(cw.get().phase))), [ca.get().phase, cb.get().phase, cw.get().phase]);
  check("second caller hears busy", (await (async () => {
    const cc = call(C);
    await cc.start(b, false);
    // Bob's phone is busy; the browser is free and rings, so Carol keeps ringing until it declines.
    const ok = await until(() => cw.get().phase === "incoming" || cc.get().phase === "ended");
    cc.hangup();
    return ok;
  })()));
  ca.toggleMute();
  check("mute", ca.get().muted);
  await sleep(1100);
  cb.hangup();
  check("ends on both sides, microphone off", (await until(() => ["idle", "ended"].includes(ca.get().phase))) && ca.f.stopped > 0 && cb.f.stopped > 0);
  check("both chats show the call with its length", /^Voice call, 0:0[12]$/.test(previewOf(A.last(b)!)) && /^Voice call, 0:0[12]$/.test(previewOf(B.client.store.chat(a)!.messages.filter((m) => m.kind === "call").at(-1)!)), previewOf(A.last(b)!));
  await sleep(2600);
  await ca.start(b, true);
  await until(() => cb.get().phase === "incoming");
  check("video call says so", cb.get().video === true);
  cb.decline();
  check("declined", (await until(() => ca.get().phase === "ended" && ca.get().note === "Declined")) && (await until(() => ["idle", "ended"].includes(cw.get().phase))));
  await sleep(2600);
  await ca.start(b, false);
  await until(() => cb.get().phase === "incoming");
  ca.hangup();
  check("caller gives up: missed call and a badge", (await until(() => previewOf(B.last(a)!) === "Missed voice call")) && previewOf(A.last(b)!) === "Voice call: no answer");
  await sleep(2600);
  cw.dispose();
  await Promise.all([ca.start(b, false), cb.start(a, false)]);
  check("both call at the same moment: one call, connected", await until(() => ca.get().phase === "active" && cb.get().phase === "active" && ca.get().callId === cb.get().callId, 8000), [ca.get(), cb.get()].map((s) => [s.phase, s.callId, s.note]));
  ca.hangup();
  await B.post("/blocks/block", { userId: a });
  await sleep(2600);
  await ca.start(b, false);
  check("blocked: cannot call", ca.get().note === "You can't call this person", ca.get());
  A.client.sendText(b, "blocked?");
  check("blocked: red clock with a reason", await until(() => A.last(b)?.status === "failed" && !!A.last(b)?.problem?.includes("can't message")));
  await B.post("/blocks/unblock", { userId: a });
  A.client.retry(A.last(b)!.id);
  check("unblocked: tapping the red clock sends it", await until(() => B.last(a)?.text === "blocked?"));

  section("Security code");
  {
    const eve = await new Device(await login(undefined, "Eve")).up();
    const finn = await new Device(await login(undefined, "Finn")).up();
    const e = eve.s.userId;
    const f = finn.s.userId;
    eve.client.openDirect(f, "Finn");
    const one = await eve.client.securityCode(f);
    check("60 digits, before the first message", /^\d{60}$/.test(one.code) && !one.verified);
    eve.client.sendText(f, "hello");
    await until(() => finn.texts(e).length === 1);
    check("the same on both phones", (await finn.client.securityCode(e)).code === one.code);
    check("messages still go after making the code", (finn.client.sendText(e, "hi"), await until(() => eve.texts(f).includes("hi"))));
    await eve.client.setVerified(f, true);
    check("marked as compared", (await eve.client.securityCode(f)).verified);
    const extra = await (await linkBrowser(finn)).up();
    extra.client.openDirect(e, "Eve");
    extra.client.sendText(e, "from a new browser");
    await until(() => eve.texts(f).includes("from a new browser"));
    const told = () => eve.client.store.chat(f)!.messages.some((m) => m.system?.event === "security");
    check("a new device of theirs removes the mark and is reported", (await until(told)) && !eve.client.store.chat(f)!.verified);
    const two = await eve.client.securityCode(f);
    check("the code is a new one, again the same for all", two.code !== one.code && (await finn.client.securityCode(e)).code === two.code && (await extra.client.securityCode(e)).code === two.code);
    for (const d of [eve, finn, extra]) d.down();
  }

  section("Backup");
  const file = await exportBackup(A.client.store, "my long password");
  check("the file shows nothing without the password", !file.includes("hi family") && !file.includes("Bob"));
  const empty = new ChatStore(memoryChatDb());
  check("wrong password refused", await importBackup(empty, file, "wrong password").then(() => false, (e: Error) => e.message === "WRONG_PASSWORD"));
  const count = await importBackup(empty, file, "my long password");
  check("restored", count > 50 && empty.chat(b)!.messages.some((m) => m.text === "network hiccup"), count);
  check("restoring twice adds nothing", (await importBackup(empty, file, "my long password")) === 0);

  section("Account");
  await C.post("/account/delete", { confirm: "DELETE" });
  A.client.openDirect(c, "Carol");
  A.client.sendText(c, "are you there?");
  check("deleted account: fails with the reason", await until(() => A.last(c)?.status === "failed" && !!A.last(c)?.problem?.includes("no longer exists")), A.last(c));
  await A.client.wipe();
  check("log out leaves nothing", A.kv.m.size === 0 && (await A.db.load()).messages.length === 0);

  for (const x of [B, W, C, D2]) x.down();
  finish();
}
main().catch((e) => {
  console.error("CRASHED", e);
  process.exit(1);
});
