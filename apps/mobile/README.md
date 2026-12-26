# Phone app (`apps/mobile`)

Expo SDK 54, React Native, `expo-router`. Everything about chats, groups, encryption and calls lives in `packages/messaging` and `packages/crypto`; here are the screens and what the phone itself gives: storage, camera, sound, notifications.

**Expo Go does not work.** Calls (WebRTC) and the encrypted database (SQLCipher) need native code.

## Run it

```
cp .env.example .env        (fill it in)
npx expo run:android        (or: npx expo run:ios, on a Mac)
```

`android/` and `ios/` are generated from `app.json` and not in Git. On a real phone, `EXPO_PUBLIC_BACKEND_URL` must be an address the phone can reach, not localhost.

Without Android Studio: GitHub builds an APK for every change on the launch branch, and by hand under Actions > "Android app".

## Where things are

| Path | What |
|---|---|
| `app/` | One file per screen |
| `components/` | Messages, call screen, voice recorder, number check, shared controls |
| `lib/app.tsx` | Starts the messaging client after login and stops it at logout |
| `lib/storage.ts`, `lib/secure.ts` | Encrypted database; its key is in the phone's Keystore/Keychain |
| `lib/rtc.tsx`, `modules/call-service` | Calls; the Android service that keeps a call going in the background |
| `lib/push.ts` | Notifications: who, never what |
| `*.web.ts` | Stand-ins so the screens can be tested in a browser. Not a product. |

## Tests

`pnpm run test`, and `pnpm run test:e2e` (screens in a phone-sized Chrome; see `.github/workflows/e2e.yml` for how it is started). What needs a real phone: `LAUNCH.md`, part 5.
