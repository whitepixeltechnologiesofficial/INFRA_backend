/**
 * S4-B8 — Create (or reset the password of) one Admin Dashboard account.
 *
 * Usage (from the repo root; DATABASE_URL = the database the backend uses):
 *   PowerShell:
 *     $env:ADMIN_EMAIL="moderator@whitepixeltechnologies.in";
 *     $env:ADMIN_PASSWORD="<at least 12 characters>"
 *     pnpm --filter @wpt/backend exec tsx src/db/create-dashboard-admin.ts
 *
 * The password is stored only as a bcrypt hash. Never commit it, never put
 * it in a Planka card or a chat. Clear the variables afterwards:
 *   Remove-Item Env:ADMIN_PASSWORD
 */
import "dotenv/config"; // reads apps/backend/.env
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { getDb } from "./index.js";
import { dashboardAdmins } from "./dashboard-admins-schema.js";

async function main(): Promise<void> {
  const email = (process.env.ADMIN_EMAIL ?? "").toLowerCase().trim();
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Set ADMIN_EMAIL to a valid email address.");
  if (password.length < 12) throw new Error("Set ADMIN_PASSWORD to at least 12 characters.");

  const db = getDb();
  const passwordHash = await bcrypt.hash(password, 12);

  const [existing] = await db
    .select({ id: dashboardAdmins.id })
    .from(dashboardAdmins)
    .where(eq(dashboardAdmins.email, email))
    .limit(1);

  if (existing) {
    await db
      .update(dashboardAdmins)
      .set({ passwordHash, updatedAt: new Date() })
      .where(eq(dashboardAdmins.id, existing.id));
    console.log(`Password reset for ${email}.`);
  } else {
    await db.insert(dashboardAdmins).values({ email, passwordHash, role: "admin" });
    console.log(`Admin created: ${email}.`);
  }
}

main()
  .catch((err) => {
    console.error("FAILED:", err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => {
    void getDb().$client.end();
  });
