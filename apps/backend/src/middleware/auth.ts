/**
 * JWT authentication middleware.
 *
 * Verifies the Bearer token, then checks that its session was not ended
 * (logged out, replaced by a new phone, banned). The answer is remembered for
 * a few seconds so a busy chat does not mean one extra query per call; ending
 * a session on this server forgets it at once (forgetSession).
 */

import type { Request, Response, NextFunction } from "express";
import { eq } from "drizzle-orm";
import { verifyAccessToken } from "../auth/jwt.js";
import type { AccessTokenPayload } from "../auth/types.js";
import { getDb } from "../db/index.js";
import { sessions } from "../db/sessions-schema.js";

declare global {
  namespace Express {
    interface Locals {
      auth?: AccessTokenPayload;
    }
  }
}

const LIVE_FOR_MS = 15_000;
const live = new Map<string, { userId: string; until: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [sid, e] of live) if (e.until < now) live.delete(sid);
}, 60_000).unref();

/** Every remembered session of this user must be checked again. */
export function forgetSessions(userId: string): void {
  for (const [sid, e] of live) if (e.userId === userId) live.delete(sid);
}

async function isLive(p: AccessTokenPayload): Promise<boolean> {
  const cached = live.get(p.sid);
  if (cached && cached.until > Date.now()) return true;
  const [row] = await getDb()
    .select({ revokedAt: sessions.revokedAt, userId: sessions.userId })
    .from(sessions)
    .where(eq(sessions.id, p.sid))
    .limit(1);
  if (!row || row.revokedAt !== null || row.userId !== p.sub) return false;
  live.set(p.sid, { userId: p.sub, until: Date.now() + LIVE_FOR_MS });
  return true;
}

/**
 * Require a valid access token of a live session. 401 otherwise.
 * On success, `res.locals.auth` holds `{ sub: userId, deviceId, sid }`.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "MISSING_TOKEN" });
    return;
  }
  const token = header.slice(7);
  if (!token) {
    res.status(401).json({ error: "EMPTY_TOKEN" });
    return;
  }

  let payload: AccessTokenPayload;
  try {
    payload = await verifyAccessToken(token);
  } catch {
    res.status(401).json({ error: "INVALID_TOKEN" });
    return;
  }
  try {
    if (!(await isLive(payload))) {
      res.status(401).json({ error: "SESSION_ENDED" });
      return;
    }
  } catch {
    res.status(503).json({ error: "TRY_AGAIN" });
    return;
  }
  res.locals.auth = payload;
  next();
}
