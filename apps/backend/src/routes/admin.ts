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
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import { APP_NAME } from "@wpt/shared";
import bcrypt from "bcryptjs";
import { getDb } from "../db/index.js";
import { dashboardAdmins } from "../db/dashboard-admins-schema.js";
import { dashboardAdmin, requireDashboardAdmin, requireOwner } from "../services/dashboard-auth.js";
import { sendMail } from "../services/mailer.js";
import { Refuse, isUuid, route } from "./helpers.js";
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

export const REPORT_CATEGORIES = ["spam", "harassment", "inappropriate_content", "other"] as const;

// ──────────────────────────────────────────────────
// GET /admin/reports?status=&category=&limit=50&offset=0
// 200 -> { reports: [...], hasMore, test }
// The queue (PRD 28.4, 28.5). No message content and no phone numbers here.
// A test account reads test.test_reports, everyone else public.reports. The
// server decides that from the account, never from the request (TAD 16.3).
// ──────────────────────────────────────────────────
router.get("/reports", requireDashboardAdmin, route("GET /admin/reports", async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const { status, limit, offset } = parseReportsQuery(q);
  const category = (REPORT_CATEGORIES as readonly unknown[]).includes(q.category) ? (q.category as string) : null;
  const test = dashboardAdmin(res).isTestAccount;
  const table = test ? sql`test.test_reports` : sql`public.reports`;
  const r = await getDb().execute(sql`
    SELECT id, reported_phone_hash AS "reportedPhoneHash", reported_group_id AS "reportedGroupId",
           reason_category AS "reasonCategory", status, created_at AS "createdAt",
           evidence_expires_at AS "evidenceExpiresAt", reviewed_at AS "reviewedAt", actioned_at AS "actionedAt"
      FROM ${table}
     WHERE (${status}::text IS NULL OR status::text = ${status}) AND (${category}::text IS NULL OR reason_category::text = ${category})
     ORDER BY created_at DESC, id LIMIT ${limit + 1} OFFSET ${offset}`);
  res.json({ reports: r.rows.slice(0, limit), hasMore: r.rows.length > limit, test });
}));

// ──────────────────────────────────────────────────
// GET /admin/reports/:id   one report with its evidence, history and the account's state (PRD 28.6)
// ──────────────────────────────────────────────────
router.get("/reports/:id", requireDashboardAdmin, route("GET /admin/reports/:id", async (req, res) => {
  const id = String(req.params.id);
  if (!isUuid(id)) throw new Refuse(400, "INVALID_REPORT_ID");
  const db = getDb();
  const test = dashboardAdmin(res).isTestAccount;
  const r = await db.execute(sql`
    SELECT id, reported_phone_hash AS "reportedPhoneHash", reported_group_id AS "reportedGroupId",
           reason_category AS "reasonCategory", reason_detail AS "reasonDetail", status, created_at AS "createdAt",
           evidence_expires_at AS "evidenceExpiresAt", reviewed_at AS "reviewedAt", actioned_at AS "actionedAt"
      FROM ${test ? sql`test.test_reports` : sql`public.reports`} WHERE id = ${id}::uuid`);
  const report = r.rows[0] as { reportedPhoneHash: string } | undefined;
  if (!report) throw new Refuse(404, "REPORT_NOT_FOUND");
  const evidence = await db.execute(sql`
    SELECT message_content AS content, message_created_at AS "createdAt"
      FROM ${test ? sql`test.test_report_evidence` : sql`public.report_evidence`}
     WHERE ${test ? sql`test_report_id` : sql`report_id`} = ${id}::uuid AND purged_at IS NULL
     ORDER BY message_created_at`);
  if (test) {
    res.json({ report, evidence: evidence.rows, history: [], account: null, otherReports: 0, test: true });
    return;
  }
  const history = await db.execute(sql`
    SELECT l.action, l.acted_at AS "actedAt", a.email AS "adminEmail"
      FROM audit_log l LEFT JOIN dashboard_admins a ON a.id = l.dashboard_admin_id
     WHERE l.report_id = ${id}::uuid ORDER BY l.acted_at`);
  const account = await db.execute(sql`
    SELECT u.account_status AS status, u.created_at AS "createdAt"
      FROM contact_hashes h JOIN users u ON u.id = h.user_id WHERE h.phone_hash = ${report.reportedPhoneHash}`);
  const others = await db.execute(sql`
    SELECT count(*)::int AS n FROM reports WHERE reported_phone_hash = ${report.reportedPhoneHash} AND id <> ${id}::uuid`);
  res.json({
    report, evidence: evidence.rows, history: history.rows,
    account: account.rows[0] ?? null, // null = the account was deleted; the report stays (PRD 27.7)
    otherReports: (others.rows[0] as { n: number }).n, test: false,
  });
}));

