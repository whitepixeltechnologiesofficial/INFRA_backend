/**
 * Abuse limits (TAD 17). Two kinds, as the TAD asks:
 *   memory   high-frequency, low-stakes (sending messages)
 *   durable  low-frequency, high-stakes: counted in rate_limit_counters, so a
 *            restart does not reset them
 * A restricted account gets 20% of every limit (TAD 17.4).
 */
import { sql } from "drizzle-orm";
import type { Response } from "express";
import { getDb } from "../db/index.js";

export const LIMITS = {
  /** Messages the user writes, per minute. */
  message: 60,
  /** Machine messages (key exchange, receipts, call set-up), per minute. */
  control: 600,
  newGroupPerDay: 20,
  newChatPerDay: 50,
  contactSyncPerHour: 10,
  reportPerHour: 5,
  callsPerHour: 60,
} as const;

export const RESTRICTED_SHARE = 0.2;
export const limitFor = (base: number, restricted: boolean): number =>
  restricted ? Math.max(1, Math.floor(base * RESTRICTED_SHARE)) : base;

const windows = new Map<string, { n: number; until: number }>();
setInterval(() => {
  const now = Date.now();
  for (const [k, w] of windows) if (w.until < now) windows.delete(k);
}, 60_000).unref();

/** Tests only. */
export const resetMemoryLimits = (): void => windows.clear();

/** Count one hit in memory. Returns seconds to wait, or 0 when allowed. */
export function hitMemory(key: string, max: number, windowMs = 60_000): number {
  const now = Date.now();
  const w = windows.get(key);
  if (!w || w.until < now) {
    windows.set(key, { n: 1, until: now + windowMs });
    return 0;
  }
  if (w.n >= max) return Math.max(1, Math.ceil((w.until - now) / 1000));
  w.n++;
  return 0;
}

/** Count one hit in the database. Returns true when over the limit. */
export async function hitDurable(action: string, subject: string, max: number, windowSeconds: number): Promise<boolean> {
  const r = await getDb().execute<{ n: number }>(
    sql`SELECT public.rate_limit_hit(${action}::varchar, ${subject}, ${windowSeconds}) AS n`,
  );
  return Number(r.rows[0]?.n ?? 0) > max;
}

export function tooMany(res: Response, message: string, retryAfterSeconds?: number): void {
  if (retryAfterSeconds) res.setHeader("Retry-After", String(retryAfterSeconds));
  res.status(429).json({ error: "RATE_LIMITED", message, ...(retryAfterSeconds ? { retryAfterSeconds } : {}) });
}
