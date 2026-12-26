/**
 * Groups (PRD 5.7, 11, 12; TAD 13). The server knows WHO is in a group and
 * their roles. It never sees the name, icon or description: those arrive
 * encrypted with the Group Key (TAD 8.11).
 *
 * All POST, all need a login:
 *   /groups/create   { groupId, encryptedName, encryptedDescription?, memberIds }
 *   /groups/list     { since? }              my groups, members and recent events
 *   /groups/add      { groupId, memberIds }  owner/admin
 *   /groups/remove   { groupId, userId }     owner/admin, never the owner
 *   /groups/leave    { groupId, dissolve? }
 *   /groups/role     { groupId, userId, role: "admin" | "member" }   owner/admin, never the owner
 *   /groups/settings { groupId, whoCanSend } owner/admin
 *   /groups/info     { groupId, epoch, encryptedName, encryptedDescription, iconMediaId?, encryptedIcon? } owner/admin
 */
import { Router } from "express";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { groupEvents, groupMembers, groups } from "../db/groups-schema.js";
import { mediaObjects } from "../db/media-schema.js";
import { users } from "../db/users-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { addEvent, announceGroup, depart, lockGroup, roleOf } from "../services/groups.js";
import { LIMITS, hitDurable, tooMany } from "../services/limits.js";
import { phoneHash } from "../utils/phone-hash.js";
import { blockedPartnerHashes } from "./relay.js";
import { GROUP_MEMBER_CAP } from "./relay-group.js";
import { Refuse, hexBytes, isUuid, route, uuidList } from "./helpers.js";

const router: Router = Router();
router.use(requireAuth);
router.use(
  rateLimit({ maxRequests: 120, windowMs: 60_000, keyFn: (req) => `groups:${req.res?.locals.auth?.sub ?? req.ip}` }),
);

const MAX_META = 8 * 1024;
type Db = ReturnType<typeof getDb>;

/**
 * Who of these can be added: real, not banned, and not in a block with me (in
 * either direction). Others are reported back as `skipped`, without a reason.
 */
async function addable(db: Db, me: string, ids: string[]): Promise<{ ok: string[]; skipped: string[] }> {
  const rows = await db
    .select({ id: users.id, phone: users.phoneNumber })
    .from(users)
    .where(and(inArray(users.id, [...ids, me]), isNull(users.deletedAt), ne(users.accountStatus, "banned")));
  const myPhone = rows.find((r) => r.id === me)?.phone;
  const blocked = myPhone ? await blockedPartnerHashes(phoneHash(myPhone), db) : new Set<string>();
  const ok = rows.filter((r) => r.id !== me && r.phone && !blocked.has(phoneHash(r.phone))).map((r) => r.id);
  return { ok, skipped: ids.filter((id) => id !== me && !ok.includes(id)) };
}

/** Lock the group and make sure the caller may manage it. Outsiders cannot learn that it exists. */
async function manage(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], groupId: string, me: string) {
  const g = await lockGroup(tx, groupId);
  const role = g ? await roleOf(tx, groupId, me) : null;
  if (!g || !role) throw new Refuse(404, "GROUP_NOT_FOUND");
  if (role === "member") throw new Refuse(403, "ADMINS_ONLY");
  return g;
}

