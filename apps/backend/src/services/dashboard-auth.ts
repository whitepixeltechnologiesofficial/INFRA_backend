/** Who is signed in to the Admin Dashboard. MANDATORY EXTRA REVIEW (project rule). */
import type { NextFunction, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { verifyAdminSession } from "../auth/jwt.js";
import { getDb } from "../db/index.js";
import { dashboardAdmins } from "../db/dashboard-admins-schema.js";

export type DashboardAdmin = { id: string; email: string; role: string; isTestAccount: boolean };

export async function requireDashboardAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "MISSING_ADMIN_TOKEN" });
    return;
  }
  try {
    const { adminId } = await verifyAdminSession(header.slice(7));
    const [a] = await getDb()
      .select({ id: dashboardAdmins.id, email: dashboardAdmins.email, role: dashboardAdmins.role, isTestAccount: dashboardAdmins.isTestAccount })
      .from(dashboardAdmins)
      .where(eq(dashboardAdmins.id, adminId))
      .limit(1);
    if (!a) throw new Error("gone");
    res.locals.admin = a;
    next();
  } catch {
    res.status(401).json({ error: "INVALID_ADMIN_TOKEN" });
  }
}

export const dashboardAdmin = (res: Response): DashboardAdmin => res.locals.admin as DashboardAdmin;

/** Only the Dashboard Owner manages the roster (PRD 28.3). */
export function requireOwner(_req: Request, res: Response, next: NextFunction): void {
  if (dashboardAdmin(res).role !== "owner") {
    res.status(403).json({ error: "OWNER_ONLY" });
    return;
  }
  next();
}
