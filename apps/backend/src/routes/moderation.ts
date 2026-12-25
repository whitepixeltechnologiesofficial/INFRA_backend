/**
 * DB-2.5 — Moderation routes.
 *
 * Dashboard-admin moderation of reported users. Each action
 * (warn / restrict / ban / dismiss) calls the transaction-safe
 * PostgreSQL function public.moderate_report() which updates the
 * report AND writes an audit_log row in the same transaction.
 *
 * Access control: only dashboard admins (auth token contains an
 * `adm: "admin"` claim, see issueAdminToken/verifyAdminToken) can
 * call these endpoints. End-user tokens are rejected.
 */

import { Router, type Request, type Response } from "express";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { contactHashes } from "../db/contact-hashes-schema.js";
import { reports } from "../db/reports-schema.js";
import { endDevices, kick } from "../services/accounts.js";
import { dashboardAdmin, requireDashboardAdmin } from "../services/dashboard-auth.js";
import { notifyAccountStatus } from "../ws/socket-registry.js";

const router: Router = Router();

// Every route needs a signed-in dashboard admin (services/dashboard-auth.ts).
router.use(requireDashboardAdmin);

// UUID validation regex
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validate the request shape. actor is always the authenticated admin token. */
function parsePayload(body: unknown): { ok: true; reportId: string } | { ok: false; error: string } {
  const b = body as { reportId?: string };
  if (typeof b !== "object" || b === null) {
    return { ok: false, error: "Invalid request body" };
  }
  if (typeof b.reportId !== "string" || !b.reportId) {
    return { ok: false, error: "reportId is required" };
  }
  // S4-A3 fix: a malformed id made Postgres throw (uuid cast) -> 500.
  if (!UUID_RE.test(b.reportId)) {
    return { ok: false, error: "reportId must be a UUID" };
  }
  return { ok: true, reportId: b.reportId };
}

type Action = "warn" | "restrict" | "ban" | "dismiss" | "reinstate";

async function runModeration(action: Action, req: Request, res: Response): Promise<void> {
  try {
    const parsed = parsePayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    // Who acts comes from the verified token, never from the request.
    const admin = dashboardAdmin(res);
    const db = getDb();

    // Test accounts live in their own tables and never touch a real account (TAD 16.3).
    if (admin.isTestAccount) {
      const found = await db.execute(sql`SELECT 1 FROM test.test_reports WHERE id = ${parsed.reportId}::uuid`);
      if (found.rows.length === 0) {
        res.status(404).json({ error: "REPORT_NOT_FOUND" });
        return;
      }
      await db.execute(sql`SELECT test.moderate_test_report(${parsed.reportId}::uuid, ${action}::public.audit_action)`);
      res.json({ success: true, action, reportId: parsed.reportId, test: true });
      return;
    }

    const [report] = await db
      .select({ id: reports.id, hash: reports.reportedPhoneHash })
      .from(reports)
      .where(eq(reports.id, parsed.reportId))
      .limit(1);
    if (!report) {
      res.status(404).json({ error: "REPORT_NOT_FOUND" });
      return;
    }

    // One transaction: the report, the account and the audit log (migration 030).
    await db.execute(
      sql`SELECT public.moderate_report(${parsed.reportId}::uuid, ${admin.id}::uuid, ${action}::public.audit_action)`,
    );

    const [account] = await db
      .select({ userId: contactHashes.userId })
      .from(contactHashes)
      .where(eq(contactHashes.phoneHash, report.hash))
      .limit(1);
    if (account && action === "ban") {
      // TAD 15.3: every device is signed out now; new logins are refused.
      const ended = await db.transaction((tx) => endDevices(tx, account.userId, {}));
      kick(account.userId, ended);
    } else if (account && (action === "warn" || action === "restrict" || action === "reinstate")) {
      // Connected apps show the notice at once; others see it on their next start (/account/get).
      notifyAccountStatus(account.userId);
    }
    res.json({ success: true, action, reportId: parsed.reportId, accountFound: !!account });
  } catch (err) {
    console.error(`POST /moderation/${action} error`, err instanceof Error ? err.message : "unknown");
    res.status(500).json({ error: "Internal server error" });
  }
}

// ──────────────────────────────────────────────────
// POST /moderation/warn
// ──────────────────────────────────────────────────
router.post("/warn", (req: Request, res: Response) => runModeration("warn", req, res));

// ──────────────────────────────────────────────────
// POST /moderation/restrict
// ──────────────────────────────────────────────────
router.post("/restrict", (req: Request, res: Response) => runModeration("restrict", req, res));

// ──────────────────────────────────────────────────
// POST /moderation/ban
// ──────────────────────────────────────────────────
router.post("/ban", (req: Request, res: Response) => runModeration("ban", req, res));

// ──────────────────────────────────────────────────
// POST /moderation/dismiss
// ──────────────────────────────────────────────────
router.post("/dismiss", (req: Request, res: Response) => runModeration("dismiss", req, res));

// ──────────────────────────────────────────────────
// POST /moderation/reinstate — undo a warning, restriction or ban (TAD 15.3)
// ──────────────────────────────────────────────────
router.post("/reinstate", (req: Request, res: Response) => runModeration("reinstate", req, res));

export default router;
