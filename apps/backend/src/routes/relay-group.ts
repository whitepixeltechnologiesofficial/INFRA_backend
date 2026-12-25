/**
 * BE-5.7 — Group message fan-out.
 *
 * POST /relay/send with `recipientGroupId` lands here (see routes/relay.ts).
 *
 * The server stays a BLIND relay: a group message is encrypted ONCE by the
 * sender (Sender Key, @wpt/crypto) and the same opaque ciphertext is queued
 * for every device of every current member, one pending_messages row per
 * recipient device (the existing per-device queue model). Sender Key
 * distribution and rotation on member departure happen on the clients over
 * the 1:1 sessions and are not handled here.
 *
 * Rules enforced here (PRD 5.7 / section 11 / 12):
 *  - the sender must currently be a member (non-members get the same 404 as
 *    an unknown group, so group ids cannot be probed)
 *  - who_can_send = admins_only: only owner/admin may send
 *  - a group never exceeds 70 members (GROUP_MEMBER_CAP). Adding is capped by
 *    migration 023's trigger; an over-cap group found here is refused rather
 *    than silently truncated
 *  - blocking does NOT apply inside shared groups (PRD 19.8), so there is no
 *    block check on this path, and poll/drain do not filter group rows
 *  - the sender's own user is excluded (same as 1:1: no copy to own devices)
 *  - members with no active device are skipped and reported, not failed
 *
 * Status: one `sent` message_status row per recipient MEMBER, created in the
 * same transaction as the queue rows. Each member's ack/read then moves only
 * their own row, which is the per-recipient tracking.
 *
 * Queue rows carry recipient_group_id with recipient_user_id NULL (the
 * pending_messages user-XOR-group CHECK), so delivery re-checks membership:
 * a member removed after the send never receives the queued copy.
 */

import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { Response } from "express";
import type { getDb } from "../db/index.js";
import { devices } from "../db/devices-schema.js";
import { groups, groupMembers } from "../db/groups-schema.js";
import { pendingMessages } from "../db/pending-messages-schema.js";
import { getStatuses, recordSentMany, resetFailedToSent, toStatusEvent } from "../db/message-status.js";
import { pushToDevice } from "../ws/socket-registry.js";
import { groupDevices } from "../services/groups.js";
import { grantMedia } from "../services/media.js";
import { notifyDevices } from "../services/push.js";

/** PRD 5.7 / 12.8. Mirrored by the trigger in migration 023. */
export const GROUP_MEMBER_CAP = 70;

/**
 * SQL condition for queue reads (poll + reconnect drain): a group row is only
 * deliverable while the device's owner is STILL a member of that group.
 * 1:1 rows (recipient_group_id IS NULL) are unaffected.
 */
export function groupRowStillDeliverable(): SQL {
  return sql`(${pendingMessages.recipientGroupId} IS NULL OR EXISTS (
    SELECT 1 FROM group_members gm
      JOIN devices gd ON gd.user_id = gm.user_id
     WHERE gm.group_id = ${pendingMessages.recipientGroupId}
       AND gd.id = ${pendingMessages.recipientDeviceId}
  ))`;
}

type Db = ReturnType<typeof getDb>;

