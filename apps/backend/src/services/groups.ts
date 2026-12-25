/**
 * Group rules that several routes share (TAD 13): who belongs, what happens
 * when someone goes, and telling the members' devices about it.
 */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { getDb, type AppTx } from "../db/index.js";
import { devices } from "../db/devices-schema.js";
import { groupEvents, groupMembers, groups } from "../db/groups-schema.js";
import { mediaObjects } from "../db/media-schema.js";
import { pushToDevice } from "../ws/socket-registry.js";

export type GroupRole = "owner" | "admin" | "member";
export type GroupEventKind = "created" | "added" | "removed" | "left" | "promoted" | "demoted" | "settings" | "info";

export async function addEvent(
  tx: AppTx,
  groupId: string,
  kind: GroupEventKind,
  actorUserId: string | null,
  targetUserId: string | null = null,
): Promise<void> {
  // clock_timestamp(): several events of one transaction keep their order.
  await tx.insert(groupEvents).values({ groupId, kind, actorUserId, targetUserId, createdAt: sql`clock_timestamp()` });
}

/** Lock the group so two changes at once cannot break the rules. Null = no such group. */
export async function lockGroup(tx: AppTx, groupId: string) {
  const [g] = await tx.select().from(groups).where(eq(groups.id, groupId)).for("update").limit(1);
  return g ?? null;
}

export async function roleOf(tx: AppTx, groupId: string, userId: string): Promise<GroupRole | null> {
  const [m] = await tx
    .select({ role: groupMembers.role })
    .from(groupMembers)
    .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)))
    .limit(1);
  return m?.role ?? null;
}

/**
 * Take one member out. One atomic unit (TAD 13.4, 13.6): remove the row, move
 * the key epoch (so everyone makes new keys), and if nobody is left in charge
 * promote the member who has been there longest. An empty group is deleted.
 */
export async function depart(
  tx: AppTx,
  groupId: string,
  userId: string,
  kind: "left" | "removed",
  actorUserId: string,
): Promise<{ dissolved: boolean }> {
  await tx.delete(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, userId)));
  const rest = await tx
    .select({ userId: groupMembers.userId, role: groupMembers.role })
    .from(groupMembers)
    .where(eq(groupMembers.groupId, groupId))
    .orderBy(asc(groupMembers.joinedAt), asc(groupMembers.userId));
  if (rest.length === 0) {
    // The icon file is removed by the cleanup job; free it from the group first.
    await tx.update(mediaObjects).set({ groupId: null, expiresAt: new Date() }).where(eq(mediaObjects.groupId, groupId));
    await tx.delete(groups).where(eq(groups.id, groupId));
    return { dissolved: true };
  }
  await tx.update(groups).set({ senderKeyEpoch: sql`${groups.senderKeyEpoch} + 1` }).where(eq(groups.id, groupId));
  await addEvent(tx, groupId, kind, actorUserId, userId);
  if (!rest.some((m) => m.role !== "member")) {
    const heir = rest[0]!;
    await tx
      .update(groupMembers)
      .set({ role: "owner" })
      .where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, heir.userId)));
    await addEvent(tx, groupId, "promoted", null, heir.userId);
  }
  return { dissolved: false };
}

/** Tell every connected device of the group (and of people who just left) to load it again. */
export async function announceGroup(groupId: string, alsoUserIds: string[] = []): Promise<void> {
  const db = getDb();
  const members = await db.select({ userId: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, groupId));
  const ids = [...new Set([...members.map((m) => m.userId), ...alsoUserIds])];
  if (ids.length === 0) return;
  const rows = await db
    .select({ id: devices.id, userId: devices.userId })
    .from(devices)
    .where(and(inArray(devices.userId, ids), eq(devices.isActive, true), isNull(devices.revokedAt)));
  for (const d of rows) pushToDevice(d.userId, d.id, "group_changed", { groupId });
}

/** Devices that can read group messages: every member's live device with keys, except one. */
export async function groupDevices(groupId: string, exceptDeviceId: string): Promise<{ id: string; userId: string }[]> {
  return getDb()
    .select({ id: devices.id, userId: devices.userId })
    .from(devices)
    .innerJoin(groupMembers, eq(groupMembers.userId, devices.userId))
    .where(
      and(
        eq(groupMembers.groupId, groupId),
        ne(devices.id, exceptDeviceId),
        eq(devices.isActive, true),
        isNull(devices.revokedAt),
        sql`${devices.identityPublicKey} NOT LIKE 'pf\\_%'`,
        sql`${devices.signingPublicKey} IS NOT NULL`,
        // Keys are really there: nobody can start a session with a device that has no signed prekey.
        sql`EXISTS (SELECT 1 FROM signed_prekeys k WHERE k.device_id = ${devices.id})`,
      ),
    );
}
