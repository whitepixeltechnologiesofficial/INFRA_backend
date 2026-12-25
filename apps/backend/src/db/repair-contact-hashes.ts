/**
* S4-B5 — Repair contact_hashes after the 5 Dec "sync-contacts" route.
*
* contact_hashes must hold exactly ONE row per registered user: the hash of
* that user's OWN number (TAD §14.4). The removed POST /onboarding/sync-contacts
* route did two harmful things when it was called:
* - deleted the caller's own row (so nobody could find them any more), and
* - inserted the hashes of the caller's address book under the CALLER's id
* (so those numbers pointed at the wrong person, and their real owners
* could not register that hash later).
*
* This script puts the table back to "one correct row per user".
*
* Usage (from the repo root; DATABASE_URL and GLOBAL_SALT must be the SAME
* values the backend runs with):
* pnpm --filter @wpt/backend exec tsx src/db/repair-contact-hashes.ts
* # dry run, changes nothing
* pnpm --filter @wpt/backend exec tsx src/db/repair-contact-hashes.ts --apply
* # makes the changes
*/
import "dotenv/config"; // reads apps/backend/.env

import { getDb } from "./index.js";
import { contactHashes } from "./contact-hashes-schema.js";
import { users } from "./users-schema.js";
import { phoneHash } from "../utils/phone-hash.js";
import { inArray } from "drizzle-orm";
async function main(): Promise<void> {
const apply = process.argv.includes("--apply");
const db = getDb();
const allUsers = await db.select({ id: users.id, phone: users.phoneNumber }).from(users);
const ownerOf = new Map<string, string>(); // hash -> the user whose number it is
for (const u of allUsers) if (u.phone) ownerOf.set(phoneHash(u.phone), u.id);
const rows = await db
.select({ phoneHash: contactHashes.phoneHash, userId: contactHashes.userId })
.from(contactHashes);
const wrong = rows.filter((r) => ownerOf.get(r.phoneHash) !== r.userId);
const wrongHashes = new Set(wrong.map((r) => r.phoneHash));
const correct = new Set(rows.filter((r) => !wrongHashes.has(r.phoneHash)).map((r) => r.phoneHash));
const missing = [...ownerOf.entries()].filter(([hash]) => !correct.has(hash)).map(([hash, userId]) => ({ phoneHash: hash, userId }));
console.log(`users: ${allUsers.length}`);
console.log(`contact_hashes rows: ${rows.length}`);
console.log(`rows pointing at wrong user: ${wrong.length} (will be deleted)`);
console.log(`users missing their own row: ${missing.length} (will be inserted)`);
if (wrong.length === 0 && missing.length === 0) {
console.log("\nNothing to repair. The table is correct.");
return;
}
if (!apply) {
console.log("\nDRY RUN: nothing was changed. Run again with --apply to repair.");
return;
}
await db.transaction(async (tx) => {
const toDelete = [...wrongHashes];
for (let i = 0; i < toDelete.length; i += 500) {
await tx.delete(contactHashes).where(inArray(contactHashes.phoneHash, toDelete.slice(i, i + 500)));
}
for (let i = 0; i < missing.length; i += 500) {
await tx.insert(contactHashes).values(missing.slice(i, i + 500)).onConflictDoNothing();
}
});
console.log("\nREPAIRED. Run the dry run again: it must say \"Nothing to repair\".");
}
main()
.catch((err) => {
console.error("FAILED:", err instanceof Error ? err.message : err);
process.exitCode = 1;
})
.finally(() => {
void getDb().$client.end();
});