export async function handleGroupSend(args: {
  res: Response;
  db: Db;
  authUserId: string;
  authDeviceId: string;
  groupId: string;
  clientMessageId: string;
  ciphertext: Buffer;
  messageType: string;
  expiresAt: Date;
  /** Real apps: refuse (409 GROUP_CHANGED) when the sender's view of the group is old. */
  strict?: boolean;
  epoch?: unknown;
  deviceIds?: unknown;
  /** Our sender key, encrypted 1:1 for devices that do not have it yet. Queued just before the message. */
  keyEnvelopes?: unknown;
  mediaId?: string | undefined;
}): Promise<void> {
  const { res, db, authUserId, authDeviceId, groupId, clientMessageId, ciphertext, messageType, expiresAt } = args;
  const control = messageType === "system";

  const [group] = await db
    .select({ whoCanSend: groups.whoCanSend, epoch: groups.senderKeyEpoch })
    .from(groups)
    .where(eq(groups.id, groupId))
    .limit(1);
  const members = group
    ? await db
        .select({ userId: groupMembers.userId, role: groupMembers.role })
        .from(groupMembers)
        .where(eq(groupMembers.groupId, groupId))
    : [];
  const me = members.find((m) => m.userId === authUserId);

  if (!group || !me) {
    res.status(404).json({ error: "GROUP_NOT_FOUND" });
    return;
  }
  if (group.whoCanSend === "admins_only" && me.role === "member") {
    res.status(403).json({ error: "ADMINS_ONLY", message: "Only owners and admins can send in this group" });
    return;
  }
  if (members.length > GROUP_MEMBER_CAP) {
    res.status(409).json({ error: "GROUP_OVER_CAP", cap: GROUP_MEMBER_CAP, members: members.length });
    return;
  }

  const recipientMembers = members.filter((m) => m.userId !== authUserId);
  if (recipientMembers.length === 0 && !args.strict) {
    res.status(400).json({ error: "GROUP_HAS_NO_OTHER_MEMBERS" });
    return;
  }

  // Strict: every member's live device with keys, INCLUDING my own other device (phone <-> web).
  const deviceRows = args.strict
    ? await groupDevices(groupId, authDeviceId)
    : await db
        .select({ id: devices.id, userId: devices.userId })
        .from(devices)
        .where(
          and(
            inArray(devices.userId, recipientMembers.map((m) => m.userId)),
            eq(devices.isActive, true),
            isNull(devices.revokedAt),
          ),
        );

  const envelopes = new Map<string, Buffer>();
  if (args.strict) {
    const ids = deviceRows.map((d) => d.id);
    const claimed = Array.isArray(args.deviceIds) ? (args.deviceIds as unknown[]) : null;
    if (args.epoch !== group.epoch || !claimed || claimed.length !== ids.length || !ids.every((id) => claimed.includes(id))) {
      res.status(409).json({ error: "GROUP_CHANGED", epoch: group.epoch, devices: deviceRows });
      return;
    }
    const list = args.keyEnvelopes ?? [];
    if (!Array.isArray(list) || list.length > ids.length) {
      res.status(400).json({ error: "INVALID_ENVELOPES" });
      return;
    }
    for (const e of list as { deviceId?: unknown; ciphertext?: unknown }[]) {
      if (
        !e || typeof e.deviceId !== "string" || !ids.includes(e.deviceId) || envelopes.has(e.deviceId) ||
        typeof e.ciphertext !== "string" || e.ciphertext.length > 20_000 || !/^([0-9a-f]{2})+$/i.test(e.ciphertext)
      ) {
        res.status(400).json({ error: "INVALID_ENVELOPES" });
        return;
      }
      envelopes.set(e.deviceId, Buffer.from(e.ciphertext, "hex"));
    }
  }
  if (deviceRows.length === 0) {
    res.status(409).json({ error: "GROUP_HAS_NO_ACTIVE_DEVICES" });
    return;
  }
  const userByDevice = new Map(deviceRows.map((d) => [d.id, d.userId]));
  const recipientUserIds = [...new Set(deviceRows.map((d) => d.userId))].filter((id) => id !== authUserId);
  const skippedMembers = recipientMembers.length - recipientUserIds.length;

  const findExisting = () =>
    db
      .select({ id: pendingMessages.id, recipientDeviceId: pendingMessages.recipientDeviceId })
      .from(pendingMessages)
      .where(
        and(
          eq(pendingMessages.senderDeviceId, authDeviceId),
          eq(pendingMessages.clientMessageId, clientMessageId),
          eq(pendingMessages.recipientGroupId, groupId),
        ),
      );

  const duplicateResponse = async () => {
    const existing = await findExisting();
    const statuses = await getStatuses(db, authDeviceId, clientMessageId);
    res.json({
      success: true,
      duplicate: true,
      groupId,
      recipientCount: statuses.length,
      count: existing.length,
      skippedMembers,
      rows: existing.map((r) => ({ ...r, pushed: false })),
      statuses: statuses.map(toStatusEvent),
    });
  };

  // ── Idempotency: a retried send re-inserts and re-pushes nothing. The status rows
  //    outlive the (deleted-on-delivery) queue rows, so they are the authority. ──
  const prior = await getStatuses(db, authDeviceId, clientMessageId);
  if (prior.length > 0) {
    // PRD 8.2: retrying a failed message moves it back to sent.
    await resetFailedToSent(db, authDeviceId, clientMessageId);
    await duplicateResponse();
    return;
  }

  let inserted;
  let statusRows;
  let keyRows: { id: string; recipientDeviceId: string; createdAt: Date }[] = [];
  try {
    ({ inserted, statusRows, keyRows } = await db.transaction(async (tx) => {
      // The key travels first: one millisecond earlier, so it is also delivered first.
      const at = new Date();
      const keys = envelopes.size === 0 ? [] : await tx
        .insert(pendingMessages)
        .values(
          [...envelopes].map(([deviceId, ct]) => ({
            senderDeviceId: authDeviceId,
            recipientDeviceId: deviceId,
            recipientUserId: null,
            recipientGroupId: groupId,
            ciphertext: ct,
            messageType: "system",
            sizeBytes: ct.length,
            createdAt: at,
            expiresAt,
          })),
        )
        .returning({ id: pendingMessages.id, recipientDeviceId: pendingMessages.recipientDeviceId, createdAt: pendingMessages.createdAt });
      const rows = await tx
        .insert(pendingMessages)
        .values(
          deviceRows.map((d) => ({
            senderDeviceId: authDeviceId,
            recipientDeviceId: d.id,
            recipientUserId: null, // pending_messages CHECK: user XOR group
            recipientGroupId: groupId,
            ciphertext,
            messageType,
            sizeBytes: ciphertext.length,
            createdAt: new Date(at.getTime() + 1),
            expiresAt,
            clientMessageId,
          })),
        )
        .returning({
          id: pendingMessages.id,
          recipientDeviceId: pendingMessages.recipientDeviceId,
          createdAt: pendingMessages.createdAt,
        });
      if (args.mediaId) await grantMedia(tx, args.mediaId, authUserId, deviceRows.map((d) => d.id));
      const status = control ? [] : await recordSentMany(tx, {
        senderDeviceId: authDeviceId,
        senderUserId: authUserId,
        clientMessageId,
        recipientUserIds,
      });
      return { inserted: rows, statusRows: status, keyRows: keys };
    }));
  } catch (err) {
    const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
    const code = e.code ?? e.cause?.code;
    if (code === "23505") {
      // Two concurrent retries of the same clientMessageId: the unique indexes reject the loser
      // only AFTER the winner has committed, so its status rows are visible here. Only then is
      // this a genuine duplicate.
      const committed = await getStatuses(db, authDeviceId, clientMessageId);
      if (committed.length > 0) {
        await duplicateResponse();
        return;
      }
      // A unique violation with NO committed prior send is not a retry. It means the schema is
      // behind the code: migration 023 has not been applied, so message_status is still unique on
      // (sender_device_id, client_message_id) and cannot hold one row per recipient. Reporting
      // `duplicate: true` here would tell the sender the message was sent when nothing was queued,
      // so fail loudly instead and name the constraint for whoever reads the server log.
      console.error(
        `POST /relay/send group fan-out: unique violation with no prior send (constraint ${
          e.constraint ?? e.cause?.constraint ?? "unknown"
        }). Is migration 023_group_fanout.sql applied?`,
      );
      res.status(503).json({ error: "GROUP_FANOUT_UNAVAILABLE" });
      return;
    }
    throw err;
  }

  // ── Durable first, then best-effort live push. pushed:false just means that device is offline:
  //    it gets the message on reconnect (BE-5.6 drain) or via /relay/poll. ──
  for (const k of keyRows) {
    pushToDevice(userByDevice.get(k.recipientDeviceId)!, k.recipientDeviceId, "message", {
      id: k.id,
      senderDeviceId: authDeviceId,
      senderUserId: authUserId,
      groupId,
      ciphertext: envelopes.get(k.recipientDeviceId)!.toString("hex"),
      messageType: "system",
      clientMessageId: null,
      createdAt: k.createdAt,
    });
  }
  const rows = inserted.map((row) => {
    const memberUserId = userByDevice.get(row.recipientDeviceId);
    const pushed = memberUserId
      ? pushToDevice(memberUserId, row.recipientDeviceId, "message", {
          id: row.id,
          senderDeviceId: authDeviceId,
          senderUserId: authUserId,
          groupId,
          ciphertext: ciphertext.toString("hex"),
          messageType,
          sizeBytes: ciphertext.length,
          clientMessageId,
          createdAt: row.createdAt,
        })
      : false;
    return { id: row.id, recipientDeviceId: row.recipientDeviceId, pushed };
  });

  if (!control) {
    for (const userId of recipientUserIds) {
      const offline = rows.filter((r) => !r.pushed && userByDevice.get(r.recipientDeviceId) === userId).map((r) => r.recipientDeviceId);
      void notifyDevices({ kind: "message", deviceIds: offline, recipientUserId: userId, senderUserId: authUserId, groupId });
    }
  }

  res.json({
    success: true,
    duplicate: false,
    groupId,
    recipientCount: recipientUserIds.length,
    count: rows.length,
    skippedMembers,
    rows,
    statuses: statusRows.map(toStatusEvent),
  });
}
