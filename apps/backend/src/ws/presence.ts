/**
 * Online, last seen and typing (PRD 5.11, 16). Live events only; nothing is
 * stored except one "last active" time per account.
 *
 * App -> server
 *   active    { active: boolean }        the app is on screen / in the background
 *   watch     { userIds: string[] }      tell me about these people (replaces the last list, max 100)
 *   typing    { userId | groupId, on }
 * Server -> app
 *   presence  { userId, online, lastSeenAt }   both null = hidden
 *   typing    { userId, groupId?, on }
 *
 * Hidden in BOTH directions when either person switched it off or blocked the other.
 */
import type { Server, Socket } from "socket.io";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { devices } from "../db/devices-schema.js";
import { groupMembers } from "../db/groups-schema.js";
import { users } from "../db/users-schema.js";
import { hasBlockBetween } from "../routes/relay.js";
import { phoneHash } from "../utils/phone-hash.js";

const MAX_WATCH = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** userId -> sockets with the app on screen */
const active = new Map<string, Set<string>>();
let io: Server | null = null;
export function initPresence(server: Server): void {
  io = server;
}
const room = (userId: string) => `presence:${userId}`;
const isOnline = (userId: string): boolean => (active.get(userId)?.size ?? 0) > 0;

type Person = { id: string; visible: boolean; phone: string | null; lastActiveAt: Date | null };
async function people(ids: string[]): Promise<Map<string, Person>> {
  if (ids.length === 0) return new Map();
  const rows = await getDb()
    .select({ id: users.id, visible: users.presenceVisible, phone: users.phoneNumber, lastActiveAt: users.lastActiveAt })
    .from(users)
    .where(inArray(users.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}
async function visibleBetween(a: Person | undefined, b: Person | undefined): Promise<boolean> {
  if (!a?.visible || !b?.visible || !a.phone || !b.phone) return false;
  return !(await hasBlockBetween(phoneHash(a.phone), phoneHash(b.phone), getDb()));
}
const state = (p: Person, shown: boolean) => ({
  userId: p.id,
  online: shown ? isOnline(p.id) : null,
  lastSeenAt: shown && !isOnline(p.id) ? p.lastActiveAt?.toISOString() ?? null : null,
});

/** Send this person's state to everyone watching, each through their own privacy check. */
export async function presenceChanged(userId: string): Promise<void> {
  if (!io) return;
  const watchers = await io.in(room(userId)).fetchSockets();
  if (watchers.length === 0) return;
  const ids = [...new Set(watchers.map((s) => s.handshake.auth?.userId as string))];
  const all = await people([userId, ...ids]);
  const me = all.get(userId);
  if (!me) return;
  for (const s of watchers) {
    const w = all.get(s.handshake.auth?.userId as string);
    s.emit("presence", state(me, await visibleBetween(me, w)));
  }
}

async function setActive(socketId: string, userId: string, on: boolean): Promise<void> {
  const before = isOnline(userId);
  const set = active.get(userId) ?? new Set<string>();
  if (on) set.add(socketId);
  else set.delete(socketId);
  if (set.size > 0) active.set(userId, set);
  else active.delete(userId);
  if (before === isOnline(userId)) return;
  if (before) await getDb().update(users).set({ lastActiveAt: new Date() }).where(and(eq(users.id, userId), isNull(users.deletedAt)));
  await presenceChanged(userId);
}

export function attachPresence(socket: Socket, userId: string, deviceId: string): void {
  const safe = (p: Promise<void>) => void p.catch(() => console.error("[presence] failed"));
  let watching: string[] = [];
  let hits = 0;
  const reset = setInterval(() => (hits = 0), 10_000);
  /** 60 events in 10 seconds is far more than a person types. */
  const flood = () => ++hits > 60;

  socket.on("active", (d: { active?: unknown } | undefined) => {
    if (!flood()) safe(setActive(socket.id, userId, d?.active === true));
  });

  socket.on("watch", (d: { userIds?: unknown } | undefined) => {
    if (flood() || !Array.isArray(d?.userIds)) return;
    const ids = [...new Set((d.userIds as unknown[]).filter((x): x is string => typeof x === "string" && UUID_RE.test(x)))].slice(0, MAX_WATCH);
    for (const id of watching) if (!ids.includes(id)) void socket.leave(room(id));
    for (const id of ids) void socket.join(room(id));
    watching = ids;
    safe(
      (async () => {
        const all = await people([userId, ...ids]);
        for (const id of ids) {
          const p = all.get(id);
          if (p) socket.emit("presence", state(p, await visibleBetween(p, all.get(userId))));
        }
      })(),
    );
  });

  socket.on("typing", (d: { userId?: unknown; groupId?: unknown; on?: unknown } | undefined) => {
    if (flood() || !d) return;
    const on = d.on === true;
    safe(
      (async () => {
        const db = getDb();
        let to: string[] = [];
        if (typeof d.groupId === "string" && UUID_RE.test(d.groupId)) {
          const rows = await db.select({ id: groupMembers.userId }).from(groupMembers).where(eq(groupMembers.groupId, d.groupId));
          if (!rows.some((r) => r.id === userId)) return;
          to = rows.map((r) => r.id).filter((id) => id !== userId);
        } else if (typeof d.userId === "string" && UUID_RE.test(d.userId)) {
          const all = await people([userId, d.userId]);
          const [a, b] = [all.get(userId), all.get(d.userId)];
          if (!a?.phone || !b?.phone || (await hasBlockBetween(phoneHash(a.phone), phoneHash(b.phone), db))) return;
          to = [d.userId];
        }
        for (const id of to) io?.to(`user:${id}`).emit("typing", { userId, ...(d.groupId ? { groupId: d.groupId } : {}), on });
      })(),
    );
  });

  void socket.join(`user:${userId}`);
  safe(getDb().update(devices).set({ lastSeenAt: new Date() }).where(eq(devices.id, deviceId)).then(() => undefined));
  socket.on("disconnect", () => {
    clearInterval(reset);
    safe(setActive(socket.id, userId, false));
  });
}
