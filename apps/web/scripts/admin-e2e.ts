/**
 * S4-B8 — Admin Dashboard (login + read-only reports list) end-to-end test
 * against a RUNNING backend on your LOCAL database.
 *
 * First create a test admin on the LOCAL database (see the S4-B8 page), then:
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... SMS_GATEWAY_WEBHOOK_SECRET=... \
 *   pnpm --filter @wpt/web exec tsx scripts/admin-e2e.ts
 */
import { API, check, finish, phoneLogin, post, randomPhone, requireSecret, type Json } from "./e2e-helpers";

async function get(path: string, token?: string): Promise<{ status: number; json: Json }> {
  const r = await fetch(`${API}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, json: await r.json().catch(() => null) };
}

async function main() {
  requireSecret();
  const email = process.env.ADMIN_EMAIL ?? "";
  const password = process.env.ADMIN_PASSWORD ?? "";
  if (!email || !password) {
    console.error("Set ADMIN_EMAIL and ADMIN_PASSWORD (a test admin on your LOCAL database).");
    process.exit(2);
  }
  console.log("S4-B8 admin dashboard end-to-end test\n");

  let r = await post("/admin/login", { email, password: password + "x" });
  check("wrong password -> 401", r.status === 401 && r.json?.error === "INVALID_CREDENTIALS", r);

  r = await post("/admin/login", { email: "nobody-" + email, password });
  check("unknown email -> the same 401", r.status === 401 && r.json?.error === "INVALID_CREDENTIALS", r);

  r = await post("/admin/login", { email, password });
  check("right password -> 200 with a token", r.status === 200 && typeof r.json?.token === "string", r.status);
  const token = r.json?.token as string;

  // A user files a report so the list has something in it.
  const reporter = await phoneLogin(randomPhone(), "Reporter Tester");
  const offender = randomPhone();
  r = await post(
    "/reports/file",
    { reportedPhone: offender, messages: [{ content: "test evidence", createdAt: new Date().toISOString() }] },
    reporter.accessToken,
  );
  check("a user files a report -> 200/201", r.status === 200 || r.status === 201, r);

  r = await get("/admin/reports");
  check("reports without a token -> 401", r.status === 401, r);

  r = await get("/admin/reports", reporter.accessToken);
  check("reports with a USER token -> 401 (audience check)", r.status === 401, r);

  r = await get("/admin/reports?status=pending&limit=5", token);
  check("reports with the admin token -> 200", r.status === 200 && Array.isArray(r.json?.reports), r.status);
  const first = r.json?.reports?.[0] ?? {};
  check("newest report is first and pending", first.status === "pending", first);
  check(
    "list is read-only data: no evidence, no message text, no phone numbers",
    !("decryptedMessageSnapshot" in first) &&
      !JSON.stringify(r.json).includes(offender) &&
      !JSON.stringify(r.json).includes("test evidence"),
    Object.keys(first),
  );
  check("limit is respected", r.json.reports.length <= 5, r.json.reports.length);

  r = await get("/admin/me", token);
  check("me -> the signed-in email", r.status === 200 && r.json?.email === email.toLowerCase(), r);

  finish();
}

main().catch((err) => {
  console.error("\nCRASHED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
