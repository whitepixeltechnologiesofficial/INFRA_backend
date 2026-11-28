/**
 * DB-2.2 — Devices table.
 *
 * One row per registered device for a user. The pending_messages
 * per-device fan-out uses this table to resolve which devices
 * should receive a message.
 */

import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { pgEnum } from "drizzle-orm/pg-core";

export const deviceType = pgEnum("device_type", ["phone", "web"]);
export const platformEnum = pgEnum("platform", ["android", "ios", "web"]);

export const devices = pgTable(
  "devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    deviceType: deviceType("device_type").notNull(),
<<<<<<< HEAD
    platform: platformEnum("platform"),
    identityPublicKey: text("identity_public_key"),
=======
    platform: platformEnum("platform").notNull(),
    identityPublicKey: text("identity_public_key").notNull(),
    signingPublicKey: text("signing_public_key"),
>>>>>>> ecafbf7a2704a35352c0fa87a1cfd698291f94fb
    isActive: boolean("is_active").notNull().default(true),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("devices_user_id_idx").on(table.userId),
  ],
);