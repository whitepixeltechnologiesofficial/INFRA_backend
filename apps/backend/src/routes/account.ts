/**
 * Account and settings (PRD 5.14, 20, 25, 26). All POST, all need a login.
 *   /account/get              everything Settings shows
 *   /account/settings         { presenceVisible?, notificationsEnabled? }
 *   /account/mute             { userId | groupId, muted }
 *   /account/logout           this device only (the other one stays logged in)
 *   /account/unlink-web       the phone ends the linked browser
 *   /account/delete           { confirm: "DELETE" }   phone only (PRD 5.18)
 *   /account/number/start     { phoneNumber }   new number, reverse SMS again   phone only
 *   /account/number/check     { verificationId, pollToken }
 *   /account/people           { userIds }  names, photos, about of people I chat with
 */
import { randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { CURRENT_LEGAL_VERSION, recordLegalAcceptance } from "../auth/index.js";
import { getDb } from "../db/index.js";
import { chatMutes } from "../db/chat-mutes-schema.js";
import { devices } from "../db/devices-schema.js";
import { groupMembers } from "../db/groups-schema.js";
import { phoneReuseCooldowns } from "../db/phone-reuse-cooldowns-schema.js";
import { phoneVerifications } from "../db/phone-verifications-schema.js";
import { users } from "../db/users-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { deleteAccount, endDevices, kick, moveNumber } from "../services/accounts.js";
import { phoneHash } from "../utils/phone-hash.js";
import { normalizePhoneNumber } from "../utils/phone-normalize.js";
import {
  VERIFY_MAX_MISMATCHES, VERIFY_RESEND_COOLDOWN_MS, VERIFY_TTL_MS, buildVerifySmsText, generatePollToken,
  generateVerifyCode, hashPollToken, hashVerifyCode, hexEqual, verifyCodeSecret,
} from "../verification/reverse-sms.js";
import { presenceChanged } from "../ws/presence.js";
import { Refuse, isUuid, route, uuidList } from "./helpers.js";

const router: Router = Router();
router.use(requireAuth);
const perUser = (name: string, max: number, windowMs = 60_000) =>
  rateLimit({ maxRequests: max, windowMs, keyFn: (req) => `${name}:${req.res?.locals.auth?.sub ?? req.ip}` });

/** Account creation, deletion and number changes are for the phone only (PRD 5.18). */
async function phoneOnly(res: Response): Promise<void> {
  const { sub, deviceId } = res.locals.auth!;
  const [d] = await getDb()
    .select({ type: devices.deviceType })
    .from(devices)
    .where(and(eq(devices.id, deviceId), eq(devices.userId, sub), isNull(devices.revokedAt)))
    .limit(1);
  if (d?.type !== "phone") throw new Refuse(403, "PHONE_ONLY");
}

router.post(
  "/get",
  route("POST /account/get", async (_req, res) => {
    const { sub, deviceId } = res.locals.auth!;
    const db = getDb();
    const [u] = await db.select().from(users).where(eq(users.id, sub)).limit(1);
    if (!u) throw new Refuse(404, "User not found");
    const [live, mutes] = await Promise.all([
      db
        .select({ id: devices.id, type: devices.deviceType, linkedAt: devices.linkedAt, lastSeenAt: devices.lastSeenAt })
        .from(devices)
        .where(and(eq(devices.userId, sub), isNull(devices.revokedAt))),
      db.select({ userId: chatMutes.mutedUserId, groupId: chatMutes.groupId }).from(chatMutes).where(eq(chatMutes.userId, sub)),
    ]);
    res.json({
      userId: u.id,
      phoneNumber: u.phoneNumber,
      name: u.name,
      about: u.about ?? "",
      photo: u.photo,
      presenceVisible: u.presenceVisible,
      notificationsEnabled: u.globalNotificationsEnabled,
      accountStatus: u.accountStatus,
      devices: live.map((d) => ({ ...d, current: d.id === deviceId })),
      mutedUserIds: mutes.flatMap((m) => (m.userId ? [m.userId] : [])),
      mutedGroupIds: mutes.flatMap((m) => (m.groupId ? [m.groupId] : [])),
    });
  }),
);

router.post(
  "/settings",
  route("POST /account/settings", async (req, res) => {
    const b = req.body as { presenceVisible?: unknown; notificationsEnabled?: unknown };
    const set: { presenceVisible?: boolean; globalNotificationsEnabled?: boolean } = {};
    if (typeof b.presenceVisible === "boolean") set.presenceVisible = b.presenceVisible;
    if (typeof b.notificationsEnabled === "boolean") set.globalNotificationsEnabled = b.notificationsEnabled;
    if (Object.keys(set).length === 0) throw new Refuse(400, "NOTHING_TO_CHANGE");
    await getDb().update(users).set(set).where(eq(users.id, res.locals.auth!.sub));
    if (set.presenceVisible !== undefined) await presenceChanged(res.locals.auth!.sub);
    res.json({ success: true });
  }),
);

router.post(
  "/mute",
  route("POST /account/mute", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { userId, groupId, muted } = req.body as { userId?: unknown; groupId?: unknown; muted?: unknown };
    if (typeof muted !== "boolean" || isUuid(userId) === isUuid(groupId)) throw new Refuse(400, "INVALID_MUTE");
    const db = getDb();
    const which = isUuid(groupId) ? eq(chatMutes.groupId, groupId) : eq(chatMutes.mutedUserId, userId as string);
    await db.transaction(async (tx) => {
      await tx.delete(chatMutes).where(and(eq(chatMutes.userId, me), which));
      if (!muted) return;
      if (isUuid(groupId)) {
        const [m] = await tx.select().from(groupMembers).where(and(eq(groupMembers.groupId, groupId), eq(groupMembers.userId, me))).limit(1);
        if (!m) throw new Refuse(404, "GROUP_NOT_FOUND");
        await tx.insert(chatMutes).values({ userId: me, groupId });
      } else {
        const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.id, userId as string)).limit(1);
        if (!u) throw new Refuse(404, "User not found");
        await tx.insert(chatMutes).values({ userId: me, mutedUserId: u.id });
      }
    });
    res.json({ success: true });
  }),
);

