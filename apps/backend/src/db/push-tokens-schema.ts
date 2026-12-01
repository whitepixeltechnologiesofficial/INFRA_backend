/**
 * DB-2.6 — Push tokens table (migrations 021 / 026).
 *
 * TAD 6.8: push_tokens(device_id, token, platform, updated_at).
 * One push token per device (an Expo push token on phones). `platform`
 * uses the same values as devices.platform: android / ios / web.
 * Owned by the device row, so deleting a device deletes its token and a
 * revoked device can never be alerted.
 */

import { pgTable, uuid, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { devices } from "./devices-schema.js";

export const pushTokens = pgTable(
  "push_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    /** 'android' | 'ios' | 'web' — checked by push_tokens_platform_chk. */
    platform: text("platform").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("push_tokens_device_uidx").on(table.deviceId),
    uniqueIndex("push_tokens_token_uidx").on(table.token),
  ],
);
