# Known issues

Everything we know is broken, unfinished or skipped at the end of Sprint 4.

Each team adds its own rows (Alpha: T-, Beta: W-, Charlie: M-).

| ID | Area | What is wrong / missing | How to reproduce | Severity (High/Med/Low) | Card |
|---|---|---|---|---|---|
| W-01 | Web crypto | Messages use the STUB, not real encryption. The server and database can read them. | Send a message; the conversation header says "Test mode: not encrypted yet". | High | S4-B7 / S4-C1 |
| W-02 | Web crypto | Web sends ONE ciphertext with `recipientUserId`; the backend copies it to every device. Real Signal needs one ciphertext per recipient device (`recipients` form of `/relay/send`). | Read `app/lib/messaging.ts` → `sendOne()`. | High (blocks real encryption) | S4-B6 |
| W-03 | Web history | Chats live only in this browser. Messages sent from the phone don't appear on Web, the phone's history isn't copied, and logging out wipes the browser's chats. | Send from the phone to a friend, then open the same chat on Web. | Med | S4-B6 |
| W-04 | Web storage | Chats are kept in `localStorage` (about 5 MB per site). Very long chats can stop being saved; IndexedDB is needed. | Fill a chat with many 65,536-character messages, then reload. | Low | S4-B5 |
| W-05 | Web groups | Groups are not on Web. Group messages addressed to the browser are not acknowledged and stay queued (up to 30 days). | Send a group message to a user who has Web linked. | Med | S4-B6 |
| W-06 | Web messages | Only text works. Photos, voice notes and other types show "can't be shown on Web yet". Reply, delete, typing indicator, in-chat search and theme are not on Web. | Send a photo from the phone to a Web user. | Med | S4-B6 |
| W-07 | Web names | A sender who is not in the synced contacts shows as "Sealine user". | Message a Web user from a number that is not in their phone's contacts. | Low | S4-B6 |
| W-08 | Contacts | `contact_matches` only grows. A contact deleted on the phone stays in Web's New Chat. | Match a number, delete it on the phone, sync again, open New Chat on Web. | Low | S4-B5 |
| W-09 | Admin Dashboard | Read-only. Sign out does not revoke the 8-hour admin token on the server. No password reset by email. Dashboard login and moderation need the mandatory security review. | Copy the admin token, sign out, call `GET /admin/reports` with it. | Med | S4-B8 |
| W-10 | Verification | No fallback for users who cannot send an SMS. A missed-call fallback is possible with the open-source httpSMS app; see the S4-B9 card comment. Not built. | Try to verify on a SIM with no SMS balance. | Med | S4-B9 |
| W-11 | Contacts (phone) | The phone must hash numbers with the shared `GLOBAL_SALT` (TAD §14.2: a disclosed brute-force limit). The mobile side of `/contacts/match` is Charlie's S4-C4. | — | Low | S4-B5 / S4-C4 |
| W-12 | Verification | One gateway phone receives every login SMS. If it is off or has no internet, nobody can log in, and no alarm is sent. | Turn the gateway app off and try to log in: the app stays on "Waiting". | High | S4-B1 |
| W-13 | Verification | The old tables `otp_verifications` and `sms_outbox` and their schema files are unused since OTP was removed. Dropping them needs a migration approved by management. | Search the backend for `otpVerifications`: only the schema files and the local debug page (`routes/debug.ts`) mention it. | Low | S4-B1 |
