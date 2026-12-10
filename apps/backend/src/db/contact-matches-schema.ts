/**
* S4-B5 — contact_matches (migration 028).
*
* Which registered users the phone found in its address book
* (POST /contacts/match). Web's New Chat reads this list
* (POST /contacts/synced). User ids only — no numbers, no names.
*/
import { pgTable, uuid, timestamp, primaryKey, index } from "drizzle-orm/pg-core";
import { users } from "./users-schema.js";
export const contactMatches = pgTable(
"contact_matches",
{
ownerUserId: uuid("owner_user_id")
.notNull()
.references(() => users.id, { onDelete: "cascade" }),
matchedUserId: uuid("matched_user_id")
.notNull()
.references(() => users.id, { onDelete: "cascade" }),
createdAt: timestamp("created_at", { withTimezone: true
}).notNull().defaultNow(),
},
(table) => [
primaryKey({ columns: [table.ownerUserId, table.matchedUserId] }),
index("idx_contact_matches_matched_user_id").on(table.matchedUserId),
],
);