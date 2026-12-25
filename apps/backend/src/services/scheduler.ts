/**
 * Regular cleaning inside the backend, so the retention promises hold on any
 * Postgres (the pg_cron jobs in the migrations only exist on Supabase).
 * Everything here may run twice or on two servers without harm.
 */
import { and, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { devices } from "../db/devices-schema.js";
import { groupEvents } from "../db/groups-schema.js";
import { oneTimePrekeys, signedPrekeys } from "../db/prekeys-schema.js";
import { pendingMessages } from "../db/pending-messages-schema.js";
import { phoneVerifications } from "../db/phone-verifications-schema.js";
import { checkGateway } from "./gateway-monitor.js";
import { purgeMedia } from "./media.js";

const DAY = 24 * 60 * 60 * 1000;

/** Delivered or expired messages and finished verifications: gone within a minute (TAD 6.4). */
export async function everyMinute(): Promise<void> {
  const db = getDb();
  const now = new Date();
  await db.delete(pendingMessages).where(or(isNotNull(pendingMessages.deliveredAt), lt(pendingMessages.expiresAt, now)));
  await db.delete(phoneVerifications).where(lt(phoneVerifications.expiresAt, new Date(now.getTime() - 60 * 60_000)));
  await checkGateway();
}

export async function everyHour(): Promise<void> {
  const db = getDb();
  await purgeMedia();
  await db.execute(sql`SELECT public.run_data_cleanup()`);
  await db.execute(sql`SELECT public.cleanup_message_status()`);
  await db.execute(sql`SELECT public.purge_rate_limit_counters()`);
  await db.execute(sql`DELETE FROM sessions WHERE refresh_token_expires_at < now() - interval '7 days'`);
  await db.delete(groupEvents).where(lt(groupEvents.createdAt, new Date(Date.now() - 30 * DAY)));
  // Used one-time keys, and keys of devices that are gone.
  await db.delete(oneTimePrekeys).where(isNotNull(oneTimePrekeys.consumedAt));
  await db.execute(sql`DELETE FROM one_time_prekeys k USING devices d WHERE d.id = k.device_id AND d.revoked_at IS NOT NULL`);
  await db.execute(sql`DELETE FROM signed_prekeys k USING devices d WHERE d.id = k.device_id AND d.revoked_at IS NOT NULL`);
  // Old signed prekeys: only the newest is ever handed out.
  await db.delete(signedPrekeys).where(
    sql`${signedPrekeys.keyId} < (SELECT max(k.key_id) FROM signed_prekeys k WHERE k.device_id = ${signedPrekeys.deviceId})`,
  );
  // A phone or browser whose 30-day login ran out is no longer a device anyone should write to.
  await db
    .update(devices)
    .set({ revokedAt: new Date(), isActive: false })
    .where(
      and(
        isNull(devices.revokedAt),
        lt(devices.linkedAt, new Date(Date.now() - DAY)),
        sql`NOT EXISTS (SELECT 1 FROM sessions s WHERE s.device_id = ${devices.id}::text AND s.revoked_at IS NULL AND s.refresh_token_expires_at > now())`,
      ),
    );
}

export function startScheduler(): () => void {
  const guard = (name: string, fn: () => Promise<void>) => {
    let busy = false;
    return () => {
      if (busy) return;
      busy = true;
      fn()
        .catch(() => console.error(`[jobs] ${name} failed; will run again`))
        .finally(() => {
          busy = false;
        });
    };
  };
  const minute = guard("every-minute", everyMinute);
  const hour = guard("every-hour", everyHour);
  const a = setInterval(minute, 60_000);
  const b = setInterval(hour, 60 * 60_000);
  const c = setTimeout(hour, 30_000);
  return () => {
    clearInterval(a);
    clearInterval(b);
    clearTimeout(c);
  };
}
