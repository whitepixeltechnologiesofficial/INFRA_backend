# Known issues

What is unfinished or not proven yet. The Sprint 4 list (rows T-, W-, M-) was worked through; what remained of it is below.

| ID | Area | What | Weight |
|---|---|---|---|
| S-01 | Encryption | Built on audited building blocks (`@noble/*`) after Signal's published design, with many tests, but **no independent expert has reviewed it**. The project rules ask for that review before launch, also for the dashboard's sign-in and the SMS gateway. | High |
| S-02 | Phone app | Tested on virtual phones with Android 9, 11, 14 and 15 (sign-up by SMS, chat, file, voice message, voice and video call with a browser, a call in the background, restart, encrypted database, log out). **Not tested on real phones yet:** real microphone, earpiece and loudspeaker, Bluetooth, camera and QR scan, notifications with the app closed, phones that stop apps to save battery (Xiaomi, Oppo, Vivo, Samsung). **The iPhone app is only proven to compile.** Use the list in LAUNCH.md. Once, on virtual Android 9, the camera picture of a video call did not arrive; the next run was fine. Watch this on old phones. | High |
| S-03 | Calls | Between two mobile networks a call often needs the relay (TURN). It is prepared (`deploy/turn`) but was not tested over the internet. | High |
| S-04 | Calls | With the app fully closed, a call arrives as a normal notification with a sound, not as a full ringing screen. That needs CallKit (iPhone) and a full-screen notification (Android). Needs real phones to build and test. | Med |
| S-05 | Calls | One-to-one only. No group calls. | Low |
| S-06 | Verification | People who cannot send an SMS (no balance, tablet without SIM) cannot sign up. Research for a missed-call way: `docs/S4-B9_MISSED_CALL_RESEARCH.md`. | Med |
| S-07 | Verification | One gateway phone receives every sign-up SMS. An e-mail alarm comes when it is silent, but there is no second phone. | Med |
| S-08 | Verification | **Weak point of reverse SMS:** somebody who can forge an SMS sender, or who talks a person into sending the SMS for them, can sign in as that number and log the real owner out. They get no old messages, and people who compared the security code are told. The SMS itself warns "Send only if YOU are signing in now". The proper cure is a PIN of the user's own (two-step verification); the PRD lists it as "later". We advise building it before a big launch. | High |
| S-09 | Contacts | Numbers are hashed with a salt that is inside the app. Whoever has the salt and the database can try all numbers (accepted in TAD 14.2). | Low |
| S-10 | Web | The browser keeps its keys in its own storage, protected by the browser and not by a password. | Low |
| S-11 | Database | The tables `otp_verifications` and `sms_outbox` are not used any more. They stay until management approves deleting them. | Low |
| S-12 | Papers | The Terms and Privacy Policy still describe OTP, do not mention calls, and have empty parts (address, governing law). PRD and TAD list calls as "later". | High for launch |
