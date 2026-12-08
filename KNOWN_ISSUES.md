# Known Issues

Unresolved issues at the end of Sprint 4 (Team Beta). Each row names the card
that owns the issue, the impact, and what a follow-up should do. "Open" means it
is shipped as a limitation, not that it is untracked.

| ID | Card | Area | Issue | Impact | Follow-up |
| --- | --- | --- | --- | --- | --- |
| KI-01 | S4-B6/B7 | Crypto | `apps/web/app/lib/message-crypto.ts` and the mobile entry point return the **stub** (`WPT0` + UTF-8), not real encryption. | Message contents are readable by the relay/database. This is the agreed Sprint 4 state, not a production security posture. | Switch `getMessageCrypto()` to the Signal engine after the mandatory security review. No screen changes should be needed. |
| KI-02 | S4-B6 | Relay | Web sends one ciphertext with `recipientUserId`; the backend fans it out to every device of that user. There is no per-device `recipients[]` envelope. | A compromised or unintended partner device receives the same ciphertext. This matches the current mobile client and stub engine. | Add partner-device discovery and per-device encryption when the real engine lands. |
| KI-03 | S4-B6 | History | The web conversation reads the relay's **undelivered queue** only. There is no pagination or server-side message history. | Closing the tab or acking a message removes it from the web view; you cannot scroll back through old messages. | Add a message-history endpoint and cursor pagination before calling the web client complete. |
| KI-04 | S4-B6 | Read receipts | `/relay/status/read` requires a UUID `clientMessageId`. Inbound rows can have `null`, and the web client then skips the read receipt. | Some older/legacy messages stay on "delivered" for the sender. | Backfill `client_message_id` where possible, or make the status endpoint accept a server message id. |
| KI-05 | S4-B5 | Chat list | `/chats/list` excludes group rows (`recipient_group_id IS NULL`) and the web UI has no group branch. | Teams/groups are invisible on Web. 1:1 chat list only. | Add a group list and group conversation route in a later card. |
| KI-06 | S4-B8 | Admin auth | Admin logout deletes the local session only. The 8-hour dashboard JWT cannot be revoked, and there is no server-side session/denylist. | A copied token stays valid until `exp` even after "Sign out". | Add a dashboard session table or token version/denylist, and shorten the token lifetime. |
| KI-07 | S4-B9 | Verification | Missed-call fallback is not implemented. `READ_CALL_LOG` is a hard-restricted Android permission, the caller number is empty without it, and Play policy disallows call-log access for "account verification via phone call". | Users who cannot send SMS have no fallback. The SMS Gateway fork is not shippable through Play. | Treat as a product/compliance decision: sideloaded/allowlisted gateway hardware, or a different verification channel. See `S4-B9-MISSED-CALL-RESEARCH.md`. |
| KI-08 | S4-B5 | Contacts | Contact names are stored in `contact_hashes.contact_name`; the migration must be applied to Supabase before the mobile sync shows names in production. | New contacts may fall back to the profile name/phone/"Unknown". | Apply the contact-name migration to Supabase and verify with a real phone sync. |
| KI-09 | S4-B5 | Rate limits | Contact sync is limited to 5/min and `my-matches` to 20/min per user. | A large address book or repeated panel opens can hit 429. | Measure real sync sizes and tune the limits. |
| KI-10 | S4-B7 | Crypto check | The browser crypto self-check runs only when `NODE_ENV === "development"`. | A production build never proves that the crypto entry point loads. | Keep it dev-only by design; add a CI/browser test if production validation is required. |

## Resolved during the Sprint 4 audit

These were found while auditing B5–B9 and fixed before handover. They are listed
so the next team does not "rediscover" them as open bugs.

| Area | Was | Fix |
| --- | --- | --- |
| Conversation route | `/wpt/conversation/[partnerUserId]` was a Server Component reading `localStorage`; it returned 404 for a valid session. | Rewritten as a Client Component; partner resolves from the chat list or synced contacts. |
| Secure-context send | `crypto.randomUUID()` is undefined on plain-HTTP LAN origins, so send stayed on `sending`. | `newClientMessageId()` falls back to `getRandomValues()`/`Math.random` and emits a RFC-4122 v4 UUID. |
| Partner filtering | The conversation displayed and acked any 1:1 message in the device queue, including another partner's. | Filters on `senderUserId`, ignores group rows, and acknowledges only displayed messages. |
| Read receipts | The recipient never called `/relay/status/read`. | Calls it for each displayed message with a UUID `clientMessageId`. |
| Chat list semantics | `role="list"` was on a `<ul>` containing clickable `<li>` rows; unread count counted the phone's queue. | Rows are buttons inside `<li>`; unread count is scoped to the browser's device. |
| Chat list groups | Group fan-out rows appeared as 1:1 conversations. | `recipient_group_id IS NULL` filter. |
| Admin session isolation | Login wrote the admin JWT into `sealine.webSession.v1`, so the user branch could pick it up and logout left it behind. | Separate `sealine.adminSession.v1` only; legacy contamination is cleared on save/load/logout. |
| Admin validation | Dashboard trusted `localStorage` and never checked the token. | Calls `/api/admin/me`; clears the session and redirects on 401/404. |
| Admin filter | The status filter used a stale React closure and always refetched the previous value. | Passes the new status into `loadReports(next)`. |
| Admin report detail | `decryptedMessageSnapshot` was returned after `evidenceExpiresAt`. | Detail response withholds the snapshot and sets `evidenceExpired`. |
| Admin UI styles | New screens had no CSS rules, so login/dashboard rendered unstyled. | Added the chat list, new chat, conversation, and admin sections to `globals.css`. |
| Force logout | The socket handler cleared React state but left the token in storage, so a refresh restored the evicted browser. | `WebRoot` calls `clearWebSession()` on `force_logout`. |
