/** Account-wide changes that must happen in one transaction (TAD 6.10, 7.3). */
import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { getDb, type AppTx } from "../db/index.js";
import { blocks } from "../db/blocks-schema.js";
import { chatMutes } from "../db/chat-mutes-schema.js";
import { contactHashes } from "../db/contact-hashes-schema.js";
import { contactMatches } from "../db/contact-matches-schema.js";
import { devices } from "../db/devices-schema.js";
import { groupMembers } from "../db/groups-schema.js";
import { pendingMessages } from "../db/pending-messages-schema.js";
import { phoneReuseCooldowns } from "../db/phone-reuse-cooldowns-schema.js";
import { pushTokens } from "../db/push-tokens-schema.js";
import { sessions } from "../db/sessions-schema.js";
import { users } from "../db/users-schema.js";
import { forgetSessions } from "../middleware/auth.js";
import { phoneHash } from "../utils/phone-hash.js";
import { disconnectDevice, pushForceLogout, pushForceLogoutToDevice } from "../ws/socket-registry.js";
import { announceGroup, depart, lockGroup } from "./groups.js";

/** 48 hours before a deleted number can register again (TAD 6.9). */
export const REUSE_COOLDOWN_MS = 48 * 60 * 60 * 1000;

/**
 * End devices of a user: the device row, its sessions, its push token, and the
 * messages still waiting for it (nobody can read those any more).
 * Returns the ids of the ended devices. Call `kick` after the commit.
 */
export async function endDevices(
  tx: AppTx,
  userId: string,
  which: { exceptDeviceId?: string; onlyDeviceId?: string },
): Promise<string[]> {
  const now = new Date();
  const rows = await tx
    .update(devices)
    .set({ revokedAt: now, isActive: false })
    .where(
      and(
        eq(devices.userId, userId),
        isNull(devices.revokedAt),
        ...(which.exceptDeviceId ? [ne(devices.id, which.exceptDeviceId)] : []),
        ...(which.onlyDeviceId ? [eq(devices.id, which.onlyDeviceId)] : []),
      ),
    )
    .returning({ id: devices.id });
  await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        ...(which.exceptDeviceId ? [ne(sessions.deviceId, which.exceptDeviceId)] : []),
        ...(which.onlyDeviceId ? [eq(sessions.deviceId, which.onlyDeviceId)] : []),
      ),
    );
  for (const { id } of rows) {
    await tx.delete(pushTokens).where(eq(pushTokens.deviceId, id));
    await tx.delete(pendingMessages).where(eq(pendingMessages.recipientDeviceId, id));
  }
  return rows.map((r) => r.id);
}

/** After the commit: tell the ended devices and close their connections. */
export function kick(userId: string, deviceIds: string[] | "all"): void {
  forgetSessions(userId);
  if (deviceIds === "all") {
    pushForceLogout(userId, "");
    return;
  }
  for (const id of deviceIds) {
    pushForceLogoutToDevice(userId, id);
    // Give the event a moment to leave before the line is cut.
    setTimeout(() => disconnectDevice(userId, id), 500).unref();
  }
}

export async function deleteAccount(userId: string): Promise<boolean> {
  const db = getDb();
  const mine = await db.select({ groupId: groupMembers.groupId }).from(groupMembers).where(eq(groupMembers.userId, userId));
  const ended = await db.transaction(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, userId)).for("update").limit(1);
    if (!u || u.deletedAt || !u.phoneNumber) return null;
    // Same order everywhere, so two deletions cannot wait for each other.
    for (const { groupId } of [...mine].sort((a, b) => a.groupId.localeCompare(b.groupId))) {
      if (await lockGroup(tx, groupId)) await depart(tx, groupId, userId, "left", userId);
    }
    const until = new Date(Date.now() + REUSE_COOLDOWN_MS);
    await tx
      .insert(phoneReuseCooldowns)
      .values({ phoneHash: phoneHash(u.phoneNumber), cooldownUntil: until })
      .onConflictDoUpdate({ target: phoneReuseCooldowns.phoneHash, set: { cooldownUntil: until } });
    await tx.delete(contactHashes).where(eq(contactHashes.userId, userId));
    await tx
      .delete(contactMatches)
      .where(or(eq(contactMatches.ownerUserId, userId), eq(contactMatches.matchedUserId, userId)));
    await tx.delete(chatMutes).where(eq(chatMutes.userId, userId));
    const ids = await endDevices(tx, userId, {});
    await tx
      .update(users)
      .set({ phoneNumber: null, name: "", photo: null, about: null, lastActiveAt: null, deletedAt: new Date() })
      .where(eq(users.id, userId));
    return ids;
  });
  if (!ended) return false;
  kick(userId, ended);
  for (const { groupId } of mine) await announceGroup(groupId);
  return true;
}

/** Move an account to a new, verified number. Blocks follow the person (both directions). */
export async function moveNumber(tx: AppTx, userId: string, newPhone: string): Promise<"ok" | "in_use" | "gone"> {
  const [u] = await tx.select().from(users).where(eq(users.id, userId)).for("update").limit(1);
  if (!u || !u.phoneNumber || u.deletedAt) return "gone";
  const [other] = await tx.select({ id: users.id }).from(users).where(eq(users.phoneNumber, newPhone)).limit(1);
  if (other) return other.id === userId ? "ok" : "in_use";
  const oldHash = phoneHash(u.phoneNumber);
  const newHash = phoneHash(newPhone);
  await tx.update(users).set({ phoneNumber: newPhone }).where(eq(users.id, userId));
  await tx.delete(contactHashes).where(eq(contactHashes.userId, userId));
  await tx.insert(contactHashes).values({ phoneHash: newHash, userId });
  // My own blocks move with me; blocks AGAINST me are copied, so changing the
  // number is not a way around being blocked.
  await tx.execute(sql`INSERT INTO blocks (blocker_phone_hash, blocked_phone_hash, created_at)
    SELECT ${newHash}, blocked_phone_hash, created_at FROM blocks WHERE blocker_phone_hash = ${oldHash} ON CONFLICT DO NOTHING`);
  await tx.delete(blocks).where(eq(blocks.blockerPhoneHash, oldHash));
  await tx.execute(sql`INSERT INTO blocks (blocker_phone_hash, blocked_phone_hash, created_at)
    SELECT blocker_phone_hash, ${newHash}, created_at FROM blocks WHERE blocked_phone_hash = ${oldHash} ON CONFLICT DO NOTHING`);
  return "ok";
}
