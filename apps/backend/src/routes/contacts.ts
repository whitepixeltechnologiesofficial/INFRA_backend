/**
 * BE-6.2 �?" Web contacts matching.
 *
 * POST /contacts/match
 *
 * Server-side contact discovery: the phone has already uploaded
 * its contact hashes (via onboarding). Web asks: "which of my
 * contacts are on Sealine?" No browser Contacts permission needed,
 * no invite flow (design lock).
 *
 * Request: { contactHashes: string[] } �?" SHA-256 hashes of
 * E.164 numbers (same format the phone sends during sync).
 *
 * Response: { matches: Array<{ phoneHash: string; userId: string; name: string; photo?: string; about?: string }> }
 */

import { Router, Request, Response } from "express";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { contactHashes } from "../db/contact-hashes-schema.js";
import { users } from "../db/users-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";

const router: Router = Router();

router.use(requireAuth);

router.post(
  "/match",
  rateLimit({
    maxRequests: 20,
    windowMs: 60_000,
    keyFn: (req) => `contacts-match:${req.res?.locals.auth?.sub ?? req.ip ?? "unknown"}`,
  }),
  async (req: Request, res: Response) => {
    const authUserId = res.locals.auth!.sub;
    const { contactHashes: hashes } = req.body as { contactHashes?: string[] };

    if (!Array.isArray(hashes) || hashes.length === 0) {
      res.status(400).json({ error: "contactHashes array required" });
      return;
    }
    if (hashes.length > 5000) {
      res.status(400).json({ error: "too many hashes (max 5000)" });
      return;
    }

    try {
      const db = getDb();

      // Find contact_hashes rows matching the provided hashes
      const matched = await db
        .select({
          phoneHash: contactHashes.phoneHash,
          userId: contactHashes.userId,
        })
        .from(contactHashes)
        .where(
          and(
            inArray(contactHashes.phoneHash, hashes),
            // Exclude self
            eq(contactHashes.userId, authUserId),
          ),
        );

      if (matched.length === 0) {
        res.json({ matches: [] });
        return;
      }

      // Get user profiles for matched contacts
      const userIds = [...new Set(matched.map((m) => m.userId))];
      const profiles = await db
        .select({
          id: users.id,
          name: users.name,
          photo: users.photo,
          about: users.about,
          phoneNumber: users.phoneNumber,
        })
        .from(users)
        .where(inArray(users.id, userIds));

      // Map userId -> profile
      const profileMap = new Map(profiles.map((p) => [p.id, p]));

      // Build response with only active users
      const matches = matched
        .map((m) => {
          const profile = profileMap.get(m.userId);
          if (!profile) return null;
          return {
            phoneHash: m.phoneHash,
            userId: m.userId,
            name: profile.name,
            photo: profile.photo ?? undefined,
            about: profile.about ?? undefined,
          };
        })
        .filter((m): m is NonNullable<typeof m> => m !== null);

      res.json({ matches });
    } catch (err) {
      console.error("POST /contacts/match error", err);
      res.status(500).json({ error: "CONTACTS_MATCH_FAILED" });
    }
  },
);

/**
 * GET /contacts/my-matches
 *
 * Returns all contacts the current user has synced (from contact_hashes table),
 * joined with user profiles for display in New Chat panel.
 * No localStorage needed - reads directly from DB.
 */
router.get(
  "/my-matches",
  rateLimit({
    maxRequests: 20,
    windowMs: 60_000,
    keyFn: (req) => `contacts-my-matches:${req.res?.locals.auth?.sub ?? req.ip ?? "unknown"}`,
  }),
  async (req: Request, res: Response) => {
    const authUserId = res.locals.auth!.sub;

    try {
      const db = getDb();

      // Get all contact hashes for this user (including contactName)
      const userHashes = await db
        .select({ phoneHash: contactHashes.phoneHash, userId: contactHashes.userId, contactName: contactHashes.contactName })
        .from(contactHashes)
        .where(eq(contactHashes.userId, authUserId));

      if (userHashes.length === 0) {
        res.json({ matches: [] });
        return;
      }

      // Get profiles for matched users
      const matchedUserIds = [...new Set(userHashes.map((h) => h.userId))];
      const profiles = await db
        .select({
          id: users.id,
          name: users.name,
          photo: users.photo,
          about: users.about,
          phoneNumber: users.phoneNumber,
        })
        .from(users)
        .where(inArray(users.id, matchedUserIds));

      const profileMap = new Map(profiles.map((p) => [p.id, p]));

      // Build matches - show ALL contacts with their individual names from phone's address book
      // Do NOT deduplicate by userId - each contact entry should be shown
      const matches = userHashes
        .map((h) => {
          const profile = profileMap.get(h.userId);
          if (!profile) return null;
          // Use contact's name from phone's address book
          const displayName = h.contactName || profile.name || profile.phoneNumber || "Unknown";
          return {
            phoneHash: h.phoneHash,
            userId: h.userId,
            name: displayName,
            photo: profile.photo ?? undefined,
            about: profile.about ?? undefined,
          };
        })
        .filter((m): m is NonNullable<typeof m> => m !== null);

      res.json({ matches });
    } catch (err) {
      console.error("GET /contacts/my-matches error", err);
      res.status(500).json({ error: "CONTACTS_MY_MATCHES_FAILED" });
    }
  },
);

export default router;