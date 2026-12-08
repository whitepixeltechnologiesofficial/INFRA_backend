/**
 * BE-6.3 — Web chat list.
 *
 * POST /chats/list
 */

import { Router, Request, Response } from "express";
import { and, eq, or, desc, sql, inArray, isNull } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { users } from "../db/users-schema.js";
import { devices } from "../db/devices-schema.js";
import { pendingMessages } from "../db/pending-messages-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";

const router: Router = Router();

router.use(requireAuth);

router.post(
  "/list",
  rateLimit({
    maxRequests: 30,
    windowMs: 60_000,
    keyFn: (req) => `chats-list:${req.res?.locals.auth?.sub ?? req.ip ?? "unknown"}`,
  }),
  async (req: Request, res: Response) => {
    const authUserId = res.locals.auth!.sub;
    // authDeviceId available if needed for future use
    // const authDeviceId = res.locals.auth!.deviceId;

    try {
      const db = getDb();

      // Get all web device IDs for this user
      const userDevices = await db
        .select({ id: devices.id })
        .from(devices)
        .where(and(eq(devices.userId, authUserId), eq(devices.deviceType, "web")));

      const deviceIds = userDevices.map((d) => d.id);
      if (deviceIds.length === 0) {
        res.json({ conversations: [] });
        return;
      }

      // Recent interactions with sender's userId via devices join
      const recentInteractions = await db
        .select({
          senderDeviceId: pendingMessages.senderDeviceId,
          senderUserId: devices.userId,  // <-- correct: devices.userId
          recipientDeviceId: pendingMessages.recipientDeviceId,
          recipientUserId: pendingMessages.recipientUserId,
          createdAt: pendingMessages.createdAt,
          deliveredAt: pendingMessages.deliveredAt,
        })
        .from(pendingMessages)
        .leftJoin(devices, eq(devices.id, pendingMessages.senderDeviceId))
        .where(
          and(
            or(
              inArray(pendingMessages.senderDeviceId, deviceIds),
              inArray(pendingMessages.recipientDeviceId, deviceIds),
            ),
            // B5/B6: the web list is 1:1 only. Group fan-out rows carry
            // recipient_group_id and must not surface as direct conversations.
            isNull(pendingMessages.recipientGroupId),
          ),
        )
        .orderBy(desc(pendingMessages.createdAt))
        .limit(100);

      // Extract the other userId for each conversation
      const conversationUserIds = new Set<string>();
      for (const row of recentInteractions) {
        const senderUserId = row.senderUserId;
        if (!senderUserId) continue;
        const otherUserId = senderUserId === authUserId
          ? row.recipientUserId
          : senderUserId;
        if (otherUserId) conversationUserIds.add(otherUserId);
      }

      if (conversationUserIds.size === 0) {
        res.json({ conversations: [] });
        return;
      }

      // Fetch profiles for conversation partners
      const profiles = await db
        .select({
          id: users.id,
          name: users.name,
          photo: users.photo,
          about: users.about,
        })
        .from(users)
        .where(inArray(users.id, Array.from(conversationUserIds)));

      const profileMap = new Map(profiles.map((p) => [p.id, p]));

      // Build conversation list
      const conversations = await Promise.all(
        Array.from(conversationUserIds).map(async (partnerId) => {
          const profile = profileMap.get(partnerId);
          if (!profile) return null;

          const lastMsg = recentInteractions.find(
            (r) => {
              const senderUserId = r.senderUserId;
              return (senderUserId === authUserId && r.recipientUserId === partnerId) ||
                     (r.recipientUserId === authUserId && senderUserId === partnerId);
            },
          );

          // Unread count: need to join pendingMessages with devices to get sender's userId
          const unreadResult = await db
            .select({ count: sql<number>`count(*)` })
            .from(pendingMessages)
            .leftJoin(devices, eq(devices.id, pendingMessages.senderDeviceId))
            .where(
              and(
                eq(pendingMessages.recipientUserId, authUserId),
                eq(devices.userId, partnerId),
                // Only this browser's queue rows: counting the phone's rows
                // would show unread badges for messages Web cannot fetch.
                inArray(pendingMessages.recipientDeviceId, deviceIds),
                isNull(pendingMessages.recipientGroupId),
                sql`${pendingMessages.deliveredAt} IS NULL`,
              ),
            );

          return {
            userId: partnerId,
            name: profile.name,
            photo: profile.photo ?? undefined,
            about: profile.about ?? undefined,
            lastMessageAt: lastMsg?.createdAt.toISOString() ?? new Date().toISOString(),
            unreadCount: Number(unreadResult[0]?.count ?? 0),
          };
        }),
      );

      res.json({
        conversations: conversations
          .filter((c): c is NonNullable<typeof c> => c !== null)
          .sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime()),
      });
    } catch (err) {
      console.error("POST /chats/list error", err);
      res.status(500).json({ error: "CHATS_LIST_FAILED" });
    }
  },
);

export default router;