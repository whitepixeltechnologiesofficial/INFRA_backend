/**
* S4-B5 — Contact discovery end-to-end test against a RUNNING backend.
*
* Plays the phone: hashes numbers exactly like the phone must
* (SHA-256 of GLOBAL_SALT + E.164 number, lowercase hex), calls
* POST /contacts/match, then checks that the LINKED BROWSER sees the same
* people through POST /contacts/synced.
*
* Needs the backend's GLOBAL_SALT as well:
* GLOBAL_SALT=... SMS_GATEWAY_WEBHOOK_SECRET=... pnpm --filter @wpt/web exec tsx
* scripts/contacts-e2e.ts
*/
import { createHash } from "node:crypto";
import { check, finish, linkBrowser, phoneLogin, post, randomPhone, requireSecret }
from "./e2e-helpers";
const SALT = process.env.GLOBAL_SALT ?? "";
function hashNumber(e164: string): string {
return createHash("sha256").update(SALT + e164).digest("hex");
}
async function main() {
requireSecret();
if (!SALT) {
console.error("Set GLOBAL_SALT first (same value as the backend).");
process.exit(2);
}
console.log("S4-B5 contact discovery end-to-end test\n");
const A = await phoneLogin(randomPhone(), "Asha Tester");
const B = await phoneLogin(randomPhone(), "Bala Tester");
const C = await phoneLogin(randomPhone(), "Chitra Tester");
const notOnSealine = randomPhone();
// ── Phone A syncs its address book ──
let r = await post(
"/contacts/match",
{ phoneHashes: [hashNumber(B.phone), hashNumber(notOnSealine),
hashNumber(A.phone)] },
A.accessToken,
);
check("match -> 200", r.status === 200, r);
const ids = (r.json?.matches ?? []).map((m: { userId: string }) => m.userId);
check("B is found", ids.includes(B.userId), r.json);
check("a number not on Sealine is not returned", ids.length === 1, r.json);
check("the caller never matches themselves", !ids.includes(A.userId), r.json);
check(
"a match carries its hash and profile name only",
r.json?.matches?.[0]?.phoneHash === hashNumber(B.phone) &&
r.json?.matches?.[0]?.name === "Bala Tester" &&
Object.keys(r.json?.matches?.[0] ?? {}).sort().join(",") ===
"name,phoneHash,userId",
r.json,
);
// ── Manual number entry = one-item batch; adds, never removes ──
r = await post("/contacts/match", { phoneHashes: [hashNumber(C.phone)] },
A.accessToken);
check("manual entry (one hash) finds C", r.status === 200 && r.json.matches?.
[0]?.userId === C.userId, r);
// ── Bad input ──
r = await post("/contacts/match", { phoneHashes: [B.phone] }, A.accessToken);
check("raw phone numbers are refused -> 400", r.status === 400, r);
r = await post("/contacts/match", { phoneHashes: [] }, A.accessToken);
check("empty list -> 400", r.status === 400, r);
r = await post("/contacts/match", { phoneHashes: [hashNumber(B.phone)] });
check("no token -> 401", r.status === 401, r);
// ── Web reads the same contacts ──
const web = await linkBrowser(A);
r = await post("/contacts/synced", {}, web.accessToken);
const synced = (r.json?.contacts ?? []) as Array<{ userId: string; name: string
}>;
check("browser: synced -> 200", r.status === 200, r);
check(
"browser sees B and C, sorted by name",
synced.length === 2 && synced[0]?.userId === B.userId && synced[1]?.userId ===
C.userId,
synced,
);
// ── B's own list is separate ──
r = await post("/contacts/synced", {}, B.accessToken);
check("B has not synced anyone -> empty list", r.status === 200 &&
r.json.contacts.length === 0, r);
finish();
}
main().catch((err) => {
console.error("\nCRASHED:", err instanceof Error ? err.message : err);
process.exit(1);
});