import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;

const DB_NAME = "push_tokens_verify_a3_20261201";
const RAW_URL =
  process.env.PUSH_TOKENS_TEST_DATABASE_URL ??
  `postgresql://postgres@127.0.0.1:55432/${DB_NAME}`;
const TEST_URL = new URL(RAW_URL);

if (
  !/^postgres(ql)?:$/.test(TEST_URL.protocol) ||
  (TEST_URL.hostname !== "127.0.0.1" && TEST_URL.hostname !== "localhost") ||
  TEST_URL.port !== "55432"
) {
  throw new Error(
    "Refusing to run: test database must use localhost:55432",
  );
}

if (decodeURIComponent(TEST_URL.pathname.slice(1)) !== DB_NAME) {
  throw new Error(
    `Refusing to run: database must be ${DB_NAME}. Original test databases are protected.`,
  );
}

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATION = readFileSync(
  join(HERE, "migrations", "020b_push_tokens_contract_alignment.sql"),
  "utf8",
);

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const U3 = "33333333-3333-4333-8333-333333333333";
const D1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const D2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const D3 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";


let passed = 0;
let failed = 0;

async function check(name: string, fn: () => Promise<void> | void): Promise<void> {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`  FAIL  ${name} -> ${(err as Error).name}`);
  }
}

function sameSet(actual: string[], expected: string[]): void {
  assert.deepEqual([...actual].sort(), [...expected].sort());
}

async function assertExactDatabase(pool: pg.Pool): Promise<void> {
  const res = await pool.query("SELECT current_database()::text AS name");
  assert.equal(res.rows[0]?.name, DB_NAME);
}

async function ensureDatabase(): Promise<void> {
  const adminUrl = new URL(RAW_URL);
  adminUrl.pathname = "/postgres";
  adminUrl.search = "";
  const admin = new Pool({ connectionString: adminUrl.toString() });
  try {
    const found = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [DB_NAME]);
    if (found.rowCount === 0) {
      await admin.query(`CREATE DATABASE ${DB_NAME}`);
    }
  } finally {
    await admin.end();
  }
}

type LegacyShape = "user_platform" | "device_provider" | null;

