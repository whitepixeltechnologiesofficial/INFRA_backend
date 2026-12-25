/** Encrypted files waiting to be fetched (migration 030, TAD 11). The server never has the key. */
import { pgTable, uuid, text, bigint, timestamp, primaryKey } from "drizzle-orm/pg-core";

export const mediaObjects = pgTable("media_objects", {
  id: uuid("id").primaryKey().defaultRandom(),
  ownerUserId: uuid("owner_user_id").notNull(),
  ownerDeviceId: uuid("owner_device_id").notNull(),
  /** Set for a group icon: every current member may read it, and it does not expire. */
  groupId: uuid("group_id"),
  storagePath: text("storage_path").notNull(),
  sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** One row per device that still has to fetch the file. */
export const mediaGrants = pgTable(
  "media_grants",
  { mediaId: uuid("media_id").notNull(), deviceId: uuid("device_id").notNull() },
  (t) => [primaryKey({ columns: [t.mediaId, t.deviceId] })],
);
