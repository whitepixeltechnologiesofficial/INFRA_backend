/**
 * DB-2.4 — Reports routes.
 *
 * File a report against a phone number, list your own reports, and
 * get a single report with its bounded evidence snapshot.
 *
 * Reports are keyed by phone_hash (never the raw phone number / userId)
 * so they survive account delete-and-recreate. The bounded evidence
 * snapshot (last 20 messages OR last 7 days, whichever smaller) is
 * enforced in the DB by triggers from migration 005.
 */

import { Router, type Request, type Response } from "express";
import { eq, desc } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { reportReasonCategory, reports } from "../db/reports-schema.js";
import { groupMembers } from "../db/groups-schema.js";
import { LIMITS, hitDurable, tooMany } from "../services/limits.js";
import { reportEvidence } from "../db/report-evidence-schema.js";
import { users } from "../db/users-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { isValidE164 } from "../middleware/validation.js";
import { phoneHash } from "../utils/phone-hash.js";

// UUID validation regex
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const router: Router = Router();

router.use(requireAuth);

// Moderation-queue spam guard: bound how fast one user can file reports
// (previously unlimited → an attacker could flood the review backlog).
const fileReportLimit = rateLimit({
  maxRequests: 10,
  windowMs: 60_000,
  keyFn: (req) => `reports-file:${req.res?.locals.auth?.sub ?? req.ip ?? "unknown"}`,
  message: "Too many reports filed. Please wait.",
});

/** Resolve the authenticated user's phone hash from their user row. */
async function resolveSelfPhoneHash(authUserId: string): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ phoneNumber: users.phoneNumber })
    .from(users)
    .where(eq(users.id, authUserId))
    .limit(1);
  return row?.phoneNumber ? phoneHash(row.phoneNumber) : null;
}