// ──────────────────────────────────────────────────
// GET /admin/audit   the last actions, newest first
// ──────────────────────────────────────────────────
router.get("/audit", requireDashboardAdmin, route("GET /admin/audit", async (_req, res) => {
  if (dashboardAdmin(res).isTestAccount) {
    res.json({ entries: [] });
    return;
  }
  const r = await getDb().execute(sql`
    SELECT l.id, l.action, l.acted_at AS "actedAt", l.report_id AS "reportId", a.email AS "adminEmail"
      FROM audit_log l LEFT JOIN dashboard_admins a ON a.id = l.dashboard_admin_id
     ORDER BY l.acted_at DESC LIMIT 200`);
  res.json({ entries: r.rows });
}));

// ──────────────────────────────────────────────────
// The roster: owner only (PRD 28.3)
// ──────────────────────────────────────────────────
const EMAIL_RE = /^[^\s@]{1,100}@[^\s@]{1,100}\.[^\s@]{2,40}$/;
const goodPassword = (p: unknown): p is string => typeof p === "string" && p.length >= 12 && p.length <= 72;

router.get("/admins", requireDashboardAdmin, requireOwner, route("GET /admin/admins", async (_req, res) => {
  const rows = await getDb()
    .select({ id: dashboardAdmins.id, email: dashboardAdmins.email, role: dashboardAdmins.role, isTestAccount: dashboardAdmins.isTestAccount, createdAt: dashboardAdmins.createdAt })
    .from(dashboardAdmins)
    .orderBy(dashboardAdmins.createdAt);
  res.json({ admins: rows });
}));

router.post("/admins/add", requireDashboardAdmin, requireOwner, route("POST /admin/admins/add", async (req, res) => {
  const { email, password, isTestAccount } = req.body as { email?: unknown; password?: unknown; isTestAccount?: unknown };
  if (typeof email !== "string" || !EMAIL_RE.test(email.trim())) throw new Refuse(400, "INVALID_EMAIL");
  if (!goodPassword(password)) throw new Refuse(400, "WEAK_PASSWORD");
  const [row] = await getDb()
    .insert(dashboardAdmins)
    .values({ email: email.trim().toLowerCase(), passwordHash: await bcrypt.hash(password, 12), role: "admin", isTestAccount: isTestAccount === true })
    .onConflictDoNothing()
    .returning({ id: dashboardAdmins.id });
  if (!row) throw new Refuse(409, "EMAIL_IN_USE");
  res.json({ success: true, id: row.id });
}));

router.post("/admins/remove", requireDashboardAdmin, requireOwner, route("POST /admin/admins/remove", async (req, res) => {
  const { id } = req.body as { id?: unknown };
  if (!isUuid(id)) throw new Refuse(400, "INVALID_ID");
  if (id === dashboardAdmin(res).id) throw new Refuse(403, "OWNER_PROTECTED");
  const gone = await getDb().delete(dashboardAdmins).where(and(eq(dashboardAdmins.id, id), ne(dashboardAdmins.role, "owner"))).returning();
  if (gone.length === 0) throw new Refuse(404, "ADMIN_NOT_FOUND");
  res.json({ success: true });
}));

