/**
 * The real web app in two real Chrome windows, against a real backend:
 * linking by QR, chats, photo, voice note, groups, settings, and an encrypted
 * voice and video call with sound and picture actually flowing.
 *
 * Needs: backend (see apps/backend/scripts/run-e2e.sh), `next start` on :3000,
 * Google Chrome, and the backend's test env in this shell.
 *   SHOTS=/some/folder pnpm run test:e2e     also saves screenshots
 */
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { Device, check, finish, login, section, sleep, until } from "../../../packages/messaging/e2e/harness.js";

const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const hash = (phone: string) => createHash("sha256").update(process.env.GLOBAL_SALT + phone).digest("hex");
const shot = async (p: Page, name: string) => void (SHOTS && (await p.screenshot({ path: `${SHOTS}/${name}.png` })));

const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? "/usr/bin/google-chrome",
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--disable-features=WebRtcHideLocalIpsWithMdns"],
});
const problems: string[] = [];
async function openWeb(phone: Device, name: string, theme: "light" | "dark" = "dark"): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 850 }, permissions: ["camera", "microphone"], colorScheme: theme, extraHTTPHeaders: {} });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => problems.push(`${name}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|WebSocket/.test(m.text()) && problems.push(`${name} console: ${m.text()}`));
  let token = "";
  page.on("websocket", (ws) => ws.on("framesent", (f) => {
    const t = /"register",\{"token":"([^"]+)"/.exec(String(f.payload));
    if (t) token = t[1]!;
  }));
  await page.goto(WEB);
  await page.waitForSelector('img[alt="Linking code"]', { timeout: 15_000 });
  if (name === "alice") await shot(page, "01-link");
  await phone.post("/linking/scan", { token });
  await page.waitForSelector(".chat-shell", { timeout: 15_000 });
  return { ctx, page };
}
const row = (p: Page, name: string) => p.locator(".ch-row", { has: p.locator(".ch-name", { hasText: name }) }).first();
const say = async (p: Page, text: string) => {
  await p.locator(".cm-input").fill(text);
  await p.locator(".cm-input").press("Enter");
};
const sees = (p: Page, text: string, ms = 8000) => p.locator(".msgs", { hasText: text }).waitFor({ timeout: ms }).then(() => true, () => false);

try {
  section("setup");
  const alice = await new Device(await login(undefined, "Alice Kumar")).up();
  const bob = await new Device(await login(undefined, "Bob Raj")).up();
  const cara = await new Device(await login(undefined, "Cara Devi")).up();
  for (const [me, others] of [[alice, [bob, cara]], [bob, [alice]]] as const) await me.post("/contacts/match", { phoneHashes: others.map((o) => hash(o.s.phone)) });
  alice.client.openDirect(bob.s.userId, "Bob Raj");
  alice.client.sendText(bob.s.userId, "Written on the phone before linking");
  await until(() => bob.texts(alice.s.userId).length === 1);

  section("link");
  const A = await openWeb(alice, "alice");
  const B = await openWeb(bob, "bob", "light");
  const a = A.page;
  const b = B.page;
  check("both browsers are linked and show the app", (await a.locator(".chat-shell").count()) === 1 && (await b.locator(".chat-shell").count()) === 1);
  check("the phone's chat arrives in the browser", await row(a, "Bob Raj").waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await row(a, "Bob Raj").click();
  check("with its messages", await sees(a, "Written on the phone before linking"));
  await row(b, "Alice Kumar").waitFor({ timeout: 10_000 });
  check("still unread in Bob's browser", (await row(b, "Alice Kumar").locator(".ch-badge").count()) === 1);
  await row(b, "Alice Kumar").click();
  check("reading it there tells Alice", await a.locator('.b-msg.mine .status[data-state="read"]').first().waitFor({ timeout: 8000 }).then(() => true, () => false));

  section("chat");
  await say(a, "Hello from Alice's browser");
  await row(b, "Alice Kumar").waitFor();
  await row(b, "Alice Kumar").click();
  check("browser to browser", await sees(b, "Hello from Alice's browser"));
  check("also on Bob's phone", await until(() => bob.texts(alice.s.userId).includes("Hello from Alice's browser")));
  check("also on Alice's own phone", await until(() => alice.texts(bob.s.userId).includes("Hello from Alice's browser")));
  check("read status turns blue", await a.locator('.b-msg.mine .status[data-state="read"]').last().waitFor({ timeout: 8000 }).then(() => true, () => false));
  await b.locator(".cm-input").pressSequentially("Hi A", { delay: 30 });
  check("typing is shown", await a.locator(".th-typing").first().waitFor({ timeout: 4000 }).then(() => true, () => false));
  await b.locator(".cm-input").fill("");
  await b.locator(".b-msg", { hasText: "Hello from Alice's" }).hover();
  await b.locator(".b-msg", { hasText: "Hello from Alice's" }).getByLabel("Reply").click();
  await say(b, "Replying to you: https://example.com/page and <b>not html</b>");
  check("a reply shows what it answers", (await sees(a, "Replying to you")) && (await a.locator(".b-quote").count()) >= 1);
  check("links are links, markup is text", (await a.locator('.bubble a[href="https://example.com/page"]').count()) === 1 && (await a.locator(".bubble b", { hasText: "not html" }).count()) === 0);
  await say(b, "Delete me please");
  await sees(a, "Delete me please");
  const del = b.locator(".b-msg", { hasText: "Delete me please" });
  await del.hover();
  await del.getByLabel("Message options").click();
  await b.getByRole("menuitem", { name: "Delete" }).click();
  await b.getByRole("button", { name: "Delete for everyone" }).click();
  check("delete for everyone", await sees(a, "This message was deleted"));

  section("files");
  const png = await a.evaluate(async () => {
    const c = Object.assign(document.createElement("canvas"), { width: 900, height: 600 });
    const g = c.getContext("2d")!;
    const grad = g.createLinearGradient(0, 0, 900, 600);
    grad.addColorStop(0, "#1c6b78");
    grad.addColorStop(1, "#f2b45a");
    g.fillStyle = grad;
    g.fillRect(0, 0, 900, 600);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  await a.locator(".cm-file").setInputFiles({ name: "sunset.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await a.getByRole("dialog").getByRole("button", { name: "Send" }).click();
  const pic = b.locator(".b-pic").last();
  await pic.waitFor({ timeout: 10_000 });
  check("a photo arrives and opens", await b.locator(".b-pic img:not(.blur)").first().waitFor({ timeout: 10_000 }).then(() => true, () => false));
  check("the phone got the same photo", await until(() => alice.client.store.chat(bob.s.userId)!.messages.some((m) => m.kind === "image")));
  await a.locator(".cm-file").setInputFiles({ name: "price list.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") });
  await a.getByRole("dialog").getByRole("button", { name: "Send" }).click();
  check("a document arrives with its name", await b.locator(".b-file", { hasText: "price list.pdf" }).waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await a.getByLabel("Record a voice message").click();
  await sleep(2500);
  await shot(a, "05-recording");
  await a.getByLabel("Send voice message").click();
  const play = b.getByLabel("Play voice message").last();
  check("a voice message arrives", await play.waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await play.click();
  check("and plays", await b.waitForFunction(() => [...document.querySelectorAll("audio")].some((x) => x.currentTime > 0.3), null, { timeout: 10_000 }).then(() => true, () => false));
  await sleep(1500);
  await shot(a, "02-chat-dark");
  await shot(b, "03-chat-light");

  section("search");
  await a.getByLabel("Search in chat").first().click();
  await a.getByPlaceholder("Search in this chat").fill("alice's");
  check("finds text", await a.locator(".in-search-count", { hasText: "1 of 1" }).waitFor({ timeout: 4000 }).then(() => true, () => false));
  await shot(a, "04-search");
  await a.getByLabel("Close search").click();

  section("voice call");
  await a.getByRole("button", { name: "Voice call", exact: true }).click();
  await b.locator('.call[data-phase="incoming"]').waitFor({ timeout: 10_000 });
  await sleep(400);
  await shot(b, "10-call-incoming");
  await shot(a, "11-call-ringing");
  await b.getByLabel("Answer").click();
  const talking = (p: Page) => p.locator('.call[data-phase="active"]').waitFor({ timeout: 15_000 }).then(() => true, () => false);
  check("the call connects", (await talking(a)) && (await talking(b)));
  const hears = (p: Page) => p.evaluate(async () => {
    const el = [...document.querySelectorAll<HTMLMediaElement>(".call audio, .call video")].find((x) => !x.muted && x.srcObject);
    if (!el) return -1;
    const ac = new AudioContext();
    const an = ac.createAnalyser();
    ac.createMediaStreamSource(el.srcObject as MediaStream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    let max = 0;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 100));
      an.getByteTimeDomainData(buf);
      for (const v of buf) max = Math.max(max, Math.abs(v - 128));
    }
    return max;
  });
  const [la, lb] = await Promise.all([hears(a), hears(b)]);
  check("both sides hear sound", la > 3 && lb > 3, { la, lb });
  await shot(a, "12-call-active");
  await a.getByLabel("Hang up").click();
  check("hanging up ends it on both sides", await b.locator(".call").waitFor({ state: "detached", timeout: 8000 }).then(() => true, () => false));
  check("the call is in the chat", await sees(a, "Voice call, 0:"));

  section("video call");
  await b.getByRole("button", { name: "Video call", exact: true }).click();
  await a.locator('.call[data-phase="incoming"]').waitFor({ timeout: 10_000 });
  await a.getByLabel("Answer").click();
  check("the video call connects", (await talking(a)) && (await talking(b)));
  const moves = (p: Page) => p.waitForFunction(() => {
    const v = document.querySelector<HTMLVideoElement>("video.call-remote");
    return !!v && v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 10;
  }, null, { timeout: 12_000 }).then(() => true, () => false);
  check("both sides see moving picture", (await moves(a)) && (await moves(b)));
  await shot(a, "13-video-call");
  await b.getByLabel("Camera off").click();
  await b.getByLabel("Make the call smaller").click();
  await sleep(300);
  await shot(b, "14-call-small");
  await b.locator(".call").getByLabel("Hang up").click();
  await a.locator(".call").waitFor({ state: "detached", timeout: 8000 });

  section("missed and declined");
  await a.getByRole("button", { name: "Voice call", exact: true }).click();
  await b.locator('.call[data-phase="incoming"]').waitFor({ timeout: 10_000 });
  await b.getByLabel("Decline").click();
  check("declining ends the ringing", await a.locator(".call").waitFor({ state: "detached", timeout: 10_000 }).then(() => true, () => false));

  section("group");
  await a.getByLabel("New group").first().click();
  await a.locator(".nc-row", { hasText: "Bob Raj" }).click();
  await a.locator(".nc-row", { hasText: "Cara Devi" }).click();
  await shot(a, "20-new-group");
  await a.getByRole("button", { name: /^Next/ }).click();
  await a.getByLabel("Group name").fill("Weekend Trek");
  await a.getByRole("button", { name: /^Create group/ }).click();
  await a.locator(".th-name", { hasText: "Weekend Trek" }).waitFor({ timeout: 10_000 });
  await say(a, "Who is in for Sunday?");
  check("the group appears with its name for the others", await row(b, "Weekend Trek").waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await row(b, "Weekend Trek").click();
  check("group messages arrive", await sees(b, "Who is in for Sunday?"));
  const gid = Object.values(cara.client.store.get().chats).find((c) => c.kind === "group")?.id ?? "";
  cara.client.sendText(gid, "Count me in!");
  check("from everybody", (await sees(a, "Count me in!")) && (await sees(b, "Count me in!")));
  await shot(a, "21-group");
  await a.locator(".th-who").click();
  await sleep(400);
  await shot(a, "22-group-info");
  await a.getByLabel("Only admins can send").click();
  check("only admins can send: the box closes for Bob", await b.locator(".cm-closed", { hasText: "Only admins" }).waitFor({ timeout: 8000 }).then(() => true, () => false));
  await a.getByLabel("Edit group").click();
  await a.getByLabel("Group name").fill("Sunday Trek");
  await a.getByRole("button", { name: "Save" }).click();
  check("a new name reaches everybody", await row(b, "Sunday Trek").waitFor({ timeout: 8000 }).then(() => true, () => false));
  await a.getByLabel("Back", { exact: true }).click();

  section("settings");
  await a.getByRole("button", { name: "Settings" }).first().click();
  await sleep(400);
  await shot(a, "30-settings");
  await a.locator(".st-btn").click();
  await a.getByRole("textbox", { name: "About" }).fill("Out hiking");
  await a.getByRole("button", { name: "Save" }).click();
  check("the profile is saved", await a.locator(".st-btn", { hasText: "Out hiking" }).waitFor({ timeout: 6000 }).then(() => true, () => false));
  await a.getByRole("button", { name: "Light" }).click();
  check("the theme changes", (await a.evaluate(() => document.body.dataset.theme)) === "light");
  await sleep(300);
  await shot(a, "31-settings-light");
  await a.getByLabel("Back", { exact: true }).click();

  section("contact: report and block");
  await row(a, "Bob Raj").click();
  await a.locator(".th-who").click();
  await sleep(300);
  await shot(a, "32-contact");
  const digits = async (p: Page) => ((await p.getByTestId("security-code").textContent({ timeout: 8000 })) ?? "");
  await a.getByRole("button", { name: /End-to-end encrypted/ }).click();
  const seen = await digits(a);
  await a.getByRole("button", { name: "The numbers are the same" }).click();
  await a.getByText("You compared this code").waitFor({ timeout: 6000 });
  await shot(a, "32b-security-code");
  await row(b, "Alice").click();
  await b.locator(".th-who").click();
  await b.getByRole("button", { name: /End-to-end encrypted/ }).click();
  check("both see the same security code", /^\d{60}$/.test(seen) && (await digits(b)) === seen);
  for (const p of [b, b, a]) await p.locator(".panel").getByLabel("Back", { exact: true }).click();
  await a.getByRole("button", { name: "Report" }).click();
  await a.getByLabel("Spam").check();
  await shot(a, "33-report");
  await a.getByRole("button", { name: "Send report" }).click();
  check("reported and blocked", await a.locator(".cm-closed", { hasText: "You blocked" }).waitFor({ timeout: 8000 }).then(() => true, () => false));
  await a.getByLabel("Back", { exact: true }).click();
  await a.locator(".cm-closed").getByRole("button", { name: "Unblock" }).click();
  check("unblocked again", await a.locator(".cm-input").waitFor({ timeout: 6000 }).then(() => true, () => false));

  section("reload, second tab, narrow window");
  await a.reload();
  await row(a, "Bob Raj").waitFor({ timeout: 10_000 });
  await row(a, "Bob Raj").click();
  check("chats and photos survive a reload", (await sees(a, "Hello from Alice's browser")) && (await a.locator(".b-pic img:not(.blur)").first().waitFor({ timeout: 6000 }).then(() => true, () => false)));
  await row(b, "Alice Kumar").click();
  await say(b, "After the reload");
  check("encryption still fits after a reload", await sees(a, "After the reload"));
  const second = await A.ctx.newPage();
  await second.goto(WEB);
  check("a second tab does not start the app twice", await second.getByText("open in another tab").waitFor({ timeout: 6000 }).then(() => true, () => false));
  await second.getByRole("button", { name: "Use it here" }).click();
  check("but can take over", (await second.locator(".chat-shell").waitFor({ timeout: 8000 }).then(() => true, () => false)) && (await a.getByText("open in another tab").waitFor({ timeout: 6000 }).then(() => true, () => false)));
  await a.close();
  await second.setViewportSize({ width: 390, height: 780 });
  await sleep(300);
  await shot(second, "40-narrow-list");
  await row(second, "Bob Raj").click();
  await sleep(500);
  await shot(second, "41-narrow-chat");
  await second.setViewportSize({ width: 1360, height: 850 });

  section("log out");
  await second.getByRole("button", { name: "Settings" }).first().click();
  await second.getByRole("button", { name: "Log out of this browser" }).click();
  await second.getByRole("button", { name: "Log out", exact: true }).click();
  check("back to the QR code", await second.locator('img[alt="Linking code"]').waitFor({ timeout: 15_000 }).then(() => true, () => false));
  const left = await second.evaluate(async () => {
    const d = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open("sealine-web"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const n = await new Promise<number>((ok) => { const r = d.transaction("chat").objectStore("chat").count(); r.onsuccess = () => ok(r.result); });
    d.close();
    return { n, session: localStorage.getItem("sealine.webSession.v1") };
  });
  check("no chats and no session stay behind", left.n === 0 && left.session === null, left);
  await alice.post("/account/unlink-web").catch(() => undefined);
  await bob.post("/account/unlink-web");
  check("unlinking on the phone logs the browser out", await b.locator('img[alt="Linking code"]').waitFor({ timeout: 15_000 }).then(() => true, () => false));
  check("no errors in the browser", problems.length === 0, problems.slice(0, 5));
  for (const d of [alice, bob, cara]) d.down();
} catch (e) {
  check("the run did not stop early", false, e instanceof Error ? e.message.slice(0, 700) : e);
  let i = 0;
  for (const c of browser.contexts()) for (const p of c.pages()) await shot(p, `crash-${i++}`).catch(() => undefined);
  console.log(problems.slice(0, 10));
}
await browser.close();
finish();