// ──────────────────────────────────────────────────
// POST /reports/file
// Body: {
//   reportedPhone: "+1234567890",   // E.164 phone number of the offender
//   reason?: string,                // optional short summary
//   messages?: Array<{
//     content: string;
//     createdAt?: string;           // ISO timestamp of the message
//   }>
// }
// ──────────────────────────────────────────────────
router.post("/file", fileReportLimit, async (req: Request, res: Response) => {
  try {
    const authUserId = res.locals.auth!.sub;

    const { reportedPhone, reportedUserId, reportedGroupId, category, reason, messages } = req.body as {
      /** Exactly one of these three. */
      reportedPhone?: string;
      reportedUserId?: string;
      reportedGroupId?: string;
      /** PRD 19.5: the reason the user picked. */
      category?: string;
      /** Optional extra words, max 500 characters. */
      reason?: string;
      messages?: Array<{ content: string; createdAt?: string }>;
    };

    if (category !== undefined && !(reportReasonCategory.enumValues as readonly string[]).includes(category)) {
      res.status(400).json({ error: "INVALID_CATEGORY", allowed: reportReasonCategory.enumValues });
      return;
    }
    const target = [reportedPhone, reportedUserId, reportedGroupId].filter((v) => v !== undefined).length;
    if (target !== 1 || (reportedPhone !== undefined && !isValidE164(reportedPhone))) {
      res.status(400).json({ error: "reportedPhone (E.164) is required" });
      return;
    }
    if ((reportedUserId !== undefined && !UUID_RE.test(String(reportedUserId))) || (reportedGroupId !== undefined && !UUID_RE.test(String(reportedGroupId)))) {
      res.status(400).json({ error: "INVALID_TARGET" });
      return;
    }

    const db = getDb();
    if (await hitDurable("report", authUserId, LIMITS.reportPerHour, 3600)) {
      tooMany(res, "You can send 5 reports an hour. Please try again later.");
      return;
    }
    const selfHash = await resolveSelfPhoneHash(authUserId);
    if (!selfHash) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    // A group is answered for by its owner (or, without one, its longest-serving admin).
    let reportedHash: string | null = reportedPhone ? phoneHash(reportedPhone) : null;
    if (!reportedHash) {
      let userId = reportedUserId ?? null;
      if (reportedGroupId) {
        const members = await db
          .select({ userId: groupMembers.userId, role: groupMembers.role })
          .from(groupMembers)
          .where(eq(groupMembers.groupId, reportedGroupId))
          .orderBy(groupMembers.role, groupMembers.joinedAt);
        if (!members.some((m) => m.userId === authUserId)) {
          res.status(404).json({ error: "GROUP_NOT_FOUND" });
          return;
        }
        userId = members[0]!.userId;
      }
      reportedHash = await resolveSelfPhoneHash(userId!);
      if (!reportedHash) {
        res.status(404).json({ error: "REPORTED_USER_NOT_FOUND" });
        return;
      }
    }
    if (reportedHash === selfHash && !reportedGroupId) {
      res.status(400).json({ error: "CANNOT_REPORT_SELF" });
      return;
    }

    // Create the report, then attach evidence rows (if any).
    const reportId = await db.transaction(async (tx) => {
      const [report] = await tx
        .insert(reports)
        .values({
          reporterPhoneHash: selfHash,
          reportedPhoneHash: reportedHash!,
          reportedGroupId: reportedGroupId ?? null,
          reasonCategory: (category ?? "other") as (typeof reportReasonCategory.enumValues)[number],
          reasonDetail: typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 500) : null,
          status: "pending",
          // Evidence purge rule S15.4: expires 30 days after submission
          // (created_at defaults to now at insert). DB trigger
          // tg_reports_evidence_expiry recomputes it for SQL-level inserts.
          evidenceExpiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        })
        .returning({ id: reports.id });

      if (!report) throw new Error("REPORT_CREATE_FAILED");

      if (messages && Array.isArray(messages) && messages.length > 0) {
  const now = new Date();
  const sevenDaysAgo = new Date(
    now.getTime() - 7 * 24 * 60 * 60 * 1000
  );

  // Keep only valid messages from the last 7 days,
  // then keep the newest 20 messages.
  const bounded = messages
    .map((m) => ({
      ...m,
      parsedCreatedAt: m.createdAt ? new Date(m.createdAt) : now,
    }))
    .filter(
      (m) =>
        !Number.isNaN(m.parsedCreatedAt.getTime()) &&
        m.parsedCreatedAt >= sevenDaysAgo
    )
    .sort(
      (a, b) =>
        b.parsedCreatedAt.getTime() - a.parsedCreatedAt.getTime()
    )
    .slice(0, 20);

  for (const m of bounded) {
    const content =
      typeof m.content === "string" ? m.content.slice(0, 5000) : "";

    if (!content) continue;

    await tx.insert(reportEvidence).values({
      reportId: report.id,
      messageContent: content,
      messageCreatedAt: m.parsedCreatedAt,
      capturedAt: now,
    });
  }
}
      return report.id;
    });

    res.json({ success: true, reportId });
  } catch (err) {
    console.error("POST /reports/file error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// POST /reports/list
// Returns all reports filed by the authenticated user.
// ──────────────────────────────────────────────────
router.post("/list", async (_req: Request, res: Response) => {
  try {
    const authUserId = res.locals.auth!.sub;
    const db = getDb();
    const selfHash = await resolveSelfPhoneHash(authUserId);
    if (!selfHash) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const rows = await db
      .select({
        id: reports.id,
        reportedPhoneHash: reports.reportedPhoneHash,
        status: reports.status,
        createdAt: reports.createdAt,
        reviewedAt: reports.reviewedAt,
        actionedAt: reports.actionedAt,
      })
      .from(reports)
      .where(eq(reports.reporterPhoneHash, selfHash))
      .orderBy(desc(reports.createdAt));

    res.json({ reports: rows });

  } catch {

    console.error("POST /reports/list error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// POST /reports/get
// Body: { reportId: string }
// Returns the report + its bounded evidence snapshot.
// ──────────────────────────────────────────────────
router.post("/get", async (req: Request, res: Response) => {
  try {
    const authUserId = res.locals.auth!.sub;
    const { reportId } = req.body as { reportId?: string };

    if (typeof reportId !== "string") {
      res.status(400).json({ error: "reportId is required" });
      return;
    }

    // S4-A3 fix: a malformed id made Postgres throw (uuid cast) -> 500.
    if (!UUID_RE.test(reportId)) {
      res.status(400).json({ error: "reportId must be a UUID" });
      return;
    }

    const db = getDb();
    const selfHash = await resolveSelfPhoneHash(authUserId);
    if (!selfHash) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const [report] = await db
      .select()
      .from(reports)
      .where(eq(reports.id, reportId))
      .limit(1);

    // Only the reporter can read their own report.
    if (!report || report.reporterPhoneHash !== selfHash) {
      res.status(404).json({ error: "Report not found" });
      return;
    }

    // Evidence rows are one-per-message; the bounded jsonb snapshot is
    // on the reports row itself (populated by DB triggers).
    res.json({
      id: report.id,
      reportedPhoneHash: report.reportedPhoneHash,
      status: report.status,
      createdAt: report.createdAt,
      reviewedAt: report.reviewedAt,
      actionedAt: report.actionedAt,
      decryptedMessageSnapshot: report.decryptedMessageSnapshot,
    });

  } catch {

    console.error("POST /reports/get error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