/** The owner sets a new password for an admin (PRD 28.3a: admins cannot do it themselves). Ends their sessions. */
router.post("/admins/password", requireDashboardAdmin, requireOwner, route("POST /admin/admins/password", async (req, res) => {
  const { id, password } = req.body as { id?: unknown; password?: unknown };
  if (!isUuid(id)) throw new Refuse(400, "INVALID_ID");
  if (!goodPassword(password)) throw new Refuse(400, "WEAK_PASSWORD");
  const done = await getDb()
    .update(dashboardAdmins)
    .set({ passwordHash: await bcrypt.hash(password, 12), tokenVersion: sql`${dashboardAdmins.tokenVersion} + 1`, updatedAt: new Date() })
    .where(eq(dashboardAdmins.id, id))
    .returning({ id: dashboardAdmins.id });
  if (done.length === 0) throw new Refuse(404, "ADMIN_NOT_FOUND");
  res.json({ success: true });
}));

// ──────────────────────────────────────────────────
// Owner's own password reset by e-mail (TAD 7.4): one link, one use, 15 minutes.
// The answer is always the same, so it does not tell which address is the owner's.
// ──────────────────────────────────────────────────
const resetLimit = rateLimit({
  maxRequests: 5,
  windowMs: 15 * 60_000,
  keyFn: (req) => `admin-reset:${req.ip ?? "unknown"}`,
});
const sha256 = (v: string): string => createHash("sha256").update(v).digest("hex");

router.post("/reset/request", resetLimit, route("POST /admin/reset/request", async (req, res) => {
  const { email } = req.body as { email?: unknown };
  res.json({ success: true });
  const site = process.env.DASHBOARD_URL; // e.g. https://web.example.in/console
  if (typeof email !== "string" || !site) return;
  const token = randomBytes(32).toString("base64url");
  const [owner] = await getDb()
    .update(dashboardAdmins)
    .set({ ownerResetTokenHash: sha256(token), ownerResetTokenExpiresAt: new Date(Date.now() + 15 * 60_000) })
    .where(and(eq(dashboardAdmins.email, email.trim().toLowerCase()), eq(dashboardAdmins.role, "owner")))
    .returning({ email: dashboardAdmins.email });
  if (!owner) return;
  await sendMail({
    to: owner.email,
    subject: `${APP_NAME} dashboard: new password`,
    // After the #, so the token never reaches a server log.
    text: `Open this link within 15 minutes to choose a new password:\n\n${site}#reset=${token}\n\nIf you did not ask for this, ignore this e-mail. Your password stays the same.`,
  });
}));

router.post("/reset/confirm", resetLimit, route("POST /admin/reset/confirm", async (req, res) => {
  const { token, password } = req.body as { token?: unknown; password?: unknown };
  if (typeof token !== "string" || token.length < 40 || token.length > 60) throw new Refuse(400, "RESET_INVALID");
  if (!goodPassword(password)) throw new Refuse(400, "WEAK_PASSWORD");
  const passwordHash = await bcrypt.hash(password, 12);
  const done = await getDb()
    .update(dashboardAdmins)
    .set({
      passwordHash, ownerResetTokenHash: null, ownerResetTokenExpiresAt: null,
      tokenVersion: sql`${dashboardAdmins.tokenVersion} + 1`, updatedAt: new Date(),
    })
    .where(and(eq(dashboardAdmins.ownerResetTokenHash, sha256(token)), gt(dashboardAdmins.ownerResetTokenExpiresAt, new Date()), eq(dashboardAdmins.role, "owner")))
    .returning({ id: dashboardAdmins.id });
  if (done.length === 0) throw new Refuse(400, "RESET_INVALID");
  res.json({ success: true });
}));

export default router;
