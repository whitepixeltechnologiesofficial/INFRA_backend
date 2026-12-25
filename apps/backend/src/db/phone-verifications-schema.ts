/**
 * S4-B1 — phone_verifications table (reverse-SMS number verification).
 *
 * Matches migration 027_phone_verifications.sql exactly.
 * The raw 8-character code is NEVER stored — only its HMAC.
 */

import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  integer,
  index,
} from "drizzle-orm/pg-core";
import { platformEnum } from "./devices-schema.js";

export const phoneVerifications = pgTable(
  "phone_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** Number the user typed, E.164. */
    phoneNumber: varchar("phone_number", { length: 20 }).notNull(),

    /** HMAC-SHA256 hex of the code. */
    codeHash: text("code_hash").notNull(),

    /** SHA-256 hex of the poll token the app holds. */
    pollTokenHash: text("poll_token_hash").notNull(),

    /** "login" or "change_number" (then user_id says whose number changes). */
    purpose: varchar("purpose", { length: 20 }).notNull().default("login"),
    userId: uuid("user_id"),

    /** "android" or "ios" — the phone being verified. */
    platform: platformEnum("platform").notNull(),

    /** pending | verified | consumed | failed | expired */
    status: varchar("status", { length: 20 }).notNull().default("pending"),

    /** SMS received with the right code but from a different number. */
    mismatchCount: integer("mismatch_count").notNull().default(0),

    /** Set when status becomes "failed": no new start until this time. */
    lockedUntil: timestamp("locked_until", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),

    verifiedAt: timestamp("verified_at", { withTimezone: true }),
  },
  (table) => [
    index("phone_verifications_phone_number_idx").on(table.phoneNumber),
    index("phone_verifications_expires_at_idx").on(table.expiresAt),
  ],
);