router.post(
  "/create",
  route("POST /groups/create", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { groupId } = req.body as { groupId?: unknown };
    const members = uuidList((req.body as { memberIds?: unknown }).memberIds, GROUP_MEMBER_CAP);
    const name = hexBytes((req.body as { encryptedName?: unknown }).encryptedName, MAX_META);
    const rawDescription = (req.body as { encryptedDescription?: unknown }).encryptedDescription;
    const description = rawDescription == null ? null : hexBytes(rawDescription, MAX_META);
    if (!isUuid(groupId) || !name || (rawDescription != null && !description)) throw new Refuse(400, "INVALID_GROUP");
    const others = members?.filter((id) => id !== me) ?? [];
    if (others.length === 0) throw new Refuse(400, "NO_MEMBERS"); // PRD 11.1
    if (others.length + 1 > GROUP_MEMBER_CAP) throw new Refuse(400, "GROUP_FULL", { cap: GROUP_MEMBER_CAP });

    const db = getDb();
    const [u] = await db.select({ status: users.accountStatus, at: users.createdAt }).from(users).where(eq(users.id, me)).limit(1);
    if (!u) throw new Refuse(404, "User not found");
    if (u.status === "restricted") throw new Refuse(403, "ACCOUNT_RESTRICTED", { message: "Your account can't create groups right now." });
    const [existing] = await db.select({ id: groups.id }).from(groups).where(eq(groups.id, groupId)).limit(1);
    if (existing) {
      // The answer to an earlier try was lost.
      const [mine] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, me)));
      if (mine?.role !== "owner") throw new Refuse(409, "GROUP_EXISTS");
      res.json({ success: true, groupId, duplicate: true, skipped: [] });
      return;
    }
    if (Date.now() - u.at.getTime() < 86_400_000 && (await hitDurable("new_group", me, LIMITS.newGroupPerDay, 86_400))) {
      tooMany(res, "New accounts can create 20 groups a day. Try again tomorrow.");
      return;
    }

    const { ok, skipped } = await addable(db, me, others);
    if (ok.length === 0) throw new Refuse(400, "NO_MEMBERS", { skipped });
    await db.transaction(async (tx) => {
      await tx.insert(groups).values({ id: groupId, encryptedName: name, encryptedDescription: description });
      await tx.insert(groupMembers).values([
        { groupId, userId: me, role: "owner" as const },
        ...ok.map((userId) => ({ groupId, userId, role: "member" as const })),
      ]);
      await addEvent(tx, groupId, "created", me);
    });
    await announceGroup(groupId);
    res.json({ success: true, groupId, duplicate: false, skipped });
  }),
);

router.post(
  "/list",
  route("POST /groups/list", async (req, res) => {
    const me = res.locals.auth!.sub;
    const sinceRaw = (req.body as { since?: unknown }).since;
    const since = typeof sinceRaw === "string" && !Number.isNaN(Date.parse(sinceRaw)) ? new Date(sinceRaw) : new Date(0);
    const db = getDb();
    const mine = await db
      .select({ groupId: groupMembers.groupId, joinedAt: groupMembers.joinedAt })
      .from(groupMembers)
      .where(eq(groupMembers.userId, me));
    if (mine.length === 0) {
      res.json({ groups: [] });
      return;
    }
    const ids = mine.map((m) => m.groupId);
    const [rows, members, events] = await Promise.all([
      db.select().from(groups).where(inArray(groups.id, ids)),
      db
        .select({ groupId: groupMembers.groupId, userId: groupMembers.userId, role: groupMembers.role, name: users.name })
        .from(groupMembers)
        .innerJoin(users, eq(users.id, groupMembers.userId))
        .where(inArray(groupMembers.groupId, ids))
        // Members added together share one time: owner first, then the order in which they would take over.
        .orderBy(sql`(${groupMembers.role} = 'owner') desc`, asc(groupMembers.joinedAt), asc(groupMembers.userId)),
      db
        .select({
          id: groupEvents.id, groupId: groupEvents.groupId, kind: groupEvents.kind, createdAt: groupEvents.createdAt,
          actorUserId: groupEvents.actorUserId, targetUserId: groupEvents.targetUserId,
        })
        .from(groupEvents)
        .innerJoin(groupMembers, and(eq(groupMembers.groupId, groupEvents.groupId), eq(groupMembers.userId, me)))
        // Nothing from before I joined.
        .where(and(inArray(groupEvents.groupId, ids), sql`${groupEvents.createdAt} >= ${groupMembers.joinedAt}`, sql`${groupEvents.createdAt} > ${since}`))
        .orderBy(asc(groupEvents.createdAt))
        .limit(1000),
    ]);
    res.json({
      groups: rows.map((g) => ({
        groupId: g.id,
        epoch: g.senderKeyEpoch,
        metadataEpoch: g.metadataEpoch,
        whoCanSend: g.whoCanSend,
        encryptedName: g.encryptedName.toString("hex"),
        encryptedDescription: g.encryptedDescription?.toString("hex") ?? null,
        encryptedIcon: g.encryptedIconRef?.toString("hex") ?? null,
        createdAt: g.createdAt,
        members: members.filter((m) => m.groupId === g.id).map(({ userId, role, name }) => ({ userId, role, name })),
        events: events.filter((e) => e.groupId === g.id).map(({ groupId: _g, ...e }) => e),
      })),
    });
  }),
);

