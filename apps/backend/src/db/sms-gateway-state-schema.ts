/** One row: when the SMS gateway phone was last heard from (migration 030). */
import { pgTable, smallint, timestamp } from "drizzle-orm/pg-core";

export const smsGatewayState = pgTable("sms_gateway_state", {
  id: smallint("id").primaryKey().default(1),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  lastSmsAt: timestamp("last_sms_at", { withTimezone: true }),
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
});