router.post(
  "/logout",
  route("POST /account/logout", async (_req, res) => {
    const { sub, deviceId } = res.locals.auth!;
    const ended = await getDb().transaction((tx) => endDevices(tx, sub, { onlyDeviceId: deviceId }));
    res.json({ success: true });
    kick(sub, ended);
  }),
);

router.post(
  "/unlink-web",
  route("POST /account/unlink-web", async (_req, res) => {
    await phoneOnly(res);
    const { sub, deviceId } = res.locals.auth!;
    const ended = await getDb().transaction((tx) => endDevices(tx, sub, { exceptDeviceId: deviceId }));
    kick(sub, ended);
    res.json({ success: true, unlinked: ended.length });
  }),
);

router.post(
  "/delete",
  perUser("account-delete", 5),
  route("POST /account/delete", async (req, res) => {
    if ((req.body as { confirm?: unknown }).confirm !== "DELETE") throw new Refuse(400, "TYPE_DELETE");
    await phoneOnly(res);
    const ok = await deleteAccount(res.locals.auth!.sub);
    if (!ok) throw new Refuse(404, "User not found");
    res.json({ success: true });
  }),
);

// ── Change number (PRD 20.5 to 20.7): the same reverse-SMS proof, sent from the NEW SIM ──
router.post(
  "/number/start",
  perUser("number-start", 3),
  route("POST /account/number/start", async (req, res) => {
    await phoneOnly(res);
    const me = res.locals.auth!.sub;
    const raw = (req.body as { phoneNumber?: unknown }).phoneNumber;
    const phoneNumber = typeof raw === "string" ? normalizePhoneNumber(raw) : null;
    if (!phoneNumber) throw new Refuse(400, "INVALID_PHONE");
    const gateway = normalizePhoneNumber(process.env.SMS_GATEWAY_NUMBER?.trim() ?? "");
    if (!gateway) throw new Refuse(503, "VERIFICATION_UNAVAILABLE");
    const db = getDb();
    const [taken] = await db.select({ id: users.id }).from(users).where(eq(users.phoneNumber, phoneNumber)).limit(1);
    if (taken) throw new Refuse(409, taken.id === me ? "SAME_NUMBER" : "NUMBER_IN_USE");
    const [cool] = await db.select().from(phoneReuseCooldowns).where(eq(phoneReuseCooldowns.phoneHash, phoneHash(phoneNumber))).limit(1);
    if (cool && cool.cooldownUntil > new Date()) {
      throw new Refuse(403, "NUMBER_COOLDOWN", { secondsRemaining: Math.ceil((cool.cooldownUntil.getTime() - Date.now()) / 1000) });
    }
    const mine = and(eq(phoneVerifications.userId, me), eq(phoneVerifications.purpose, "change_number"));
    const [last] = await db.select().from(phoneVerifications).where(mine).limit(1);
    const now = Date.now();
    const waitMs = Math.max(
      last?.lockedUntil ? last.lockedUntil.getTime() - now : 0,
      last?.status === "pending" ? last.createdAt.getTime() + VERIFY_RESEND_COOLDOWN_MS - now : 0,
    );
    if (waitMs > 0) throw new Refuse(429, "RESEND_COOLDOWN_ACTIVE", { secondsRemaining: Math.ceil(waitMs / 1000) });

    const [device] = await db.select({ platform: devices.platform }).from(devices).where(eq(devices.id, res.locals.auth!.deviceId)).limit(1);
    const code = generateVerifyCode();
    const pollToken = generatePollToken();
    const id = randomUUID();
    await db.transaction(async (tx) => {
      await tx.delete(phoneVerifications).where(mine);
      await tx.insert(phoneVerifications).values({
        id, phoneNumber, purpose: "change_number", userId: me, status: "pending",
        codeHash: hashVerifyCode(code, verifyCodeSecret()),
        pollTokenHash: hashPollToken(pollToken),
        platform: device?.platform === "ios" ? "ios" : "android",
        createdAt: new Date(now), expiresAt: new Date(now + VERIFY_TTL_MS),
      });
    });
    res.json({ verificationId: id, pollToken, smsText: buildVerifySmsText(code), gatewayNumber: gateway, expiresInSeconds: VERIFY_TTL_MS / 1000 });
  }),
);

