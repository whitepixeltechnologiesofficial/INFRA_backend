# Launch list

Everything that needs a person, an account or a real phone. In this order.

## 1. Before anything else

- [ ] **Change the old passwords.** Database and SMS gateway passwords were shared in the past. Make new ones; treat the old ones as known to others.
- [ ] Decide the final app name and change `APP_NAME` in `packages/shared` and `name` in `apps/mobile/app.json`. The SMS text starts with "SEALINE VERIFY" (`apps/backend/src/verification/reverse-sms.ts`).
- [ ] Check the app id `com.whitepixeltechnologies.messenger` in `apps/mobile/app.json`. **After the first upload to a store it can never be changed.**
- [ ] Put in the final icon and start picture (`apps/mobile/assets`, `apps/web/public/icon.svg`).
- [ ] An independent security review: encryption, dashboard sign-in, SMS gateway (KNOWN_ISSUES, S-01 and S-08).
- [ ] A lawyer finishes the Terms and Privacy Policy (KNOWN_ISSUES, S-12). Both stores ask for a web address of the privacy policy.

## 2. Server

- [ ] A server that is always on. A free Render server falls asleep, and then SMS checks, calls and notifications come late.
- [ ] Two addresses, for example `api.` and `chat.`, pointing to it.
- [ ] Copy `apps/backend/.env.example` to `deploy/backend.env` and fill it in. The ones people forget:
  - `TRUST_PROXY=1`, or all users share one login limit
  - `PUBLIC_URL` = the https address of the backend, or files cannot be sent
  - `CORS_ORIGIN` = the https address of the web app
  - `GLOBAL_SALT` never changes again after the first user, and is the same in the phone app
- [ ] Database: make a backup first, then run every migration in `apps/backend/src/db/migrations` that the live database does not have, in order. `029` and `030` are the newest. All are safe to run twice.
- [ ] Call relay: copy `deploy/turn/turnserver.conf.example` to `deploy/turn/turnserver.conf` and fill it in. The secret is the same as `TURN_SECRET`. Open in the firewall: **3478 UDP and TCP, 49160-49360 UDP**.
- [ ] `NEXT_PUBLIC_BACKEND_URL=https://api.example.in docker compose -f deploy/docker-compose.yml up -d --build`
- [ ] HTTPS in front of it: `deploy/Caddyfile.example`.
- [ ] Look at `https://api.example.in/api/v1/health/deep`: it must answer 200.
- [ ] Make the first dashboard owner on the server. Type the password there, never in a chat: `docker compose -f deploy/docker-compose.yml exec -e ADMIN_EMAIL -e ADMIN_PASSWORD backend node dist/create-admin.js` with both set in the shell. Then sign in at `https://chat.example.in/console`.
- [ ] Daily backup of the database and of the `media` folder.

## 3. SMS gateway phone

- [ ] An Android phone with its own SIM that receives SMS, always on the charger, with internet.
- [ ] App "SMS Gateway for Android". Battery saving off for it. **RCS chats off** in Google Messages: RCS messages never reach the gateway.
- [ ] Webhooks to `https://api.example.in/api/v1/webhooks/sms-gateway` for `sms:received` **and `system:ping`** (the alarm needs the ping).
- [ ] `SMS_GATEWAY_NUMBER` and `SMS_GATEWAY_WEBHOOK_SECRET` (the app's Signing Key) in `backend.env`.
- [ ] `ALERT_EMAIL`, `RESEND_API_KEY`, `RESEND_FROM`: test the alarm by switching the phone off for ten minutes.

## 4. Notifications

- [ ] Android: a Firebase project with the app id. The service account JSON goes into `FCM_SERVICE_ACCOUNT_JSON` (secret). `google-services.json` goes into `apps/mobile/`; for GitHub into the Variable `GOOGLE_SERVICES_JSON`.
- [ ] Browser: `npx web-push generate-vapid-keys`; both keys to the backend, the public one also to `NEXT_PUBLIC_VAPID_PUBLIC_KEY`.
- [ ] iPhone: `APNS_*`, needs the Apple Developer account.

## 5. Test app on real phones

- [ ] In GitHub: Settings > Secrets and variables > Actions > **Variables**: `EXPO_PUBLIC_BACKEND_URL`, `EXPO_PUBLIC_GLOBAL_SALT`, `EXPO_PUBLIC_WEB_URL`. Then Actions > "Android app" > Run workflow. The APK is on the run's page.
- [ ] Two Android phones of different makers, one of them old, on **mobile data from different networks**, not only on Wi-Fi:
  - [ ] Sign up with the SMS. Also: SMS from the wrong SIM is refused; no SMS leaves you waiting, with a clear text.
  - [ ] Write, reply, delete, photo, video, file, voice message. Airplane mode on, write, off again: it is sent.
  - [ ] Close the app fully; a message and a call must still give a notification.
  - [ ] Voice call and video call for ten minutes: earpiece, loudspeaker, Bluetooth, screen off, home button, a normal phone call in between.
  - [ ] Scan the QR code in the web app; chats appear; log the browser out from the phone.
  - [ ] Compare the security code on both phones.
  - [ ] Group of three or more: add, remove, only admins can send.
  - [ ] Make a backup, delete the app, install, sign up, restore.
  - [ ] Change number, delete account.
- [ ] Report somebody and handle the report in the dashboard.

## 6. Stores

- [ ] Google Play developer account, own upload key (never in this repository), `./gradlew bundleRelease`, closed test first. New personal accounts must run a closed test for some time before they may publish; check the current rule.
- [ ] Data safety form and privacy address. The app uses contacts, camera, microphone and a foreground service for calls; each needs a reason.
- [ ] Apple: when the Developer account is opened. Apple asks about encryption when uploading.
