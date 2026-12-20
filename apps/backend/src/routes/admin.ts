/**
 * DB-2.5 — Dashboard admin authentication.
 *
 * POST /admin/login  — email + password against dashboard_admins
 *                      (bcrypt verify), returns a short-lived admin
 *                      token used for /moderation/* calls.
 *
 * Tokens are minted with `adm: "admin"` and no deviceId/sid claims
 * (see issueAdminToken) so end-user tokens are never confused with
 * admin tokens.
 *
 * S4-B8 — mounted at /api/v1/admin, and:
 *   GET /admin/reports — read-only reports list for the Admin Dashboard
 *                        (hidden route /console in the web app).
 *   MANDATORY EXTRA REVIEW (project rule): dashboard auth and moderation.
 */

import { Router, type Request, type Response } from "express";
import { desc, eq, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { getDb } from "../db/index.js";
import { dashboardAdmins } from "../db/dashboard-admins-schema.js";
import { reports } from "../db/reports-schema.js";
import { issueAdminToken, verifyAdminSession } from "../auth/jwt.js";
import { rateLimit } from "../middleware/rate-limit.js";

const router: Router = Router();

// S4-B8: compared against when the email is unknown, so "no such admin" and
// "wrong password" take the same time (no email probing by timing).
const DUMMY_HASH = bcrypt.hashSync("sealine-no-such-admin", 12);

// ──────────────────────────────────────────────────
// POST /admin/login
// Body: { email: string, password: string }
// 200 -> { success: true, adminId, role, email, token, expiresIn }
// 400 -> { error: "email and password are required" }
// 401 -> { error: "INVALID_CREDENTIALS" }
// 429 -> { error: "RATE_LIMITED" }
// 500 -> { error: "Internal server error" }
//
// Mounted at /api/v1/admin since S4-B8 (see app.ts). The rate limit below
// is attached to the handler, not to the mount point, so unlimited online
// password guessing against dashboard_admins is never reachable.
//
// Two limits, because either alone is insufficient — an IP cap alone does not
// stop a distributed or botnet sweep, and an email cap alone lets one caller
// spray many addresses. bcrypt-12 makes each guess expensive, which is the
// other half of the defence.
// ──────────────────────────────────────────────────
const adminLoginIpLimit = rateLimit({
  maxRequests: 10,
  windowMs: 15 * 60_000,
  keyFn: (req) => `admin-login:ip:${req.ip ?? req.socket.remoteAddress ?? "unknown"}`,
  message: "Too many admin login attempts from this network. Try again later.",
});

const adminLoginEmailLimit = rateLimit({
  maxRequests: 5,
  windowMs: 15 * 60_000,
  keyFn: (req) => {
    const email = (req.body as { email?: unknown } | null)?.email;
    return typeof email === "string" && email
      ? `admin-login:email:${email.toLowerCase().trim()}`
      : "admin-login:email:unknown";
  },
  message: "Too many admin login attempts for this account. Try again later.",
});

router.post(
  "/login",
  adminLoginIpLimit,
  adminLoginEmailLimit,
  async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (typeof email !== "string" || !email || typeof password !== "string" || !password) {
      res.status(400).json({ error: "email and password are required" });
      return;
    }

    const db = getDb();
    // Note: email is compared with dates_ci normalization lower() — admin
    // emails are stored lowercase; keep the match case-insensitive.
    const [admin] = await db
      .select({
        id: dashboardAdmins.id,
        email: dashboardAdmins.email,
        role: dashboardAdmins.role,
        passwordHash: dashboardAdmins.passwordHash,
        tokenVersion: dashboardAdmins.tokenVersion,
      })
      .from(dashboardAdmins)
      .where(eq(dashboardAdmins.email, email.toLowerCase().trim()))
      .limit(1);

    if (!admin) {
      await bcrypt.compare(password, DUMMY_HASH);
      res.status(401).json({ error: "INVALID_CREDENTIALS" });
      return;
    }

    const ok = await bcrypt.compare(password, admin.passwordHash);
    if (!ok) {
      res.status(401).json({ error: "INVALID_CREDENTIALS" });
      return;
    }

    const token = await issueAdminToken(admin.id, "8h", admin.tokenVersion);

    res.json({
      success: true,
      adminId: admin.id,
      email: admin.email,
      role: admin.role,
      token,
      expiresIn: "8h",
    });
  } catch (err) {
    console.error("POST /admin/login error", err);
    res.status(500).json({ error: "Internal server error" });
  }
  },
);

