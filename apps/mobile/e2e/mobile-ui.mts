/**
 * The phone app's real screens, in a phone-sized Chrome window, against a real
 * backend: signing up by reverse SMS, chats, photo, voice, groups, encrypted
 * calls, settings, backup, changing the number, deleting the account.
 * What a browser cannot show is NOT tested here: the encrypted database, the
 * camera scanner, push, and the phone's own sound path. Those need a phone.
 *
 * Needs: the backend with its test env in this shell, and
 *   EXPO_PUBLIC_BACKEND_URL=http://localhost:4000 EXPO_PUBLIC_GLOBAL_SALT=$GLOBAL_SALT npx expo export --platform web --output-dir /tmp/mobile-web
 *   node e2e/serve.mjs /tmp/mobile-web
 */
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';
import { Device, check, finish, login, section, sleep, sms, until } from '../../../packages/messaging/e2e/harness.js';

const APP = process.env.MOBILE_URL ?? 'http://localhost:8081';
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p: Page, name: string) => void (SHOTS && (await sleep(350), await p.screenshot({ path: `${SHOTS}/m-${name}.png` })));
const browser = await chromium.launch({
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});
const problems: string[] = [];
const number = () => `9${8 - Math.floor(Math.random() * 2)}${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

async function openPhone(who: string, theme: 'light' | 'dark'): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera', 'microphone', 'clipboard-write', 'clipboard-read'], colorScheme: theme });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => !/jsQR/.test(e.message) && problems.push(`${who}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && !/Failed to load resource|WebSocket|net::/.test(m.text()) && problems.push(`${who} console: ${m.text().slice(0, 300)}`));
  return p;
}
/** Types a number, and lets the "gateway" receive the SMS the app shows. */
async function verify(p: Page, phone: string, shotName?: string): Promise<void> {
  const started = p.waitForResponse((r) => /verify\/start|number\/start/.test(r.url()) && r.status() === 200);
  await p.getByRole('textbox', { name: 'Phone number' }).last().fill(phone);
  await p.getByRole('button', { name: 'Continue' }).click();
  const { smsText } = (await (await started).json()) as { smsText: string };
  await p.getByRole('button', { name: 'Send SMS' }).click();
  if (shotName) await shot(p, shotName);
  await sms(`+91${phone}`, smsText);
}
async function signUp(p: Page, name: string, first: boolean): Promise<string> {
  await p.goto(APP);
  await p.getByRole('button', { name: 'Get started' }).waitFor({ timeout: 20_000 });
  if (first) await shot(p, '01-welcome');
  await p.getByRole('button', { name: 'Get started' }).click();
  await p.getByText('Before we continue').waitFor();
  await p.getByText('14. Contact').last().scrollIntoViewIfNeeded();
  await p.mouse.move(195, 420);
  for (let i = 0; i < 12; i++) await p.mouse.wheel(0, 3000);
  await sleep(300);
  await p.getByRole('checkbox').click();
  if (first) await shot(p, '02-terms');
  await p.getByRole('button', { name: /agree|continue/i }).last().click();
  await p.getByText("What's your number?").waitFor();
  if (first) await shot(p, '03-number');
  const phone = number();
  await verify(p, phone, first ? '04-verify' : undefined);
  await p.getByText('Set up your profile').waitFor({ timeout: 15_000 });
  await p.getByLabel('Name', { exact: true }).fill(name);
  if (first) await shot(p, '05-profile');
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByText('A few permissions').waitFor();
  if (first) await shot(p, '06-permissions');
  await p.getByRole('button', { name: 'Not now' }).click();
  await p.getByRole('heading', { name: 'Chats' }).waitFor();
  return phone;
}
const top = (p: Page, text: string | RegExp) => p.getByText(text).last();
const sees = (p: Page, text: string | RegExp, ms = 9000) => top(p, text).waitFor({ timeout: ms }).then(() => true, () => false);
const say = async (p: Page, text: string) => {
  await p.locator('textarea').last().fill(text);
  await p.getByRole('button', { name: 'Send', exact: true }).last().click();
};
const back = (p: Page) => p.getByRole('button', { name: 'Back', exact: true }).last().click();
const row = (p: Page, name: string) => p.getByTestId('chat-row').filter({ hasText: name }).last();
const hold = async (p: Page, text: string) => {
  // On a slow machine the list may still move while we aim: aim again.
  for (let i = 0; i < 4; i++) {
    await sleep(300);
    const b = (await p.getByTestId('message').filter({ hasText: text }).last().getByText(text).last().boundingBox())!;
    await p.mouse.move(b.x + 12, b.y + b.height / 2);
    await p.mouse.down();
    await sleep(700);
    await p.mouse.up();
    if (await p.getByRole('button', { name: 'Reply' }).last().waitFor({ timeout: 2500 }).then(() => true, () => false)) return;
  }
};

