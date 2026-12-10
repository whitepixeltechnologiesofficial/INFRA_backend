/**
* S4-B4 — One browser at a time: end-to-end test against a RUNNING backend.
*
* Checks the backend behaviour the web app's session code relies on:
* 1. a linked browser that is OPEN gets force_logout when a newer browser links;
* 2. a browser that was CLOSED at that moment is refused with "Session revoked"
* when it comes back, and its refresh token no longer works;
* 3. the phone is never logged out by web linking;
* 4. the current browser can refresh its token (1-hour access tokens);
* 5. using an old refresh token twice ends that browser's session only.
*
* Run from the repo root:
* pnpm --filter @wpt/web exec tsx scripts/session-e2e.ts
*/
import {
check,
finish,
linkBrowser,
mainSocket,
phoneLogin,
post,
randomPhone,
requireSecret,
waitFor,
} from "./e2e-helpers";
async function main() {
requireSecret();
console.log("S4-B4 one-browser-at-a-time end-to-end test\n");
const P = await phoneLogin(randomPhone(), "B4 Tester");
check("phone logged in", typeof P.accessToken === "string");
// ── 1. Open browser gets force_logout ──
const b1 = await linkBrowser(P);
const s1 = await mainSocket(b1);
check("browser 1 live connection opens", s1.connected);
const kicked = waitFor(s1, "force_logout");
const b2 = await linkBrowser(P);
const got = await kicked.then(() => true).catch(() => false);
check("browser 1 receives force_logout when browser 2 links", got);
s1.disconnect();
// ── 2. Closed browser comes back ──
const refused = await mainSocket(b1)
.then((s) => {
s.disconnect();
return "connected";
})
.catch((e: Error) => e.message);
check('browser 1 reconnect is refused with "Session revoked"', refused ===
"Session revoked", refused);
let r = await post("/onboarding/refresh", { refreshToken: b1.refreshToken });
check("browser 1 refresh token no longer works -> 401", r.status === 401, r);
// ── 3. Phone untouched ──
r = await post("/onboarding/session/check", { deviceId: P.deviceId },
P.accessToken);
check("the phone is still logged in", r.status === 200 && r.json.isValid ===
true, r);
// ── 4. Browser 2 refreshes ──
r = await post("/onboarding/refresh", { refreshToken: b2.refreshToken });
check(
"browser 2 refresh -> 200 with a new access AND refresh token",
r.status === 200 && typeof r.json.accessToken === "string" &&
r.json.refreshToken !== b2.refreshToken,
r,
);
const fresh = { ...b2, accessToken: r.json.accessToken as string, refreshToken:
r.json.refreshToken as string };
const s2 = await mainSocket(fresh).catch((e: Error) => e);
check("browser 2 connects with the refreshed token", !(s2 instanceof Error), s2
instanceof Error ? s2.message : "");
if (!(s2 instanceof Error)) s2.disconnect();
// ── 5. Old refresh token reused (what two tabs refreshing at once would do) ──
r = await post("/onboarding/refresh", { refreshToken: b2.refreshToken });
check("re-using browser 2's OLD refresh token -> 401 REFRESH_TOKEN_REUSE",
r.status === 401, r);
r = await post("/onboarding/refresh", { refreshToken: fresh.refreshToken });
check("...and that ends browser 2's session", r.status === 401, r);
r = await post("/onboarding/session/check", { deviceId: P.deviceId },
P.accessToken);
check("...but the phone is still logged in", r.status === 200 && r.json.isValid
=== true, r);
finish();
}
main().catch((err) => {
console.error("\nCRASHED:", err instanceof Error ? err.message : err);
process.exit(1);
});