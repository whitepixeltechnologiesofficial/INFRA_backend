/**
 * DB-2.1 — Users table.
 *
 * One row per registered user. The phone number is the primary
 * identifier for authentication and must be unique — the
 * application-level check in OTP-verify (§7.2 step 2) queries
 * this table to decide whether a verified phone number belongs
 * to an existing account or a new one.
 *
 * The unique constraint on phone_number is enforced at both the
 * DB level (UNIQUE index) and the application level (query before
 * insert). This prevents duplicate accounts for the same number.
 */

import { pgTable, pgEnum, uuid, varchar, text, timestamp, boolean, index, uniqueIndex } from "drizzle-orm/pg-core";

/** Architecture §6.1 — moderation state of an account (migration 022). */
export const accountStatus = pgEnum("account_status", ["active", "warned", "restricted", "banned"]);

export const users = pgTable(
  "users",
  {
    /** Primary key — UUID (Architecture §6.1). */
    id: uuid("id").primaryKey().defaultRandom(),

    /** Phone number in E.164 format — unique across all users. NULL = deleted account. */
    phoneNumber: varchar("phone_number", { length: 20 }),

    /** Display name — set during profile setup. */
    name: varchar("name", { length: 100 }).notNull().default(""),

    /** Profile photo — stored as base64 data URI or external URL. */
    photo: text("photo"),

    /** About / bio — user-provided, max ~500 chars. */
    about: text("about"),

    /** Moderation state — active unless a moderator acts (§6.1). */
    accountStatus: accountStatus("account_status").notNull().default("active"),

    /** PRD 5.11 — false hides online / last seen, in both directions. */
    presenceVisible: boolean("presence_visible").notNull().default(true),

    /** PRD 17.4 — false = no push for this account at all. */
    globalNotificationsEnabled: boolean("global_notifications_enabled").notNull().default(true),

    /** Last time a device of this account was in use ("last seen"). */
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }),

    /** TAD 6.10 — set when the account was deleted; the profile fields are cleared. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),

    /** Row creation time. */
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    /** Last profile update time. */
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // Unique constraint on phone_number — prevents duplicate accounts.
    // This is the enforced check referenced in DB-2.1.
    uniqueIndex("users_phone_number_unique").on(table.phoneNumber),
    // Fast lookup by phone number (the hot path on OTP-verify).
    index("users_phone_number_idx").on(table.phoneNumber),
    index("users_account_status_idx").on(table.accountStatus),
  ],
);
