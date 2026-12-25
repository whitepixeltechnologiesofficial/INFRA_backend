/** The admin dashboard in a real browser: sign in, a report, warn, restrict, ban, lift, record, admins. */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { Device, check, finish, login, section, until } from "../../../packages/messaging/e2e/harness.js";

const WEB = process.env.WEB_URL ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const email = "owner@example.test";
const password = randomBytes(12).toString("hex");
const made = spawnSync("node", ["--import", "tsx", "src/db/create-dashboard-admin.ts", email, password], { cwd: new URL("../../backend", import.meta.url).pathname, env: { ...process.env, ADMIN_EMAIL: email, ADMIN_PASSWORD: password }, encoding: "utf8" });
if (made.status !== 0) console.log(made.stdout, made.stderr);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1320, height: 820 } })).newPage();
const shot = async (n: string) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/${n}.png` })));
const seen = (text: string | RegExp, ms = 6000) => page.getByText(text).first().waitFor({ timeout: ms }).then(() => true, () => false);
try {
  const good = await new Device(await login(undefined, "Good Person")).up();
  const bad = await new Device(await login(undefined, "Bad Person")).up();
  await good.post("/reports/file", { reportedUserId: bad.s.userId, category: "harassment", reason: "Keeps writing at night", messages: [{ content: "Reported account: why don't you answer", createdAt: new Date().toISOString() }, { content: "Reporter: please stop", createdAt: new Date().toISOString() }] });

  section("sign in");
  await page.goto(`${WEB}/console`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("wrong password 123");
  await page.getByRole("button", { name: "Sign in" }).click();
  check("a wrong password is refused", await seen("Wrong email or password."));
  await shot("50-admin-login");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  check("the owner gets in", await page.getByRole("heading", { name: "Reports" }).waitFor({ timeout: 8000 }).then(() => true, () => false));
  await page.locator("tr.go").first().waitFor();
  await shot("51-admin-queue");

  section("a report");
  await page.locator("tr.go").first().click();
  check("shows the evidence", await seen("Reporter: please stop"));
  check("and what the reporter wrote", await seen("Keeps writing at night"));
  await shot("52-admin-report");
  await page.getByRole("button", { name: /^Restrict/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Restrict" }).click();
  check("restrict changes the account at once", (await seen("Lift the restriction")) && (await until(() => bad.accounts.at(-1)?.accountStatus === "restricted")));
  await page.getByRole("button", { name: /^Lift/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Lift" }).click();
  check("and can be lifted", await until(() => bad.accounts.at(-1)?.accountStatus === "active"));
  await good.post("/reports/file", { reportedUserId: bad.s.userId, category: "spam", messages: [] });
  await page.getByLabel("Back to reports").click();
  await page.locator("tr.go").first().click();
  await page.getByRole("button", { name: /^Ban/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Ban" }).click();
  check("a ban signs the person out", await until(() => !bad.socket.connected));

  section("record and admins");
  await page.getByRole("button", { name: "Record" }).click();
  check("every action is recorded", (await seen("Banned")) && (await seen("Restriction lifted")));
  await page.getByRole("button", { name: "Admins" }).click();
  await page.getByRole("button", { name: "Add admin" }).click();
  const helper = `helper${Date.now()}@example.test`;
  await page.getByRole("dialog").getByLabel("Email").fill(helper);
  await page.getByRole("dialog").getByLabel(/^Password/).fill("another long password");
  await page.getByRole("dialog").getByRole("checkbox").check();
  await page.getByRole("button", { name: "Save" }).click();
  check("the owner adds an admin", await page.getByRole("cell", { name: helper }).waitFor({ timeout: 6000 }).then(() => true, () => false));
  await shot("53-admin-admins");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByLabel("Email").fill(helper);
  await page.getByLabel("Password").fill("another long password");
  await page.getByRole("button", { name: "Sign in" }).click();
  check("a test admin sees only made-up data", await seen(/these reports are made up/, 8000));
  check("and no list of admins", (await page.getByRole("button", { name: "Admins" }).count()) === 0);
  await shot("54-admin-test");
  good.down();
  bad.down();
} catch (e) {
  check("the run did not stop early", false, e instanceof Error ? e.message.slice(0, 600) : e);
  await shot("crash-admin");
}
await browser.close();
finish();
