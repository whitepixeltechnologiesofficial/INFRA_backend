/**
 * S4-C8 — Push tokens (TAD §6.8, §10.1).
 *
 * POST /push/register    Body: { token: string, platform: "android" | "ios" | "web" }
 *   200 -> { ok: true }
 *   Saves THIS device's push token (one per device; the device comes from
 *   the access token, never from the body). A token that moved to a new
 *   device (reinstall) is taken away from the old device row.
 *
 * POST /push/unregister  Body: {}
 *   200 -> { ok: true }   Removes this device's token (log out).
 *
 * Sending pushes (FCM / APNs / Web Push, only to devices with no live socket,
 * TAD §10.3) is NOT built yet — see KNOWN_ISSUES.md.
 */

import { Router, type Request, type Response } from "express";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { pushTokens } from "../db/push-tokens-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";

const router: Router = Router();

router.use(requireAuth);

export const PLATFORMS = ["android", "ios", "web"] as const;
export type PushPlatform = (typeof PLATFORMS)[number];

/** Valid body -> { token, platform }, or null. Tokens are 1..4096 printable characters. */
export function parsePushBody(body: unknown): { token: string; platform: PushPlatform } | null {
  const b = body as { token?: unknown; platform?: unknown } | null;
  if (!b || typeof b.token !== "string" || typeof b.platform !== "string") return null;
  const token = b.token.trim();
  if (token.length === 0 || token.length > 4096 || !/^[\x21-\x7e]+$/.test(token)) return null;
  if (!(PLATFORMS as readonly string[]).includes(b.platform)) return null;
  return { token, platform: b.platform as PushPlatform };
}

const registerLimit = rateLimit({
  maxRequests: 10,
  windowMs: 60_000,
  keyFn: (req) => `push-register:${req.res?.locals.auth?.sub ?? req.ip ?? "unknown"}`,
});

router.post("/register", registerLimit, async (req: Request, res: Response) => {
  try {
    const deviceId = res.locals.auth!.deviceId;
    const parsed = parsePushBody(req.body);
    if (!parsed) {
      res.status(400).json({ error: "INVALID_PUSH_TOKEN", message: "token (string) and platform (android|ios|web) are required" });
      return;
    }
    const db = getDb();
    await db.transaction(async (tx) => {
      // The same token on another device row = the app was reinstalled.
      await tx.delete(pushTokens).where(and(eq(pushTokens.token, parsed.token), ne(pushTokens.deviceId, deviceId)));
      await tx
        .insert(pushTokens)
        .values({ deviceId, token: parsed.token, platform: parsed.platform })
        .onConflictDoUpdate({
          target: pushTokens.deviceId,
          set: { token: parsed.token, platform: parsed.platform, updatedAt: sql`now()` },
        });
    });
    res.json({ ok: true });
  } catch {
    console.error("POST /push/register error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/unregister", async (_req: Request, res: Response) => {
  try {
    await getDb().delete(pushTokens).where(eq(pushTokens.deviceId, res.locals.auth!.deviceId));
    res.json({ ok: true });
  } catch {
    console.error("POST /push/unregister error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
