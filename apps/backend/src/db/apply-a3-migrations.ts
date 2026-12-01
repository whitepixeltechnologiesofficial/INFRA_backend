import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPool } from "./pool.js";

const MIGRATIONS = [
  "020b_push_tokens_contract_alignment.sql",
  "021_db26_supporting_tables.sql",
] as const;

const HERE = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(HERE, "migrations");

function assertOrder(): void {
  for (const name of MIGRATIONS) {
    if (!existsSync(join(MIGRATIONS_DIR, name))) {
      throw new Error(`A3 migration order check: missing ${name}`);
    }
  }

  if (
    MIGRATIONS.indexOf("020b_push_tokens_contract_alignment.sql") >=
    MIGRATIONS.indexOf("021_db26_supporting_tables.sql")
  ) {
    throw new Error("A3 migration order check: 020b must precede 021");
  }
}

assertOrder();

if (process.argv.includes("--check")) {
  console.log(`A3 migration order OK: ${MIGRATIONS.join(" -> ")}`);
  process.exit(0);
}

const rawUrl = process.env.A3_MIGRATION_DATABASE_URL;
if (!rawUrl) {
  throw new Error(
    "A3_MIGRATION_DATABASE_URL is required (use a local disposable database unless ALLOW_REMOTE_DB_MIGRATION=1)",
  );
}

const url = new URL(rawUrl);
if (!/^postgres(ql)?:$/.test(url.protocol)) {
  throw new Error("A3_MIGRATION_DATABASE_URL must be a PostgreSQL URL");
}

const localHosts = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", "host.docker.internal"]);
if (
  !localHosts.has(url.hostname.toLowerCase()) &&
  process.env.ALLOW_REMOTE_DB_MIGRATION !== "1"
) {
  throw new Error(
    "Refusing to migrate a remote database without ALLOW_REMOTE_DB_MIGRATION=1",
  );
}

const pool = createPool({ connectionString: rawUrl });

try {
  for (const name of MIGRATIONS) {
    const sql = readFileSync(join(MIGRATIONS_DIR, name), "utf8");
    await pool.query(sql);
    console.log(`applied ${name}`);
  }
} finally {
  await pool.end();
}
