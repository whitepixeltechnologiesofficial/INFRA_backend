/**
 * BE-6.4 — Mobile contact sync.
 *
 * POST /onboarding/sync-contacts
 *
 * Uploads SHA-256 hashes of device contacts (E.164 normalized).
 * Called by mobile after profile setup or on login.
 * Replaces existing hashes for this user (full sync).
 */

import { Router, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { contactHashes } from "../db/contact-hashes-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { phoneHash } from "../utils/phone-hash.js";

const router: Router = Router();

router.use(requireAuth);

router.post(
  "/sync-contacts",
  rateLimit({
    maxRequests: 5,
    windowMs: 60_000,
    keyFn: (req) => `contact-sync:${req.res?.locals.auth?.sub ?? req.ip ?? "unknown"}`,
  }),
  async (req: Request, res: Response) => {
    const authUserId = res.locals.auth!.sub;
    const { contacts } = req.body as { contacts?: { phoneNumber: string; contactName: string }[] };

    if (!Array.isArray(contacts)) {
      res.status(400).json({ error: "contacts array required" });
      return;
    }
    if (contacts.length > 5000) {
      res.status(400).json({ error: "too many contacts (max 5000)" });
      return;
    }

    try {
      const db = getDb();

      // Hash each phone number using the shared phoneHash utility
      const hashes = contacts.map((c) => ({
        phoneHash: phoneHash(c.phoneNumber),
        contactName: c.contactName,
      }));

      // Delete existing hashes for this user
      await db
        .delete(contactHashes)
        .where(eq(contactHashes.userId, authUserId));

      // Insert new hashes using ON CONFLICT DO NOTHING
      // phone_hash is the primary key, so conflicts happen when another user
      // already synced the same contact. We skip those silently.
      let inserted = 0;
      for (const { phoneHash, contactName } of hashes) {
        const result = await db
          .insert(contactHashes)
          .values({ phoneHash, userId: authUserId, contactName })
          .onConflictDoNothing()
          .returning({ phoneHash: contactHashes.phoneHash });

        if (result.length > 0) inserted++;
      }

      res.json({ success: true, count: inserted });
    } catch (err) {
      console.error("POST /onboarding/sync-contacts error", err);
      res.status(500).json({ error: "CONTACT_SYNC_FAILED" });
    }
  },
);

export default router;