router.post(
  "/number/check",
  perUser("number-check", 60),
  route("POST /account/number/check", async (req, res) => {
    const me = res.locals.auth!.sub;
    const { verificationId, pollToken } = req.body as { verificationId?: unknown; pollToken?: unknown };
    if (!isUuid(verificationId) || typeof pollToken !== "string" || pollToken.length > 100) throw new Refuse(400, "INVALID_CHECK");
    const db = getDb();
    const [row] = await db.select().from(phoneVerifications).where(eq(phoneVerifications.id, verificationId)).limit(1);
    if (!row || row.purpose !== "change_number" || row.userId !== me || !hexEqual(row.pollTokenHash, hashPollToken(pollToken))) {
      throw new Refuse(404, "NO_ACTIVE_VERIFICATION");
    }
    const now = Date.now();
    if (row.status === "failed") {
      res.json({ status: "too_many_attempts", secondsRemaining: Math.max(0, Math.ceil(((row.lockedUntil?.getTime() ?? 0) - now) / 1000)) });
      return;
    }
    if (row.status === "expired" || (row.status === "pending" && now > row.expiresAt.getTime())) {
      res.json({ status: "expired" });
      return;
    }
    if (row.status === "pending") {
      res.json(row.mismatchCount > 0 ? { status: "wrong_number", attemptsRemaining: VERIFY_MAX_MISMATCHES - row.mismatchCount } : { status: "waiting" });
      return;
    }
    const moved = await db.transaction(async (tx) => {
      const gone = await tx.delete(phoneVerifications).where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "verified"))).returning();
      return gone.length === 0 ? "gone" : moveNumber(tx, me, row.phoneNumber);
    });
    if (moved === "in_use") throw new Refuse(409, "NUMBER_IN_USE");
    if (moved === "gone") throw new Refuse(404, "NO_ACTIVE_VERIFICATION");
    // The Terms were accepted with the old number; keep the record complete for the new one.
    await recordLegalAcceptance({ phoneNumber: row.phoneNumber, legalVersion: CURRENT_LEGAL_VERSION }).catch(() => undefined);
    res.json({ status: "success", phoneNumber: row.phoneNumber });
  }),
);

router.post(
  "/people",
  perUser("people", 60),
  route("POST /account/people", async (req, res) => {
    const ids = uuidList((req.body as { userIds?: unknown }).userIds, 100);
    if (!ids) throw new Refuse(400, "INVALID_USER_IDS");
    const rows = await getDb()
      .select({ userId: users.id, name: users.name, about: users.about, photo: users.photo, deletedAt: users.deletedAt })
      .from(users)
      .where(inArray(users.id, ids));
    res.json({ people: rows.map(({ deletedAt, ...p }) => ({ ...p, about: p.about ?? "", deleted: deletedAt !== null })) });
  }),
);

export default router;
