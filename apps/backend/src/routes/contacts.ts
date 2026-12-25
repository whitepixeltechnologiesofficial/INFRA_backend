/**
* S4-B5 — Contact discovery (TAD §14).
*
* POST /contacts/match (phone; also manual number entry, one hash)
* Body: { phoneHashes: string[] } 1..1000 SHA-256 hex hashes of
* SHA-256(GLOBAL_SALT + E.164 number), made ON THE PHONE.
* 200 -> { matches: Array<{ phoneHash, userId, name }> }
* One indexed query against contact_hashes (each registered user's own
* row, written at registration, TAD §14.4). Never returns the caller,
* never returns banned accounts. The matched user ids are remembered in
* contact_matches so Web can show them (design lock: Web has no Contacts
* permission).
*
* POST /contacts/synced (Web New Chat; the phone may use it too)
* Body: {}
* 200 -> { contacts: Array<{ userId, name }> } sorted by name
*
* Never sent to or stored on the server (TAD §14.5): raw numbers,
* address-book names, hashes of people who are not on Sealine.
*/
import { Router, type Request, type Response } from "express";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { contactHashes } from "../db/contact-hashes-schema.js";
import { contactMatches } from "../db/contact-matches-schema.js";
import { users } from "../db/users-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { LIMITS, hitDurable, limitFor, tooMany } from "../services/limits.js";
const router: Router = Router();
router.use(requireAuth);
export const MAX_HASHES_PER_REQUEST = 1000;
/** 10 syncs of up to 5,000 numbers (5 requests of 1,000 each). */
const MATCH_BATCHES_PER_HOUR = LIMITS.contactSyncPerHour * 5;
const HASH_RE = /^[0-9a-f]{64}$/;
/** Valid body: 1..1000 lowercase SHA-256 hex strings. Returns them de-duplicated,
or null. */
export function parsePhoneHashes(body: unknown): string[] | null {
const list = (body as { phoneHashes?: unknown } | null)?.phoneHashes;
if (!Array.isArray(list) || list.length === 0 || list.length >
MAX_HASHES_PER_REQUEST) return null;
if (!list.every((h) => typeof h === "string" && HASH_RE.test(h))) return null;
return [...new Set(list as string[])];
}
// TAD §14.2 / §17: rate-limit matching to slow down number guessing.
const matchLimit = rateLimit({
maxRequests: 20,
windowMs: 60_000,
keyFn: (req) => `contacts-match:${req.res?.locals.auth?.sub ?? req.ip ??
"unknown"}`,
message: "Too many contact lookups. Please wait a minute.",
});
router.post("/match", matchLimit, async (req: Request, res: Response) => {
try {
const authUserId = res.locals.auth!.sub;
const hashes = parsePhoneHashes(req.body);
if (!hashes) {
res.status(400).json({
error: "INVALID_PHONE_HASHES",
message: `phoneHashes must be 1..${MAX_HASHES_PER_REQUEST} SHA-256 hex
strings`,
});
return;
}
// TAD 17.2: 10 address-book syncs an hour. One typed number is a lookup, not a sync:
// 60 an hour. Both survive a restart. Restricted accounts get 20%.
const db = getDb();
const [me] = await db.select({ status: users.accountStatus }).from(users).where(eq(users.id, authUserId)).limit(1);
const single = hashes.length === 1;
const max = limitFor(single ? 60 : MATCH_BATCHES_PER_HOUR, me?.status === "restricted");
if (await hitDurable(single ? "contact_lookup" : "contact_sync", authUserId, max, 3600)) {
tooMany(res, "Too many contact lookups. Please try again later.");
return;
}
const rows = await db
.select({ phoneHash: contactHashes.phoneHash, userId: users.id, name:
users.name })
.from(contactHashes)
.innerJoin(users, eq(users.id, contactHashes.userId))
.where(
and(
inArray(contactHashes.phoneHash, hashes),
ne(contactHashes.userId, authUserId),
ne(users.accountStatus, "banned"),
),
);
if (rows.length > 0) {
await db
.insert(contactMatches)
.values(rows.map((r) => ({ ownerUserId: authUserId, matchedUserId: r.userId
})))
.onConflictDoNothing();
}
res.json({ matches: rows });
} catch {
console.error("POST /contacts/match error");
res.status(500).json({ error: "Internal server error" });
}
});
const syncedLimit = rateLimit({
maxRequests: 30,
windowMs: 60_000,
keyFn: (req) => `contacts-synced:${req.res?.locals.auth?.sub ?? req.ip ??
"unknown"}`,
});
router.post("/synced", syncedLimit, async (_req: Request, res: Response) => {
try {
const authUserId = res.locals.auth!.sub;
const db = getDb();
const contacts = await db
.select({ userId: users.id, name: users.name })
.from(contactMatches)
.innerJoin(users, eq(users.id, contactMatches.matchedUserId))
.where(and(eq(contactMatches.ownerUserId, authUserId),
ne(users.accountStatus, "banned")))
.orderBy(asc(users.name));
res.json({ contacts });
} catch {
console.error("POST /contacts/synced error");
res.status(500).json({ error: "Internal server error" });
}
});
export default router;