try {
  section('sign up by SMS from this phone');
  const a = await openPhone('asha', 'light');
  const b = await openPhone('bala', 'dark');
  await signUp(a, 'Asha Kumar', true);
  check('a new number gets in, with a profile', true);
  await shot(a, '07-no-chats');
  const phoneB = await signUp(b, 'Bala Raj', false);
  await a.reload();
  check('still logged in after closing the app', await a.getByRole('heading', { name: 'Chats' }).waitFor({ timeout: 15_000 }).then(() => true, () => false));

  section('chat');
  await a.getByRole('button', { name: 'New chat' }).click();
  await a.getByLabel('Name or phone number').fill('9000000001');
  await a.getByRole('button', { name: 'Chat with this number' }).click();
  check('a number that is not on the app can be invited', await sees(a, /is not on/));
  await a.getByLabel('Name or phone number').fill(phoneB);
  await a.getByRole('button', { name: 'Chat with this number' }).click();
  await a.locator('textarea').last().waitFor();
  await say(a, 'Hi Bala! Are we still meeting at five?');
  await row(b, 'Asha Kumar').waitFor({ timeout: 10_000 });
  check('a message arrives, unread', (await row(b, 'Asha Kumar').textContent())?.includes('1') === true);
  await row(b, 'Asha Kumar').click();
  check('and can be read', await sees(b, 'Are we still meeting at five?'));
  check('the sender sees blue', await a.getByTestId('status-read').last().waitFor({ timeout: 9000 }).then(() => true, () => false));
  await b.locator('textarea').last().pressSequentially('Yes', { delay: 40 });
  check('typing is shown', await sees(a, 'typing…', 5000));
  await say(b, 'Yes! See https://example.com/map for the place.');
  await sees(a, 'for the place.');
  await hold(a, 'for the place.');
  await a.getByRole('button', { name: 'Reply' }).click();
  await a.getByRole('button', { name: 'Cancel reply' }).waitFor();
  await say(a, 'Perfect, thank you');
  check('a reply shows what it answers', (await sees(b, 'Perfect, thank you')) && (await b.getByLabel('Go to the answered message').count()) === 1);
  await say(a, 'Wrong chat, sorry');
  await sees(b, 'Wrong chat, sorry');
  await hold(a, 'Wrong chat, sorry');
  await a.getByRole('button', { name: 'Delete' }).click();
  await a.getByRole('button', { name: 'Delete for everyone' }).click();
  check('delete for everyone', await sees(b, 'This message was deleted'));

  section('photo and voice');
  const png = Buffer.from(await a.evaluate(() => {
    const c = Object.assign(document.createElement('canvas'), { width: 1200, height: 800 });
    const g = c.getContext('2d')!;
    const f = g.createLinearGradient(0, 0, 1200, 800);
    f.addColorStop(0, '#1c6b78');
    f.addColorStop(1, '#f2b45a');
    g.fillStyle = f;
    g.fillRect(0, 0, 1200, 800);
    return c.toDataURL('image/png').split(',')[1]!;
  }), 'base64');
  await a.getByRole('button', { name: 'Attach' }).click();
  await shot(a, '10-attach');
  const chooser = a.waitForEvent('filechooser');
  await a.getByRole('button', { name: 'Photo or video' }).click();
  await (await chooser).setFiles({ name: 'evening.png', mimeType: 'image/png', buffer: png });
  await a.getByText('Send to Bala Raj').waitFor();
  await a.getByRole('button', { name: 'Send', exact: true }).last().click();
  check('a photo arrives', await b.getByRole('button', { name: 'Photo' }).last().waitFor({ timeout: 12_000 }).then(() => true, () => false));
  await a.getByRole('button', { name: 'Record a voice message' }).click();
  await a.getByText('Recording').waitFor();
  await sleep(2300);
  await a.getByRole('button', { name: 'Send voice message' }).click();
  check('a voice message arrives', await b.getByRole('button', { name: 'Play voice message' }).last().waitFor({ timeout: 12_000 }).then(() => true, () => false));
  await shot(a, '11-chat-light');
  await shot(b, '12-chat-dark');
  await a.getByRole('button', { name: 'More' }).last().click();
  await a.getByRole('button', { name: 'Search in chat' }).click();
  await a.getByLabel('Search in this chat').fill('meeting');
  check('search finds text', await sees(a, '1 of 1', 4000));
  await shot(a, '13-search');
  await a.getByRole('button', { name: 'Close search' }).click();

  section('calls');
  const talking = (p: Page) => p.getByTestId('call-active').waitFor({ timeout: 15_000 }).then(() => true, () => false);
  await a.getByRole('button', { name: 'Voice call' }).click();
  await b.getByTestId('call-incoming').waitFor({ timeout: 10_000 });
  await shot(b, '20-incoming');
  await b.getByRole('button', { name: 'Answer', exact: true }).click();
  check('a voice call connects', (await talking(a)) && (await talking(b)));
  await shot(a, '21-talking');
  await a.getByRole('button', { name: 'Hang up' }).click();
  check('and ends on both phones', await b.locator('[data-testid^="call-"]').waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));
  await b.getByRole('button', { name: 'Video call' }).click();
  await a.getByTestId('call-incoming').waitFor({ timeout: 10_000 });
  await a.getByRole('button', { name: 'Answer', exact: true }).click();
  const moving = (p: Page) => p.waitForFunction(() => [...document.querySelectorAll('video')].filter((v) => v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > 10).length >= 2, null, { timeout: 15_000 }).then(() => true, () => false);
  check('a video call shows both pictures', (await talking(a)) && (await talking(b)) && (await moving(a)) && (await moving(b)));
  await shot(a, '22-video');
  await b.getByRole('button', { name: 'Hang up' }).click();
  await a.locator('[data-testid^="call-"]').waitFor({ state: 'detached', timeout: 8000 });
  check('calls are listed in the chat', await sees(a, /Video call/));

  section('group');
  const cara = await new Device(await login(undefined, 'Cara Devi')).up();
  await back(a);
  await a.getByRole('button', { name: 'New chat' }).click();
  await a.getByLabel('Name or phone number').fill(cara.s.phone.replace('+91', ''));
  await a.getByRole('button', { name: 'Chat with this number' }).click();
  await a.locator('textarea').last().waitFor();
  await say(a, 'Hello Cara');
  await until(() => cara.texts(Object.keys(cara.client.store.get().chats)[0] ?? '').length > 0);
  await back(a);
  await a.getByRole('button', { name: 'New group' }).click();
  await a.getByRole('checkbox', { name: 'Bala Raj' }).click();
  await a.getByRole('checkbox', { name: 'Cara Devi' }).click();
  await shot(a, '30-choose');
  await a.getByRole('button', { name: /^Next/ }).click();
  await a.getByLabel('Group name').fill('Family');
  await a.getByRole('button', { name: /^Create group/ }).click();
  await a.getByRole('button', { name: 'About Family' }).waitFor({ timeout: 10_000 });
  await say(a, 'Welcome, all of you');
  await back(b);
  check('the group reaches the others with its name', await row(b, 'Family').waitFor({ timeout: 10_000 }).then(() => true, () => false));
  await row(b, 'Family').click();
  await say(b, 'Nice idea');
  const gid = Object.values(cara.client.store.get().chats).find((c) => c.kind === 'group')?.id ?? '';
  cara.client.sendText(gid, 'I bring the cake');
  check('and everybody can write', (await sees(a, 'Nice idea')) && (await sees(a, 'I bring the cake')) && (await sees(b, 'I bring the cake')));
  await shot(a, '31-group');
  await a.getByRole('button', { name: 'About Family' }).click();
  await a.getByText('3 of 70 members').waitFor();
  await shot(a, '32-group-info');
  await a.getByLabel('Only admins can send').click();
  check('only admins can send', await sees(b, 'Only admins can send messages here.'));
  await back(a);
  await back(a);
  await shot(a, '33-chats');

  section('settings');
  await a.getByRole('button', { name: 'Settings' }).click();
  await a.getByText('Preferences').waitFor();
  await shot(a, '40-settings');
  await a.getByRole('button', { name: 'Edit profile' }).click();
  await a.getByLabel('About').fill('On holiday');
  await a.getByRole('button', { name: 'Save' }).click();
  check('the profile can be changed', await sees(a, 'On holiday'));
  await a.getByRole('radio', { name: 'Dark' }).click();
  await shot(a, '41-settings-dark');
  await a.getByRole('button', { name: 'Linked devices' }).click();
  await a.getByText('Link a browser').waitFor();
  await shot(a, '42-devices');
  await back(a);
  await a.getByRole('button', { name: 'Backup' }).click();
  await shot(a, '43-backup');
  await back(a);
  await a.getByRole('button', { name: 'Change phone number' }).click();
  await a.getByText('Your new number').waitFor();
  const next = number();
  await verify(a, next);
  check('the number can be changed the same way', await sees(a, 'Your number is changed', 15_000));
  check('and shows', await sees(a, `+91${next}`));

  section('report and block');
  await back(a);
  await row(a, 'Bala Raj').click();
  await a.getByRole('button', { name: 'About Bala Raj' }).click();
  await shot(a, '50-contact');
  await a.getByRole('button', { name: /End-to-end encrypted/ }).click();
  await a.getByRole('button', { name: 'The numbers are the same' }).click();
  await a.getByText('You compared this code').waitFor({ timeout: 6000 });
  check('the security code has 60 digits', /^\d{60}$/.test((await a.getByTestId('security-code').last().textContent()) ?? ''));
  await shot(a, '50b-security-code');
  await back(a);
  await a.getByRole('button', { name: 'Report' }).click();
  await a.getByRole('radio', { name: 'Spam' }).click();
  await shot(a, '51-report');
  await a.getByRole('button', { name: 'Send report' }).click();
  await a.getByRole('button', { name: 'Unblock' }).waitFor({ timeout: 8000 });
  await back(a);
  check('reported and blocked', await sees(a, 'You blocked Bala Raj.'));
  await a.getByRole('button', { name: 'Unblock' }).last().click();
  check('unblocked again', await a.locator('textarea').last().waitFor({ timeout: 6000 }).then(() => true, () => false));

  section('log out, delete');
  await back(a);
  await a.getByRole('button', { name: 'Settings' }).click();
  await a.getByRole('button', { name: 'Log out' }).click();
  await a.getByRole('button', { name: 'Log out' }).last().click();
  check('log out goes back to the start', await a.getByRole('button', { name: 'Get started' }).waitFor({ timeout: 12_000 }).then(() => true, () => false));
  const left = await a.evaluate(async () => {
    const d = await new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('phone-test'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const n: number[] = [];
    for (const s of ['chat', 'kv']) n.push(await new Promise<number>((ok) => { const r = d.transaction(s).objectStore(s).count(); r.onsuccess = () => ok(r.result); }));
    d.close();
    return { n, session: localStorage.getItem('m.session.v2') };
  });
  check('no chats, keys or login stay on the phone', left.n[0] === 0 && left.n[1] === 0 && left.session === null, left);
  await back(b);
  await b.getByRole('button', { name: 'Settings' }).click();
  await b.getByRole('button', { name: 'Delete account' }).click();
  await b.getByPlaceholder('Type DELETE').fill('delete');
  await b.getByRole('button', { name: 'Delete', exact: true }).click();
  check('delete the account', await b.getByRole('button', { name: 'Get started' }).waitFor({ timeout: 12_000 }).then(() => true, () => false));
  await b.getByRole('button', { name: 'Get started' }).click();
  await b.getByRole('textbox', { name: 'Phone number' }).last().fill(phoneB);
  await b.getByRole('button', { name: 'Continue' }).click();
  check('a deleted number has to wait 48 hours', await sees(b, /was deleted a short time ago/));
  check('no errors in the app', problems.length === 0, problems.slice(0, 6));
  cara.down();
} catch (e) {
  check('the run did not stop early', false, e instanceof Error ? e.message.slice(0, 900) : e);
  let i = 0;
  for (const c of browser.contexts()) for (const p of c.pages()) await shot(p, `crash-${i++}`).catch(() => undefined);
  console.log(problems.slice(0, 10));
}
await browser.close();
finish();
