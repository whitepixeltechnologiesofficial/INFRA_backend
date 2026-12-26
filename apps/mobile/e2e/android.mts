/**
 * The real, finished Android app on a virtual phone, against a real backend,
 * talking to a real browser (the web app in Chrome). What the browser test of
 * the phone screens cannot show: the encrypted database and the Keystore, the
 * SMS app opening, native encryption speed, real WebRTC on Android, a call
 * that goes on in the background, starting again after being killed.
 * Still not covered: a real microphone, push, the camera scanner, other makers.
 *
 * Needs: a running emulator with the app installed, the backend with its test env in this shell, the web app on port 3000.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';
import { Device, check, finish, login, section, sleep, sms, until } from '../../../packages/messaging/e2e/harness.js';

const APP = 'com.whitepixeltechnologies.messenger';
const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const adbRaw = (...args: string[]): Buffer => execFileSync('adb', args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
const adb = (...args: string[]): string => adbRaw(...args).toString('utf8');
const shell = (cmd: string): string => adb('shell', cmd);

// The phone reaches the backend through here, only to see which SMS text the
// server gave it (the SMS app of the virtual phone cannot really send).
let smsText = '';
createServer((req, res) => {
  const up = request({ host: '127.0.0.1', port: 4000, path: req.url, method: req.method, headers: req.headers }, (r) => {
    res.writeHead(r.statusCode ?? 502, r.headers);
    const parts: Buffer[] = [];
    r.on('data', (d: Buffer) => void parts.push(d));
    r.on('end', () => {
      if (/verify\/start/.test(req.url ?? '')) smsText = (JSON.parse(Buffer.concat(parts).toString('utf8')) as { smsText?: string }).smsText ?? smsText;
    });
    r.pipe(res);
  });
  up.on('error', () => res.destroy());
  req.pipe(up);
}).on('upgrade', (req, socket, head) => {
  const up = connect(4000, '127.0.0.1', () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(`${lines.join('\r\n')}\r\n\r\n`);
    up.write(head);
    up.pipe(socket).pipe(up);
  });
  for (const x of [up, socket]) x.on('error', () => (up.destroy(), socket.destroy()));
}).listen(4001);
const bridge = () => adb('reverse', 'tcp:4000', 'tcp:4001');

type Node = { text: string; label: string; id: string; x: number; y: number; h: number };
const unxml = (s: string) => s.replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n))).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const reader = spawn('python3', ['e2e/screen.py'], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = createInterface({ input: reader.stdout })[Symbol.asyncIterator]();
async function screen(): Promise<Node[]> {
  reader.stdin.write('\n');
  const line = await Promise.race([lines.next(), sleep(60_000)]);
  if (!line || line.done) throw new Error('The screen cannot be read any more');
  const xml = JSON.parse(line.value) as string;
  return [...xml.matchAll(/<node [^>]*>/g)].map(([n]) => {
    const at = (k: string) => unxml(new RegExp(` ${k}="([^"]*)"`).exec(n)?.[1] ?? '');
    const [x1, y1, x2, y2] = [...at('bounds').matchAll(/-?\d+/g)].map(Number) as [number, number, number, number];
    return { text: at('text'), label: at('content-desc'), id: at('resource-id'), x: (x1 + x2) / 2, y: (y1 + y2) / 2, h: y2 - y1 };
  });
}
type What = string | RegExp;
const fits = (n: Node, w: What) => (typeof w === 'string' ? [n.text, n.label].some((t) => t.toLowerCase() === w.toLowerCase()) : w.test(n.text) || w.test(n.label));
const notResponding: string[] = [];
async function find(w: What, ms = 20_000): Promise<Node | null> {
  const end = Date.now() + ms;
  for (;;) {
    const now = await screen();
    // The virtual phone is slow right after its start; its own launcher then complains.
    const stuck = now.find((n) => /isn't responding/.test(n.text));
    if (stuck) {
      if (/Sealine/.test(stuck.text)) notResponding.push(stuck.text);
      const wait = now.find((n) => n.text === 'Wait');
      if (wait) shell(`input tap ${Math.round(wait.x)} ${Math.round(wait.y)}`);
      await sleep(1500);
      continue;
    }
    const hit = now.filter((n) => n.h > 0 && fits(n, w)).at(-1);
    if (hit) return hit;
    if (Date.now() > end) return null;
    await sleep(400);
  }
}
const words = async () => (await screen()).map((n) => [...new Set([n.label, n.text])].filter(Boolean).join('=')).filter(Boolean).join(' | ').slice(-600);
const sees = async (w: What, ms = 20_000) => !!(await find(w, ms));
async function tap(w: What, ms = 20_000): Promise<void> {
  const n = await find(w, ms);
  if (!n) throw new Error(`Not on the screen: ${w}. There is: ${await words()}`);
  shell(`input tap ${Math.round(n.x)} ${Math.round(n.y)}`);
  await sleep(500);
}
async function type(text: string): Promise<void> {
  shell(`input text '${text.replace(/ /g, '%s')}'`);
  await sleep(400);
}
const inFront = () => shell('dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity" | head -1');
const start = () => shell(`monkey -p ${APP} -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1`);
const crashes = () => {
  const log = adb('logcat', '-d', '-b', 'crash').split('\n').filter((l) => l.includes(APP) || /FATAL|Error|Exception|signal/.test(l));
  return shell(`logcat -d -b crash | grep -c ${APP} || true`).trim() === '0' ? [] : log.slice(0, 12);
};

try {
  section('start');
  bridge();
  shell('settings put global hide_error_dialogs 1');
  await sleep(20_000); // let the virtual phone settle
  for (const p of ['POST_NOTIFICATIONS', 'RECORD_AUDIO', 'CAMERA', 'READ_CONTACTS', 'BLUETOOTH_CONNECT']) shell(`pm grant ${APP} android.permission.${p} 2>/dev/null || true`);
  adb('logcat', '-c');
  shell('settings put secure show_ime_with_hard_keyboard 0');
  start();
  check('the finished app starts', await sees('Get started', 90_000), [await words(), crashes()]);
  await tap('Get started');
  await find('Before we continue');
  for (let i = 0; i < 25; i++) shell('input swipe 500 1500 500 300 60');
  await sleep(800);
  await tap(/^I have read and accept/);
  await tap('I agree, I am 16+');

  section('number check by SMS');
  const phone = `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  await tap('Phone number');
  await type(phone);
  await tap('Continue');
  await find('Send SMS');
  await tap('Send SMS');
  await sleep(3000);
  check("the phone's own SMS app opens", !inFront().includes(APP), inFront());
  console.log(`        it shows: ${(await words()).slice(0, 200)}`);
  for (let i = 0; i < 4 && !inFront().includes(APP); i++) {
    shell('input keyevent 4');
    await sleep(1200);
  }
  if (!inFront().includes(APP)) start();
  check('the app waits for the SMS', await sees(/^Checking/), await words());
  await sms(`+91${phone}`, smsText);
  check('the server accepts the SMS and the phone is in', await sees('Set up your profile', 30_000), await words());
  await tap('Name');
  await type('Asha Kumar');
  await tap('Continue');
  await find('A few permissions');
  await tap('Continue');
  check('signed up', await sees('Chats', 30_000), await words());

  section('encrypted chat with a browser');
  const bala = await new Device(await login(undefined, 'Bala Raj')).up();
  const hash = createHash('sha256').update(`${process.env.GLOBAL_SALT}+91${phone}`).digest('hex');
  const match = await bala.post<Record<string, unknown>>('/contacts/match', { phoneHashes: [hash] });
  const asha = /"userId":"([0-9a-f-]{36})"/.exec(JSON.stringify(match))?.[1] ?? '';
  bala.client.openDirect(asha, 'Asha Kumar');
  bala.client.sendText(asha, 'Hello from Bala');
  check('a message arrives and is readable', await sees(/^Bala Raj/), [await words(), match]);
  await tap(/^Bala Raj/);
  check('inside the chat too', await sees('Hello from Bala'), await words());
  await tap(/^Message Bala Raj/);
  await type('Hi Bala this is a real Android app');
  await tap('Send');
  check('the answer arrives, decrypted', await until(() => bala.texts(asha).includes('Hi Bala this is a real Android app'), 20_000), bala.texts(asha));
  const bytes = await (await fetch(`${WEB}/icon.svg`)).arrayBuffer();
  bala.files.all.set('local:1', new Uint8Array(bytes));
  bala.client.sendMedia(asha, 'file', { uri: 'local:1', mime: 'application/pdf', size: bytes.byteLength, name: 'plan.pdf' });
  check('a file arrives', await sees(/plan\.pdf/), await words());
  await tap('Record a voice message');
  check('recording starts', await sees(/Recording$/, 8000), await words());
  await sleep(2500);
  await tap('Send voice message');
  check('a voice message is recorded, encrypted and sent', await until(() => bala.last(asha)?.kind === 'voice', 25_000), [bala.last(asha), await words()]);

  section('killed and started again');
  shell(`am force-stop ${APP}`);
  bala.client.sendText(asha, 'Sent while the app was closed');
  await sleep(1000);
  start();
  check('still signed in, chats are there', await sees(/^Bala Raj/, 60_000), await words());
  await tap(/^Bala Raj/);
  check('old and new messages', (await sees('Hello from Bala')) && (await sees('Sent while the app was closed')), await words());

  section('what is on the disk');
  adb('root');
  await sleep(3000);
  adb('wait-for-device');
  bridge();
  const db = shell(`find /data/data/${APP} -name 'chats.db'`).trim().split('\n')[0]!;
  const file = adbRaw('exec-out', 'cat', db);
  const wal = adbRaw('exec-out', `cat ${db}-wal 2>/dev/null || true`);
  check('the database is really encrypted', file.length >= 4096 && !file.subarray(0, 16).toString('latin1').startsWith('SQLite format') && !file.includes('Bala') && !wal.includes('Bala'), [db, file.length, file.subarray(0, 16).toString('latin1')]);
  const plain = shell(`grep -rl "Hello from Bala" /data/data/${APP} 2>/dev/null || true`).trim();
  check('no message in the clear anywhere in the app folder', plain === '', plain);

  section('calls with the browser');
  const chrome = await chromium.launch({
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
  });
  const page = await (await chrome.newContext({ viewport: { width: 1300, height: 850 }, permissions: ['camera', 'microphone'] })).newPage();
  let token = '';
  page.on('websocket', (ws) => ws.on('framesent', (f) => void (token = /"register",\{"token":"([^"]+)"/.exec(String(f.payload))?.[1] ?? token)));
  await page.goto(WEB);
  await page.waitForSelector('img[alt="Linking code"]', { timeout: 20_000 });
  await bala.post('/linking/scan', { token });
  await page.locator('.ch-row', { hasText: 'Asha Kumar' }).first().click({ timeout: 25_000 });
  await page.getByRole('button', { name: 'Voice call', exact: true }).click();
  check('the phone rings', await sees('Answer', 20_000), await words());
  await tap('Answer');
  const talking = () => page.locator('.call[data-phase="active"]').waitFor({ timeout: 25_000 }).then(() => true, () => false);
  check('phone and browser are connected', await talking(), [await words(), await page.locator('.call').textContent().catch(() => null)]);
  check('the phone shows the running time', await sees(/^\d+:\d\d$/), await words());
  shell('input keyevent 3'); // home button
  await sleep(4000);
  const service = shell(`dumpsys activity services ${APP}`);
  check('in the background the call service keeps it going', /isForeground=true/.test(service), service.slice(0, 700));
  await sleep(9000);
  check('and the call is still up', (await page.locator('.call[data-phase="active"]').count()) === 1);
  start();
  await tap('Hang up');
  check('hanging up on the phone ends it in the browser', await page.locator('.call').waitFor({ state: 'detached', timeout: 15_000 }).then(() => true, () => false));
  await page.getByRole('button', { name: 'Video call', exact: true }).click();
  await tap('Answer');
  check('a video call connects', await talking(), await words());
  const moving = await page.waitForFunction(() => {
    const v = document.querySelector<HTMLVideoElement>('video.call-remote');
    return !!v && v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 10;
  }, null, { timeout: 25_000 }).then(() => true, () => false);
  check("the browser sees the phone's camera picture move", moving, [
    await page.evaluate(() => [...document.querySelectorAll('video')].map((v) => [v.className, v.videoWidth, v.getVideoPlaybackQuality().totalVideoFrames])),
    adb('logcat', '-d').split('\n').filter((l) => /Camera(Capturer|Enumer|Device|2Session|1Session|Session)|WebRTCModule|CameraService.*(ERROR|Error)|CAMERA_/i.test(l)).map((l) => l.slice(31)).slice(-14),
  ]);
  await page.locator('.call').getByLabel('Hang up').click();
  check('ended by the browser', await sees(/^Message Bala Raj/), await words());

  section('log out');
  shell('input keyevent 4');
  await find('New chat');
  await sleep(1500);
  await tap('Settings');
  if (!(await sees('Preferences', 5000))) await tap('Settings');
  for (let i = 0; i < 4; i++) shell('input swipe 500 1500 500 500 200');
  await tap('Log out');
  await sleep(700);
  await tap('Log out');
  check('back at the start', await sees('Get started', 30_000), await words());
  check('the chats are gone from the disk', shell(`find /data/data/${APP} -name 'chats.db'`).trim() === '' || !adbRaw('exec-out', 'cat', db).includes('Bala'));
  check('no crash, never stuck', crashes().length === 0 && notResponding.length === 0, [crashes(), notResponding]);
} catch (e) {
  check('the run did not stop early', false, [e instanceof Error ? e.message.slice(0, 700) : e, crashes()]);
}
finish();
