/** Which devices can be written to, and who already knows whom. */
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { devices } from "../db/devices-schema.js";
import { messageStatus } from "../db/message-status-schema.js";

export type ReadyDevice = { id: string; userId: string; type: "phone" | "web" };

/** Live devices of these users that have uploaded their encryption keys (at most phone + web each). */
export async function readyDevices(userIds: string[]): Promise<ReadyDevice[]> {
  if (userIds.length === 0) return [];
  return getDb()
    .select({ id: devices.id, userId: devices.userId, type: devices.deviceType })
    .from(devices)
    .where(
      and(
        inArray(devices.userId, [...new Set(userIds)]),
        eq(devices.isActive, true),
        isNull(devices.revokedAt),
        sql`${devices.identityPublicKey} NOT LIKE 'pf\\_%'`,
        sql`${devices.signingPublicKey} IS NOT NULL`,
        // Keys are really there: nobody can start a session with a device that has no signed prekey.
        sql`EXISTS (SELECT 1 FROM signed_prekeys k WHERE k.device_id = ${devices.id})`,
      ),
    );
}

/**
 * Did these two write to each other before? Uses the delivery-status rows that
 * exist anyway (kept 30 days after the last change), so no extra record of who
 * talks to whom is kept.
 */
export async function haveTalked(a: string, b: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: messageStatus.id })
    .from(messageStatus)
    .where(
      or(
        and(eq(messageStatus.senderUserId, a), eq(messageStatus.recipientUserId, b)),
        and(eq(messageStatus.senderUserId, b), eq(messageStatus.recipientUserId, a)),
      ),
    )
    .limit(1);
  return !!row;
}
