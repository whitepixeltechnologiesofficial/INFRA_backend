/**
 * OTPmethod — device_otp_verifications (migration 029).
 *
 * One row per device-generated OTP attempt. The raw 6-digit code is NEVER
 * stored — only its HMAC. A row is deleted as soon as it logs someone in.
 *
 * Matches migration 029_device_otp_verifications.sql exactly.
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

export const deviceOtpVerifications = pgTable(
  "device_otp_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    /** Number the user typed, E.164. */
    phoneNumber: varchar("phone_number", { length: 20 }).notNull(),

    /** HMAC-SHA256 hex of the 6-digit code. */
    codeHash: text("code_hash").notNull(),

    /** "android" or "ios" — the phone being verified. */
    platform: platformEnum("platform").notNull(),

    /** pending | verified | consumed | failed | expired */
    status: varchar("status", { length: 20 }).notNull().default("pending"),

    /** Wrong codes submitted so far. */
    attempts: integer("attempts").notNull().default(0),

    /** Set when status becomes "failed": no code accepted until this time. */
    lockedUntil: timestamp("locked_until", { withTimezone: true }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),

    verifiedAt: timestamp("verified_at", { withTimezone: true }),
  },
  (table) => [
    index("device_otp_verifications_phone_number_idx").on(table.phoneNumber),
    index("device_otp_verifications_expires_at_idx").on(table.expiresAt),
  ],
);