router.post(
  "/add",
  route("POST /groups/add", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { groupId } = req.body as { groupId?: unknown };
    const ids = uuidList((req.body as { memberIds?: unknown }).memberIds, GROUP_MEMBER_CAP);
    if (!isUuid(groupId) || !ids) throw new Refuse(400, "INVALID_MEMBERS");
    const db = getDb();
    const { ok, skipped } = await addable(db, me, ids);
    const added = await db.transaction(async (tx) => {
      await manage(tx, groupId, me);
      const have = await tx.select({ userId: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
      const fresh = ok.filter((id) => !have.some((m) => m.userId === id));
      if (have.length + fresh.length > GROUP_MEMBER_CAP) throw new Refuse(409, "GROUP_FULL", { cap: GROUP_MEMBER_CAP });
      for (const userId of fresh) {
        await tx.insert(groupMembers).values({ groupId, userId, role: "member" });
        await addEvent(tx, groupId, "added", me, userId);
      }
      return fresh;
    });
    if (added.length > 0) await announceGroup(groupId);
    res.json({ success: true, added, skipped });
  }),
);

router.post(
  "/remove",
  route("POST /groups/remove", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { groupId, userId } = req.body as { groupId?: unknown; userId?: unknown };
    if (!isUuid(groupId) || !isUuid(userId)) throw new Refuse(400, "INVALID_MEMBER");
    if (userId === me) throw new Refuse(400, "USE_LEAVE");
    await getDb().transaction(async (tx) => {
      await manage(tx, groupId, me);
      const role = await roleOf(tx, groupId, userId);
      if (!role) throw new Refuse(404, "NOT_A_MEMBER");
      if (role === "owner") throw new Refuse(403, "OWNER_PROTECTED"); // PRD 12.7
      await depart(tx, groupId, userId, "removed", me);
    });
    await announceGroup(groupId, [userId]);
    res.json({ success: true });
  }),
);

router.post(
  "/leave",
  route("POST /groups/leave", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { groupId, dissolve } = req.body as { groupId?: unknown; dissolve?: unknown };
    if (!isUuid(groupId)) throw new Refuse(400, "INVALID_GROUP");
    const result = await getDb().transaction(async (tx) => {
      const g = await lockGroup(tx, groupId);
      if (!g || !(await roleOf(tx, groupId, me))) throw new Refuse(404, "GROUP_NOT_FOUND");
      const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
      // PRD 27.9: the last member must say yes to deleting the group. Counted here, not trusted from the app.
      if (n!.n === 1 && dissolve !== true) throw new Refuse(409, "LAST_MEMBER");
      return depart(tx, groupId, me, "left", me);
    });
    await announceGroup(groupId, [me]);
    res.json({ success: true, dissolved: result.dissolved });
  }),
);