async function resetSchema(pool: pg.Pool, legacy: LegacyShape = null): Promise<void> {
  await assertExactDatabase(pool);
  await pool.query(`
    DROP VIEW IF EXISTS public.push_tokens_legacy_reconciliation;
    DROP TABLE IF EXISTS public.push_tokens;
    DROP TABLE IF EXISTS public.push_tokens_legacy;
    DROP TABLE IF EXISTS public.sessions;
    DROP TABLE IF EXISTS public.devices;
    DROP TABLE IF EXISTS public.users;
    DROP TYPE IF EXISTS public.push_provider;
    DROP TYPE IF EXISTS public.device_type;
    DROP TYPE IF EXISTS public.platform;

    CREATE TYPE public.device_type AS ENUM ('phone', 'web');
    CREATE TYPE public.platform AS ENUM ('android', 'ios', 'web');

    CREATE TABLE public.users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      phone_number varchar(20) NOT NULL UNIQUE,
      name text NOT NULL DEFAULT '',
      created_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE public.devices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
      device_type public.device_type NOT NULL,
      platform public.platform NOT NULL,
      identity_public_key text NOT NULL,
      signing_public_key text,
      is_active boolean NOT NULL DEFAULT true,
      linked_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz,
      revoked_at timestamptz
    );

    CREATE TABLE public.sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid,
      legacy_user_id varchar(64),
      device_id varchar(64) NOT NULL,
      token_lookup varchar(32) NOT NULL,
      refresh_token_hash varchar(60) NOT NULL,
      refresh_token_expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      rotated_at timestamptz,
      token_family_id uuid,
      replaced_by_session_id uuid,
      created_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  if (legacy === "user_platform") {
    await pool.query(`
      CREATE TABLE public.push_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid,
        platform text NOT NULL,
        token text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  } else if (legacy === "device_provider") {
    await pool.query(`
      CREATE TABLE public.push_tokens (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        device_id uuid,
        provider text NOT NULL,
        token text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);
  }
}

async function applyMigration(pool: pg.Pool): Promise<void> {
  await pool.query(MIGRATION);
}

async function snapshot(pool: pg.Pool, table: "push_tokens" | "push_tokens_legacy"): Promise<string[]> {
  const res = await pool.query(
    `SELECT to_jsonb(t)::text AS row FROM public.${table} t ORDER BY 1`,
  );
  return res.rows.map((r) => r.row as string);
}

async function seedBaseDevices(pool: pg.Pool): Promise<void> {
  await pool.query(
    `INSERT INTO public.users (id, phone_number, name) VALUES
       ($1, '+10000000001', 'u1'), ($2, '+10000000002', 'u2'), ($3, '+10000000003', 'u3')`,
    [U1, U2, U3],
  );
  await pool.query(
    `INSERT INTO public.devices
       (id, user_id, device_type, platform, identity_public_key, linked_at)
     VALUES
       ($1, $4, 'phone', 'android', 'key-d1', now()),
       ($2, $4, 'phone', 'android', 'key-d2', now() - interval '1 hour'),
       ($3, $5, 'phone', 'ios', 'key-d3', now())`,
    [D1, D2, D3, U1, U2],
  );
}

console.log("A3 push_tokens - real PostgreSQL contract verification");

await ensureDatabase();
const pool = new Pool({ connectionString: RAW_URL });

try {
  console.log("\nFresh database schema");
  await check("fresh migration creates canonical device_id/provider columns", async () => {
    await resetSchema(pool, null);
    await applyMigration(pool);

    const res = await pool.query(`
      SELECT column_name, data_type, udt_name, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'push_tokens'
      ORDER BY ordinal_position
    `);
    const cols = new Map(
      res.rows.map((r) => [r.column_name as string, r as Record<string, unknown>]),
    );
    const device = cols.get("device_id")!;
    const provider = cols.get("provider")!;
    const token = cols.get("token")!;
    assert.equal(device.data_type, "uuid");
    assert.equal(device.is_nullable, "NO");
    assert.equal(provider.udt_name, "push_provider");
    assert.equal(provider.is_nullable, "NO");
    assert.equal(token.data_type, "text");
    assert.equal(token.is_nullable, "NO");
  });

  await check("fresh schema has FK, non-empty check, and both unique indexes", async () => {
    const c = await pool.query(`
      SELECT conname, contype FROM pg_constraint
      WHERE conrelid = 'public.push_tokens'::regclass
        AND conname IN ('push_tokens_device_id_fk', 'push_tokens_token_not_empty_chk')
    `);
    const types = new Map(c.rows.map((r) => [r.conname as string, r.contype as string]));
    assert.equal(types.get("push_tokens_device_id_fk"), "f");
    assert.equal(types.get("push_tokens_token_not_empty_chk"), "c");

    const i = await pool.query(`
      SELECT indexname FROM pg_indexes
      WHERE schemaname = 'public' AND tablename = 'push_tokens'
        AND indexname IN ('push_tokens_device_provider_uidx', 'push_tokens_provider_token_uidx')
    `);
    sameSet(
      i.rows.map((r) => r.indexname as string),
      ["push_tokens_device_provider_uidx", "push_tokens_provider_token_uidx"],
    );
  });

  await check("fresh schema has an empty reconciliation view and no legacy table", async () => {
    const v = await pool.query(
      "SELECT count(*)::int AS n FROM public.push_tokens_legacy_reconciliation",
    );
    assert.equal(v.rows[0].n, 0);
    const t = await pool.query(
      "SELECT to_regclass('public.push_tokens_legacy') AS name",
    );
    assert.equal(t.rows[0].name, null);
  });

  console.log("\nExisting database upgrade - legacy user_id/platform");
  await check("legacy rows are archived verbatim and only valid mappings are copied", async () => {
    await resetSchema(pool, "user_platform");
    await seedBaseDevices(pool);

    const legacyRows: Array<[string, string, string, string]> = [
      ["11111111-1111-4111-8111-111111111110", U1, "android", "legacy-android-token"],
      ["11111111-1111-4111-8111-111111111111", U1, "ios", "legacy-ios-token"],
      ["11111111-1111-4111-8111-111111111112", U1, "web", "legacy-web-token"],
      ["11111111-1111-4111-8111-111111111113", U3, "android", "legacy-orphan-token"],
      ["11111111-1111-4111-8111-111111111114", U1, "bogus", "legacy-unmapped-token"],
      ["11111111-1111-4111-8111-111111111115", U1, "android", "legacy-android-token"],
    ];
    for (const [id, userId, platform, token] of legacyRows) {
      await pool.query(
        `INSERT INTO public.push_tokens (id, user_id, platform, token) VALUES ($1, $2, $3, $4)`,
        [id, userId, platform, token],
      );
    }

    await applyMigration(pool);

    const archive = await pool.query(
      "SELECT token FROM public.push_tokens_legacy ORDER BY token",
    );
    assert.equal(archive.rowCount, 6);
    sameSet(
      archive.rows.map((r) => r.token as string),
      legacyRows.map((r) => r[3]),
    );

    const canonical = await pool.query(
      "SELECT device_id::text AS device_id, provider, token FROM public.push_tokens ORDER BY token",
    );
    assert.equal(canonical.rowCount, 3);
    assert.deepEqual(
      canonical.rows.map((r) => [r.device_id, r.provider, r.token]),
      [
        [D1, "fcm", "legacy-android-token"],
        [D1, "apns", "legacy-ios-token"],
        [D1, "web_push", "legacy-web-token"],
      ],
    );
  });

  await check("reconciliation view classifies archived rows without exposing tokens", async () => {
    const res = await pool.query(`
      SELECT reconciliation_reason, count(*)::int AS n
      FROM public.push_tokens_legacy_reconciliation
      GROUP BY 1 ORDER BY 1
    `);
    const counts = new Map(res.rows.map((r) => [r.reconciliation_reason as string, r.n as number]));
    assert.equal(counts.get("mapped"), 4);
    assert.equal(counts.get("no_matching_device"), 1);
    assert.equal(counts.get("unmapped_provider_or_platform"), 1);

    const cols = await pool.query(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'push_tokens_legacy_reconciliation'
    `);
    assert.ok(!cols.rows.some((r) => (r.column_name as string).includes("token")));
  });

  await check("second migration run preserves both tables exactly", async () => {
    const beforeCanonical = await snapshot(pool, "push_tokens");
    const beforeLegacy = await snapshot(pool, "push_tokens_legacy");
    await applyMigration(pool);
    assert.deepEqual(await snapshot(pool, "push_tokens"), beforeCanonical);
    assert.deepEqual(await snapshot(pool, "push_tokens_legacy"), beforeLegacy);
  });

  console.log("\nExisting database upgrade - legacy device_id/provider");
  await check("valid legacy provider values are kept; invalid values are not copied", async () => {
    await resetSchema(pool, "device_provider");
    await seedBaseDevices(pool);

    await pool.query(
      `INSERT INTO public.push_tokens (id, device_id, provider, token) VALUES
         ($1, $3, 'fcm', 'legacy-provider-fcm'),
         ($2, $4, 'apns', 'legacy-provider-apns'),
         ($5, $3, 'expo', 'legacy-provider-invalid')`,
      [
        "22222222-2222-4222-8222-222222222220",
        "22222222-2222-4222-8222-222222222221",
        D1,
        D3,
        "22222222-2222-4222-8222-222222222222",
      ],
    );

    await applyMigration(pool);

    const archive = await pool.query("SELECT token FROM public.push_tokens_legacy");
    assert.equal(archive.rowCount, 3);

    const canonical = await pool.query(
      "SELECT provider, token FROM public.push_tokens ORDER BY token",
    );
    assert.equal(canonical.rowCount, 2);
    assert.deepEqual(
      canonical.rows.map((r) => [r.provider, r.token]),
      [
        ["apns", "legacy-provider-apns"],
        ["fcm", "legacy-provider-fcm"],
      ],
    );
  });

} finally {
  await pool.end();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