// ──────────────────────────────────────────────────
// GET /admin/me
// Auth: Bearer admin token
// 200 -> { adminId, role, email }
// 401 -> { error: "MISSING_ADMIN_TOKEN" | "INVALID_ADMIN_TOKEN" }
// 404 -> { error: "ADMIN_NOT_FOUND" }
// ──────────────────────────────────────────────────
router.get("/me", async (req: Request, res: Response) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "MISSING_ADMIN_TOKEN" });
    return;
  }

  try {
    const { adminId } = await verifyAdminSession(header.slice(7));
    const db = getDb();
    const [admin] = await db
      .select({ id: dashboardAdmins.id, email: dashboardAdmins.email, role: dashboardAdmins.role })
      .from(dashboardAdmins)
      .where(eq(dashboardAdmins.id, adminId))
      .limit(1);

    if (!admin) {
      res.status(404).json({ error: "ADMIN_NOT_FOUND" });
      return;
    }

    res.json({ success: true, adminId: admin.id, email: admin.email, role: admin.role });
  } catch {
    res.status(401).json({ error: "INVALID_ADMIN_TOKEN" });
  }
});

// ──────────────────────────────────────────────────
// POST /admin/logout
// Auth: Bearer admin token
// 200 -> { success: true }
// 401 -> { error: "MISSING_ADMIN_TOKEN" | "INVALID_ADMIN_TOKEN" }
//
// Sign-out must revoke the token on the server. Incrementing token_version
// invalidates every admin token minted before this call, not just the one
// held by the browser that signed out.
// ──────────────────────────────────────────────────
router.post("/logout", async (req: Request, res: Response) => {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "MISSING_ADMIN_TOKEN" });
    return;
  }

  let adminId: string;
  try {
    ({ adminId } = await verifyAdminSession(header.slice(7)));
  } catch {
    res.status(401).json({ error: "INVALID_ADMIN_TOKEN" });
    return;
  }

  try {
    await getDb()
      .update(dashboardAdmins)
      .set({
        tokenVersion: sql`${dashboardAdmins.tokenVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(dashboardAdmins.id, adminId));
    res.json({ success: true });
  } catch {
    console.error("POST /admin/logout error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// S4-B8 — everything below needs a dashboard admin token whose admin
// still exists AND whose token version matches (sign-out revokes it at once).
// ──────────────────────────────────────────────────
async function requireDashboardAdmin(req: Request, res: Response, next: () => void): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "MISSING_ADMIN_TOKEN" });
    return;
  }
  try {
    await verifyAdminSession(header.slice(7));
    next();
  } catch {
    res.status(401).json({ error: "INVALID_ADMIN_TOKEN" });
  }
}

export const REPORT_STATUSES = ["pending", "reviewed", "actioned", "dismissed"] as const;
type ReportStatus = (typeof REPORT_STATUSES)[number];

/** ?status=&limit=&offset= -> safe values (limit 1..100, default 50). */
export function parseReportsQuery(q: Record<string, unknown>): {
  status: ReportStatus | null;
  limit: number;
  offset: number;
} {
  const status =
    typeof q.status === "string" && (REPORT_STATUSES as readonly string[]).includes(q.status)
      ? (q.status as ReportStatus)
      : null;
  const limitN = Number.parseInt(String(q.limit ?? ""), 10);
  const offsetN = Number.parseInt(String(q.offset ?? ""), 10);
  return {
    status,
    limit: Number.isFinite(limitN) ? Math.min(Math.max(limitN, 1), 100) : 50,
    offset: Number.isFinite(offsetN) ? Math.max(offsetN, 0) : 0,
  };
}

// ──────────────────────────────────────────────────
// GET /admin/reports?status=pending&limit=50&offset=0
// Auth: Bearer admin token
// 200 -> { reports: [...], hasMore: boolean }
// Read-only list. No evidence, no message content, no phone numbers
// (reports are keyed by phone hash). Newest first.
// ──────────────────────────────────────────────────
router.get("/reports", requireDashboardAdmin, async (req: Request, res: Response) => {
  try {
    const { status, limit, offset } = parseReportsQuery(req.query as Record<string, unknown>);
    const rows = await getDb()
      .select({
        id: reports.id,
        reportedPhoneHash: reports.reportedPhoneHash,
        reportedGroupId: reports.reportedGroupId,
        reasonCategory: reports.reasonCategory,
        status: reports.status,
        createdAt: reports.createdAt,
        evidenceExpiresAt: reports.evidenceExpiresAt,
        reviewedAt: reports.reviewedAt,
        actionedAt: reports.actionedAt,
      })
      .from(reports)
      .where(status ? eq(reports.status, status) : undefined)
      .orderBy(desc(reports.createdAt))
      .limit(limit + 1)
      .offset(offset);
    res.json({ reports: rows.slice(0, limit), hasMore: rows.length > limit });
  } catch {
    console.error("GET /admin/reports error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;