router.post(
  "/role",
  route("POST /groups/role", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { groupId, userId, role } = req.body as { groupId?: unknown; userId?: unknown; role?: unknown };
    if (!isUuid(groupId) || !isUuid(userId) || (role !== "admin" && role !== "member")) throw new Refuse(400, "INVALID_ROLE");
    await getDb().transaction(async (tx) => {
      await manage(tx, groupId, me);
      const now = await roleOf(tx, groupId, userId);
      if (!now) throw new Refuse(404, "NOT_A_MEMBER");
      if (now === "owner") throw new Refuse(403, "OWNER_PROTECTED");
      if (now === role) return;
      if (role === "member") {
        // Never leave a group without anyone in charge (PRD 12.6).
        const [others] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(groupMembers)
          .where(and(eq(groupMembers.groupId, groupId), ne(groupMembers.role, "member"), ne(groupMembers.userId, userId)));
        if (others!.n === 0) throw new Refuse(409, "LAST_ADMIN");
      }
      await tx.update(groupMembers).set({ role }).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
      await addEvent(tx, groupId, role === "admin" ? "promoted" : "demoted", me, userId);
    });
    await announceGroup(groupId);
    res.json({ success: true });
  }),
);

router.post(
  "/settings",
  route("POST /groups/settings", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { groupId, whoCanSend } = req.body as { groupId?: unknown; whoCanSend?: unknown };
    if (!isUuid(groupId) || (whoCanSend !== "everyone" && whoCanSend !== "admins_only")) throw new Refuse(400, "INVALID_SETTING");
    await getDb().transaction(async (tx) => {
      const g = await manage(tx, groupId, me);
      if (g.whoCanSend === whoCanSend) return;
      await tx.update(groups).set({ whoCanSend }).where(eq(groups.id, groupId));
      await addEvent(tx, groupId, "settings", me);
    });
    await announceGroup(groupId);
    res.json({ success: true });
  }),
);

router.post(
  "/info",
  route("POST /groups/info", async (req, res) => {
    const me = res.locals.auth!.sub;
    const b = req.body as Record<string, unknown>;
    const groupId = b.groupId;
    const name = hexBytes(b.encryptedName, MAX_META);
    const description = b.encryptedDescription == null ? null : hexBytes(b.encryptedDescription, MAX_META);
    const icon = b.encryptedIcon == null ? null : hexBytes(b.encryptedIcon, MAX_META);
    if (!isUuid(groupId) || !name || (b.encryptedDescription != null && !description) || (b.encryptedIcon != null && !icon)) {
      throw new Refuse(400, "INVALID_GROUP");
    }
    const iconMediaId = b.iconMediaId == null ? null : b.iconMediaId;
    if (iconMediaId !== null && !isUuid(iconMediaId)) throw new Refuse(400, "INVALID_MEDIA_ID");
    await getDb().transaction(async (tx) => {
      const g = await manage(tx, groupId, me);
      // Encrypted under an older key than the current membership: people who left could read it.
      if (b.epoch !== g.senderKeyEpoch) throw new Refuse(409, "GROUP_CHANGED", { epoch: g.senderKeyEpoch });
      // `rekey`: same content, new key after someone left. Not news for the members.
      const quiet = b.rekey === true;
      if (iconMediaId) {
        const [m] = await tx
          .update(mediaObjects)
          .set({ groupId, expiresAt: new Date("9999-01-01") })
          .where(and(eq(mediaObjects.id, iconMediaId), eq(mediaObjects.ownerUserId, me), sql`${mediaObjects.uploadedAt} IS NOT NULL`))
          .returning({ id: mediaObjects.id });
        if (!m) throw new Refuse(400, "MEDIA_NOT_FOUND");
      }
      // A replaced or removed icon file goes away with the next cleanup.
      if (iconMediaId || !icon) {
        await tx
          .update(mediaObjects)
          .set({ groupId: null, expiresAt: new Date() })
          .where(and(eq(mediaObjects.groupId, groupId), ...(iconMediaId ? [ne(mediaObjects.id, iconMediaId)] : [])));
      }
      await tx
        .update(groups)
        .set({ encryptedName: name, encryptedDescription: description, encryptedIconRef: icon, metadataEpoch: g.senderKeyEpoch })
        .where(eq(groups.id, groupId));
      if (!quiet) await addEvent(tx, groupId, "info", me);
    });
    await announceGroup(groupId);
    res.json({ success: true });
  }),
);

export default router;
