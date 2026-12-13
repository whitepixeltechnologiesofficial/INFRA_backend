# S4 - C4 TO C9

Now the pure conversation store and the messaging engine (both testable in Node).

Now rewrite `useForceLogout` to use the shared socket, and the app-side messaging wiring.

Now the C8 backend route and the phone side.

| Field | Detail |
| --- | --- |
| Task number | S4-C4 |
| Task name | Contacts sync end to end: hashed upload, matches, New Chat, manual number, invite |
| Team | Team Charlie (Mervin & Krisha) |
| Track | Mobile |
| Sprint | Sprint 4 |
| Priority | Must have |
| Due | 7 Dec 2026, 11:59 PM (passed — finish as soon as possible) |
| Branch | `s4/c4-contacts` |
| Depends on | S4-C3 merged (Step 1 below) · S4-B5 merged (adds `POST /contacts/match` on the backend and `apps/web/scripts/e2e-helpers.ts`) |
| Blocks | S4-C5, S4-C7 (they use the contact names and numbers) |
| Planka card | S4-C4 — Contacts sync end to end |

---

# S4-C4 — Contacts sync end to end — Helping Doc

## FIRST: YOUR C3 IS NOT MERGED YET

Your branch `s4/c3-chats-tab` (5 Dec) matches the C3 page, but its PR can't merge: `apps/mobile/package.json` conflicts with C2 (which changed its line endings and added `expo-sms`). Step 1 fixes that. Everything below starts after C3 is on main.

## WHAT YOU ARE BUILDING

Contact discovery on the phone (TAD §14, PRD §5.4):

1. Read the address book (Contacts permission).
2. Turn every number into **E.164** (`98765 43210` → `+919876543210`) with libphonenumber, using the user's own country.
3. Hash it: **SHA-256(GLOBAL_SALT + E.164)**, lowercase hex. This must be byte-for-byte the backend's `phoneHash()`, or nobody ever matches. A unit test checks that.
4. Send **only the hashes**, 1,000 per call, to `POST /api/v1/contacts/match` (built in S4-B5). The answer: `{ matches: [{ phoneHash, userId, name }] }`.
5. Keep the matches **on the phone**, under the **address-book name** (AsyncStorage, per account). Wipe them on logout.

Never sent to the server (TAD §14.5): raw numbers, contact names. The server only learns which registered users matched (so Sealine Web can show the same New Chat list).

**New Chat screen:**

- ON SEALINE: matched contacts, by name. Tap → the conversation.
- INVITE TO SEALINE: address-book contacts who aren't on Sealine, with **Invite** (opens the phone's Messages app with the text filled in; the app never sends the SMS itself, PRD 7.4).
- Search by name or number. A typed number shows **Check this number** → opens the chat if it's on Sealine, otherwise **Invite via SMS** (PRD 7.2 manual entry).
- No permission yet → an "Allow contacts" card. Refused → manual number entry still works, with "Open Settings" (PRD 3.12: never a hard block).
- Pull down to sync again.

**Also in this card (used by every later card):**

- `lib/api.ts`: every authenticated call. Refreshes the 1-hour access token (`/onboarding/refresh`); if the refresh token is refused, the phone logs out silently. Until now the app never refreshed, so it broke an hour after login.
- `lib/local-data.ts`: wipes this phone's data for the account on logout.
- Mobile unit tests now run in CI (`"test"` script in `apps/mobile/package.json`).
- `EXPO_PUBLIC_GLOBAL_SALT` in `apps/mobile/.env`: **the same value as the backend's** `GLOBAL_SALT`. It is built into the app; TAD §14.2 accepts that (disclosed in the Privacy Policy).

## STEPS

### Step 1 — Finish C3: merge main into your C3 branch

```
git checkout s4/c3-chats-tab
git pull origin s4/c3-chats-tab
git fetch origin
git merge origin/main
```

It stops with `CONFLICT (content): Merge conflict in apps/mobile/package.json`. Take main's version, then remove the one line C3 removes:

```
git checkout --theirs apps/mobile/package.json
```

Open `apps/mobile/package.json` and delete this line (keep everything else):

```json
        "reset-project": "node ./scripts/reset-project.js",
```

```
git add apps/mobile/package.json
git commit --no-edit
pnpm install
pnpm --filter sealine-mobile exec tsc --noEmit
git push origin s4/c3-chats-tab
```

✅ `tsc` prints nothing. On GitHub the C3 PR now says "no conflicts". Your teammate approves; merge it.

### Step 2 — Start a clean branch from main

```
git checkout main
git pull origin main
git checkout -b s4/c4-contacts
pnpm install
```

### Step 3 — Install two packages

```
pnpm --filter sealine-mobile add @react-native-async-storage/async-storage@2.2.0 @noble/hashes@^2.0.0
```

✅ `apps/mobile/package.json` now lists both (AsyncStorage `2.2.0` is the version Expo SDK 54 expects; `@noble/hashes` is the same SHA-256 library `packages/crypto` uses).

### Step 4 — Add the unit-test script to `apps/mobile/package.json`

In `"scripts"`, **find:**

```json
        "lint": "expo lint"
```

**Replace with:**

```json
        "lint": "expo lint",
        "test": "tsx lib/chat-list.test.ts && tsx lib/legal-navigation.test.ts && tsx lib/link-code.test.ts && tsx lib/session-alerts.test.ts && tsx lib/verify-flow.test.ts && tsx lib/contact-hash.test.ts"
```

### Step 5 — Replace `apps/mobile/.env.example`

Delete everything in the file and paste exactly:

```bash
# Backend URL the app points to. Use http://localhost:4000 for a local emulator;
# for a physical phone, use your computer's LAN IP and the backend port.
EXPO_PUBLIC_BACKEND_URL=http://localhost:4000

# S4-C4 — contact matching. MUST be exactly the backend's GLOBAL_SALT
# (apps/backend/.env), or no contact will ever match. TAD §14.2: this salt is
# shared by all apps by design (a disclosed limitation, Privacy Policy Part B §2).
EXPO_PUBLIC_GLOBAL_SALT=
```

### Step 6 — Create `apps/mobile/lib/api.ts`

New file. Paste exactly:

```ts
// lib/api.ts
//
// S4-C4 — Calls to our backend as the logged-in phone.
//
// - Adds the access token from SecureStore.
// - The access token lives 1 hour (TAD §7.4). When the backend answers 401,
//   this refreshes it ONCE (POST /onboarding/refresh, which also gives a new
//   refresh token) and retries the call. Only one refresh runs at a time:
//   using the same refresh token twice looks like theft to the backend, and
//   it ends the session.
// - When the refresh token is no longer valid, the session is over: the
//   listeners registered with onSessionEnded() run (SessionProvider logs the
//   phone out silently, PRD 5.3).

import * as SecureStore from 'expo-secure-store';

export const BACKEND_URL = (process.env.EXPO_PUBLIC_BACKEND_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
export const API_BASE = `${BACKEND_URL}/api/v1`;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  constructor(status: number, code: string, body: unknown) {
    super(code);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

type Listener = () => void;
const endedListeners = new Set<Listener>();

/** Run `listener` when the session is over (refresh token rejected). Returns the unsubscribe function. */
export function onSessionEnded(listener: Listener): () => void {
  endedListeners.add(listener);
  return () => {
    endedListeners.delete(listener);
  };
}

function sessionEnded(): void {
  for (const l of [...endedListeners]) l();
}

let refreshing: Promise<string | null> | null = null;

async function doRefresh(staleToken: string | null): Promise<string | null> {
  const current = await SecureStore.getItemAsync('accessToken');
  if (current && current !== staleToken) return current; // already refreshed meanwhile
  const refreshToken = await SecureStore.getItemAsync('refreshToken');
  if (!refreshToken) return null;

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/onboarding/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    return current; // offline: keep the session, the next call tries again
  }
  if (res.status === 401) return null;
  if (!res.ok) return current;
  const data = (await res.json().catch(() => null)) as { accessToken?: unknown; refreshToken?: unknown } | null;
  if (!data || typeof data.accessToken !== 'string' || typeof data.refreshToken !== 'string') return current;
  await SecureStore.setItemAsync('accessToken', data.accessToken);
  await SecureStore.setItemAsync('refreshToken', data.refreshToken);
  return data.accessToken;
}

/** Get a new access token. Returns null when the session is over (listeners have run). */
export async function refreshAccessToken(staleToken: string | null): Promise<string | null> {
  if (!refreshing) {
    refreshing = doRefresh(staleToken).finally(() => {
      refreshing = null;
    });
  }
  const token = await refreshing;
  if (token === null) sessionEnded();
  return token;
}

async function send(path: string, token: string | null, body: unknown): Promise<Response> {
  return fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
}

/**
 * POST to the backend as this phone, e.g. authPost('/contacts/match', {...}).
 * Throws ApiError for any non-2xx answer; network errors are thrown as they are.
 */
export async function authPost<T>(path: string, body: unknown = {}): Promise<T> {
  let token = await SecureStore.getItemAsync('accessToken');
  let res = await send(path, token, body);
  if (res.status === 401) {
    const fresh = await refreshAccessToken(token);
    if (!fresh) throw new ApiError(401, 'SESSION_ENDED', null);
    if (fresh !== token) {
      token = fresh;
      res = await send(path, token, body);
    }
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const code =
      data && typeof (data as { error?: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `HTTP_${res.status}`;
    throw new ApiError(res.status, code, data);
  }
  return data as T;
}
```

### Step 7 — Create `apps/mobile/lib/contact-hash.ts`

New file. Paste exactly:

```ts
// lib/contact-hash.ts
//
// S4-C4 — Turn an address-book number into the hash the server matches
// (TAD §14.1–14.2). Pure functions, no React, so they can be unit-tested.
//
//   1. normalise to E.164 with libphonenumber ("98765 43210" -> "+919876543210"),
//      using the user's own country for numbers written without +country code;
//   2. SHA-256 of (GLOBAL_SALT + E.164), lowercase hex.
//
// It MUST give byte-identical output to the backend's phoneHash()
// (apps/backend/src/utils/phone-hash.ts) or nobody would ever match.
// lib/contact-hash.test.ts checks exactly that.

import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/** E.164 ("+919876543210") or null when the text is not a valid phone number. */
export function toE164(raw: string, defaultCountry: CountryCode): string | null {
  const text = raw.trim();
  if (!text) return null;
  const parsed = parsePhoneNumberFromString(text, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

/** The user's own country, from their own E.164 number. Falls back to India. */
export function countryOf(ownE164: string | null | undefined): CountryCode {
  if (!ownE164) return 'IN';
  return parsePhoneNumberFromString(ownE164)?.country ?? 'IN';
}

/** SHA-256(salt + E.164), lowercase hex — same as the backend's phoneHash(). */
export function hashE164(e164: string, salt: string): string {
  if (!salt) throw new Error('EXPO_PUBLIC_GLOBAL_SALT is not set');
  return bytesToHex(sha256(utf8ToBytes(salt + e164)));
}

export type DeviceContact = { name: string; numbers: string[] };
export type NormalizedContact = { name: string; e164: string };

/**
 * Address book -> one entry per distinct valid number. The first name seen
 * for a number wins. Invalid numbers (short codes, typos) are dropped.
 */
export function normalizeContacts(contacts: readonly DeviceContact[], defaultCountry: CountryCode): NormalizedContact[] {
  const seen = new Map<string, string>();
  for (const c of contacts) {
    for (const n of c.numbers) {
      const e164 = toE164(n, defaultCountry);
      if (e164 && !seen.has(e164)) seen.set(e164, c.name.trim() || e164);
    }
  }
  return [...seen.entries()].map(([e164, name]) => ({ name, e164 }));
}

/** Split a list into batches of `size` (the server takes at most 1,000 hashes per call). */
export function batches<T>(items: readonly T[], size = 1000): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
```

### Step 8 — Create `apps/mobile/lib/contact-hash.test.ts`

New file. Paste exactly:

```ts
// lib/contact-hash.test.ts — S4-C4
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/contact-hash.test.ts
//
// The phone's hash must equal the backend's hash, byte for byte (TAD §14.1).

import { createHash } from 'node:crypto';
import { batches, countryOf, hashE164, normalizeContacts, toE164 } from './contact-hash';

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) {
    console.error(`FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const SALT = 'test_salt_0123456789';
// Exactly what apps/backend/src/utils/phone-hash.ts does.
const backendHash = (e164: string) => createHash('sha256').update(SALT + e164).digest('hex');

check('India, no country code', toE164('98765 43210', 'IN') === '+919876543210');
check('India, with 0 prefix', toE164('098765-43210', 'IN') === '+919876543210');
check('India, +91 with spaces', toE164('+91 98765 43210', 'IN') === '+919876543210');
check('US number written with +1 on an Indian phone', toE164('+1 (650) 253-0000', 'IN') === '+16502530000');
check('short code is rejected', toE164('121', 'IN') === null);
check('letters are rejected', toE164('call me', 'IN') === null);
check('empty is rejected', toE164('   ', 'IN') === null);

check('own country from own number (+91)', countryOf('+919876543210') === 'IN');
check('own country from own number (+1)', countryOf('+16502530000') === 'US');
check('own country falls back to IN', countryOf(null) === 'IN');

check('hash equals the backend hash', hashE164('+919876543210', SALT) === backendHash('+919876543210'));
check('hash is 64 lowercase hex', /^[0-9a-f]{64}$/.test(hashE164('+16502530000', SALT)));
check('different salt -> different hash', hashE164('+919876543210', 'other') !== backendHash('+919876543210'));

let threw = false;
try {
  hashE164('+919876543210', '');
} catch {
  threw = true;
}
check('empty salt throws (never send unsalted hashes)', threw);

const normalized = normalizeContacts(
  [
    { name: 'Amma', numbers: ['98765 43210', '+91 98765 43210'] },
    { name: 'Amma (work)', numbers: ['098765 43210'] },
    { name: 'Bank', numbers: ['121'] },
    { name: '  ', numbers: ['+16502530000'] },
  ],
  'IN',
);
check('duplicates merged, first name wins', normalized.length === 2 && normalized[0]?.name === 'Amma', normalized);
check('blank name falls back to the number', normalized[1]?.name === '+16502530000', normalized);

const b = batches(Array.from({ length: 2501 }, (_, i) => i));
check('2,501 items -> batches of 1000, 1000, 501', b.length === 3 && b[2]?.length === 501);

console.log(`\ncontact-hash.test.ts: ${passed} checks passed`);
```

### Step 9 — Create `apps/mobile/lib/contacts-sync.ts`

New file. Paste exactly:

```ts
// lib/contacts-sync.ts
//
// S4-C4 — Contact discovery on the phone (TAD §14, PRD §5.4).
//
//   1. Read the address book (Contacts permission).
//   2. Normalise every number to E.164 and hash it: SHA-256(GLOBAL_SALT + E.164).
//   3. Send ONLY the hashes, in batches of 1,000, to POST /contacts/match.
//   4. Keep the matches on the phone, under the name from the address book.
//
// What never leaves the phone (TAD §14.5): raw numbers, contact names,
// how the address book is organised. The server also remembers WHICH users
// matched, so Sealine Web can show the same New Chat list (S4-B5).
//
// Saved per account in AsyncStorage (`sealine.contacts.v1.<userId>`) and
// wiped on logout (clearContacts).

import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Contacts from 'expo-contacts';
import * as SecureStore from 'expo-secure-store';
import { authPost } from './api';
import { batches, countryOf, hashE164, normalizeContacts, toE164, type NormalizedContact } from './contact-hash';

const SALT = process.env.EXPO_PUBLIC_GLOBAL_SALT ?? '';
const KEY_PREFIX = 'sealine.contacts.v1.';

/** A contact who is on Sealine. `name` is the address-book name (stays on the phone). */
export type SealineContact = { userId: string; name: string; e164: string };

export type ContactsState = {
  /** 'unknown' until checked; 'denied' = the user said no (manual entry only, PRD 7.2). */
  permission: 'unknown' | 'granted' | 'denied' | 'undetermined';
  syncing: boolean;
  error: string | null;
  syncedAt: number | null;
  onSealine: SealineContact[];
  /** Address-book entries that are NOT on Sealine (for "Invite"). Memory only. */
  notOnSealine: NormalizedContact[];
};

const EMPTY: ContactsState = {
  permission: 'unknown',
  syncing: false,
  error: null,
  syncedAt: null,
  onSealine: [],
  notOnSealine: [],
};

let state: ContactsState = EMPTY;
let loadedFor: string | null = null;
let ownNumber: string | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<ContactsState>): void {
  state = { ...state, ...patch };
  for (const l of [...listeners]) l();
}

export function getContactsState(): ContactsState {
  return state;
}

export function useContacts(): ContactsState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    getContactsState,
    getContactsState,
  );
}

async function currentUserId(): Promise<string | null> {
  return SecureStore.getItemAsync('userId');
}

async function save(userId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(
      KEY_PREFIX + userId,
      JSON.stringify({ syncedAt: state.syncedAt, onSealine: state.onSealine }),
    );
  } catch {
    /* storage full: the list still works until the app closes */
  }
}

/** Load the saved list for the logged-in account (fast, no network). */
export async function loadContacts(): Promise<void> {
  const userId = await currentUserId();
  if (!userId || loadedFor === userId) return;
  loadedFor = userId;
  try {
    const raw = await AsyncStorage.getItem(KEY_PREFIX + userId);
    const saved = raw ? (JSON.parse(raw) as { syncedAt?: number; onSealine?: SealineContact[] }) : null;
    if (saved && Array.isArray(saved.onSealine)) {
      set({ onSealine: saved.onSealine, syncedAt: saved.syncedAt ?? null });
    }
  } catch {
    /* corrupt: start empty */
  }
}

async function ownE164(): Promise<string | null> {
  if (ownNumber) return ownNumber;
  try {
    const p = await authPost<{ phoneNumber?: string }>('/profile/get');
    ownNumber = typeof p.phoneNumber === 'string' ? p.phoneNumber : null;
  } catch {
    ownNumber = null;
  }
  return ownNumber;
}

/** Ask for the Contacts permission (only when the user taps "Allow"). */
export async function requestContactsPermission(): Promise<boolean> {
  const { status } = await Contacts.requestPermissionsAsync();
  set({ permission: status === 'granted' ? 'granted' : 'denied' });
  return status === 'granted';
}

/** Find which address-book contacts are on Sealine. Safe to call often; one run at a time. */
export async function syncContacts(): Promise<void> {
  if (state.syncing) return;
  await loadContacts();
  const userId = await currentUserId();
  if (!userId) return;

  const perm = await Contacts.getPermissionsAsync();
  if (perm.status !== 'granted') {
    set({ permission: perm.canAskAgain ? 'undetermined' : 'denied' });
    return;
  }
  if (!SALT) {
    set({ permission: 'granted', error: 'Contact sync is not set up (EXPO_PUBLIC_GLOBAL_SALT is missing).' });
    return;
  }

  set({ permission: 'granted', syncing: true, error: null });
  try {
    const { data } = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers] });
    const own = await ownE164();
    const country = countryOf(own);
    const all = normalizeContacts(
      data.map((c) => ({
        name: c.name ?? '',
        numbers: (c.phoneNumbers ?? []).map((p) => p.number ?? '').filter(Boolean),
      })),
      country,
    ).filter((c) => c.e164 !== own);

    const byHash = new Map(all.map((c) => [hashE164(c.e164, SALT), c]));
    const found = new Map<string, SealineContact>();
    for (const batch of batches([...byHash.keys()])) {
      const r = await authPost<{ matches?: { phoneHash: string; userId: string; name: string }[] }>(
        '/contacts/match',
        { phoneHashes: batch },
      );
      for (const m of r.matches ?? []) {
        const local = byHash.get(m.phoneHash);
        if (local) found.set(m.userId, { userId: m.userId, name: local.name || m.name || local.e164, e164: local.e164 });
      }
    }
    const onSealine = [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
    const matchedNumbers = new Set(onSealine.map((c) => c.e164));
    set({
      syncing: false,
      syncedAt: Date.now(),
      onSealine,
      notOnSealine: all.filter((c) => !matchedNumbers.has(c.e164)).sort((a, b) => a.name.localeCompare(b.name)),
    });
    await save(userId);
  } catch (err) {
    set({ syncing: false, error: err instanceof Error && err.message === 'SESSION_ENDED' ? null : "Couldn't sync your contacts. Pull down to try again." });
  }
}

export type NumberLookup =
  | { kind: 'invalid' }
  | { kind: 'self' }
  | { kind: 'found'; contact: SealineContact }
  | { kind: 'not_on_sealine'; e164: string }
  | { kind: 'error' };

/**
 * PRD 7.2 / 7.4 — a number typed by hand. Uses the same match route with
 * one hash. A number that is on Sealine is added to the list.
 */
export async function lookupNumber(raw: string): Promise<NumberLookup> {
  const own = await ownE164();
  const e164 = toE164(raw, countryOf(own));
  if (!e164) return { kind: 'invalid' };
  if (e164 === own) return { kind: 'self' };
  if (!SALT) return { kind: 'error' };
  try {
    const r = await authPost<{ matches?: { userId: string; name: string }[] }>('/contacts/match', {
      phoneHashes: [hashE164(e164, SALT)],
    });
    const m = r.matches?.[0];
    if (!m) return { kind: 'not_on_sealine', e164 };
    const local = state.notOnSealine.find((c) => c.e164 === e164) ?? state.onSealine.find((c) => c.e164 === e164);
    const contact: SealineContact = { userId: m.userId, name: local?.name || m.name || e164, e164 };
    if (!state.onSealine.some((c) => c.userId === contact.userId)) {
      set({ onSealine: [...state.onSealine, contact].sort((a, b) => a.name.localeCompare(b.name)) });
      const userId = await currentUserId();
      if (userId) await save(userId);
    }
    return { kind: 'found', contact };
  } catch {
    return { kind: 'error' };
  }
}

/** The contact for a user id, if this phone knows them. */
export function contactFor(userId: string): SealineContact | undefined {
  return state.onSealine.find((c) => c.userId === userId);
}

/** Log out: forget everything (memory + storage). */
export async function clearContacts(): Promise<void> {
  state = EMPTY;
  loadedFor = null;
  ownNumber = null;
  for (const l of [...listeners]) l();
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(KEY_PREFIX)));
  } catch {
    /* ignore */
  }
}
```

### Step 10 — Create `apps/mobile/lib/local-data.ts`

New file. Paste exactly:

```ts
// lib/local-data.ts
//
// S4-C4 — Everything this phone keeps for the logged-in account, wiped in
// one call when the account logs out or is logged out (PRD 5.3).

import { clearContacts } from './contacts-sync';

export async function clearLocalData(): Promise<void> {
  await clearContacts();
}
```

### Step 11 — Replace `apps/mobile/hooks/useSession.ts`

Delete everything in the file and paste exactly:

```ts
// hooks/useSession.ts
// §7.3 — Resume-time session validation + session management.
//
// On every foreground transition, the very first network call is
// checkSessionValidity against /session/check. If the backend says
// revokedAt is set (another device logged in while we were offline),
// we silently log out — same as receiving a force_logout push.
//
// SECURITY: userId is never sent in request bodies — the backend
// derives it from the verified JWT access token.

import { useState, useEffect, useRef } from 'react';
import { onboardingApi } from '@/api/onboardingApi';
import { router } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { Platform, AppState, AppStateStatus } from 'react-native';
import { clearLocalData } from '@/lib/local-data';

const getDeviceName = (): string => {
  const platform = Platform.OS === 'ios' ? 'iPhone' : 'Android';
  return `${platform} ${Platform.OS === 'ios' ? '' : 'Device'}`;
};

export const useSession = () => {
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [displayPhone, setDisplayPhone] = useState<string | null>(null);
  const [sessionValid, setSessionValid] = useState(true);
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);

  const appState = useRef(AppState.currentState);

  // ── §7.3: Resume-time validation ──
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next: AppStateStatus) => {
      if (appState.current.match(/background/) && next === 'active') {
        checkSession();
      }
      appState.current = next;
    });

    return () => sub.remove();
  }, [userId, deviceId]);

  // Initialize session on mount
  useEffect(() => {
    initializeSession();
  }, []);

  const initializeSession = async () => {
    try {
      const storedUserId = await SecureStore.getItemAsync('userId');
      const storedDeviceId = await SecureStore.getItemAsync('deviceId');
      const storedAccessToken = await SecureStore.getItemAsync('accessToken');

      if (storedUserId && storedDeviceId && storedAccessToken) {
        setUserId(storedUserId);
        setDeviceId(storedDeviceId);
        const storedDisplayPhone = await SecureStore.getItemAsync('displayPhone');
        if (storedDisplayPhone) setDisplayPhone(storedDisplayPhone);
        const alive = await validateSession(storedDeviceId);
        // A stored session that validates is authenticated. Without this the
        // app only learned it was logged in through createSession(), so a cold
        // start with valid tokens looked signed-out to every consumer of this
        // hook (including the force_logout socket).
        if (alive) setIsAuthenticated(true);
      } else if (storedUserId || storedDeviceId) {
        await SecureStore.deleteItemAsync('userId');
        await SecureStore.deleteItemAsync('deviceId');
        await SecureStore.deleteItemAsync('accessToken');
        await SecureStore.deleteItemAsync('refreshToken');
      }
    } catch (error) {
      console.error('Failed to initialize session:', error);
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * §7.3 — Core validation logic. Returns true if session is alive.
   * Backend derives userId from JWT — only deviceId is sent.
   */
  const validateSession = async (did: string): Promise<boolean> => {
    try {
      const result = await onboardingApi.checkSessionValidity({
        deviceId: did,
      });

      if (!result.isValid) {
        await silentLogout();
        return false;
      }

      setSessionValid(true);
      setSessionMessage(null);
      return true;
    } catch (error) {
      console.warn('Session check failed (network?):', error);
      return true;
    }
  };

  /**
   * §7.3 — Silent logout for an OLD device (PRD 5.2/5.3).
   * Used by the force_logout push AND by the resume-time check.
   * NO alert, NO message, NO navigation here: setting isAuthenticated to
   * false lets the AuthGate in app/_layout.tsx send the phone back to the
   * SPLASH screen by itself.
   */
  const silentLogout = async () => {
    await clearLocalData(); // S4-C4: contacts (S4-C5: chats) of this account
    await SecureStore.deleteItemAsync('userId');
    await SecureStore.deleteItemAsync('deviceId');
    await SecureStore.deleteItemAsync('accessToken');
    await SecureStore.deleteItemAsync('refreshToken');
    await SecureStore.deleteItemAsync('displayPhone');
    setSessionValid(false);
    setSessionMessage(null);
    setIsAuthenticated(false);
    setUserId(null);
    setDeviceId(null);
    setDisplayPhone(null);
  };

  const checkSession = async () => {
    if (!deviceId) return;
    await validateSession(deviceId);
  };

  /**
   * ONB-1.7: Create a new session for the current device.
   * Uses the refresh token from SecureStore to authenticate the handoff.
   */
  const createSession = async (newUserId: string) => {
    try {
      // Reuse the device id the server issued at OTP verify. The server is the
      // authority for device identity (devices.id is a uuid) and echoes it
      // back; only mint a placeholder when this install has none yet.
      const requestedDeviceId =
        deviceId ??
        (await SecureStore.getItemAsync('deviceId')) ??
        `device_${Date.now()}_${Math.random().toString(36).substring(7)}`;
      const deviceName = getDeviceName();
      const platform = Platform.OS === 'ios' ? 'ios' : 'android';

      // Get the refresh token — the handoff endpoint validates it server-side
      const refreshToken = await SecureStore.getItemAsync('refreshToken');

      const result = await onboardingApi.handleLoginHandoff({
        refreshToken: refreshToken ?? '',
        deviceInfo: {
          deviceId: requestedDeviceId,
          deviceName,
          platform,
        },
      });

      const newDeviceId = result.deviceId;

      await SecureStore.setItemAsync('userId', newUserId);
      await SecureStore.setItemAsync('deviceId', newDeviceId);

      setUserId(newUserId);
      setDeviceId(newDeviceId);
      setIsAuthenticated(true);
      setSessionValid(true);
      setSessionMessage(result.message);

      return result.message;
    } catch (error) {
      console.error('Failed to create session:', error);
      throw error;
    }
  };

  const logout = async () => {
    await clearLocalData();
    await SecureStore.deleteItemAsync('userId');
    await SecureStore.deleteItemAsync('deviceId');
    await SecureStore.deleteItemAsync('accessToken');
    await SecureStore.deleteItemAsync('refreshToken');
    await SecureStore.deleteItemAsync('displayPhone');
    setIsAuthenticated(false);
    setUserId(null);
    setDeviceId(null);
    setDisplayPhone(null);
    setSessionValid(false);
    router.replace('/phone-entry');
  };

  /** Re-read SecureStore and re-validate — call after a login writes tokens. */
  const refreshSession = initializeSession;

  return {
    isLoading,
    isAuthenticated,
    userId,
    deviceId,
    displayPhone,
    sessionValid,
    sessionMessage,
    createSession,
    checkSession,
    logout,
    silentLogout,
    refreshSession,
  };
};
```

### Step 12 — Replace `apps/mobile/providers/SessionProvider.tsx`

Delete everything in the file and paste exactly:

```tsx
// providers/SessionProvider.tsx
// §7.3 — Root provider. Wires session management + force_logout socket
// so both are active from the moment the app mounts.
import React, { createContext, useContext, useEffect, ReactNode } from 'react';
import { useSession } from '@/hooks/useSession';
import { useForceLogout } from '@/hooks/useForceLogout';
import { onSessionEnded } from '@/lib/api';

type SessionContextType = ReturnType<typeof useSession>;

const SessionContext = createContext<SessionContextType | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useSession();

  // When a force_logout arrives (handoff on another device), the session
  // is cleared silently and AuthGate (app/_layout.tsx) shows the splash.
  useForceLogout(session.userId, session.deviceId, session.silentLogout);

  // S4-C4: the refresh token was refused (lib/api.ts) -> same silent logout.
  const { silentLogout } = session;
  useEffect(() => onSessionEnded(() => void silentLogout()), [silentLogout]);

  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSessionContext() {
  const context = useContext(SessionContext);
  if (context === undefined) {
    throw new Error('useSessionContext must be used within a SessionProvider');
  }
  return context;
}
```

### Step 13 — Replace `apps/mobile/app/new-chat.tsx`

Delete everything in the file and paste exactly:

```tsx
// app/new-chat.tsx
//
// S4-C4 — New chat (Phase 4 prototype, screen "newchat"), now with real data:
//   ← New chat
//   "Search name or number" box
//   "New group" row
//   ON SEALINE        — your address-book contacts who use Sealine (PRD 7.1, 7.3)
//   INVITE TO SEALINE — address-book contacts who don't (PRD 7.4)
//
// - Contacts permission not given yet: an "Allow contacts" card (PRD 7.2).
//   Refused: manual number entry still works, with an inline prompt to
//   turn Contacts on in Settings. Never a hard block (PRD 5.3).
// - A typed number: "Check this number" -> on Sealine: open the chat;
//   not on Sealine: "Invite via SMS". The app never sends the SMS itself:
//   it opens the phone's Messages app with the text filled in (PRD 7.4).
// - Pull down to sync again.

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  RefreshControl,
  SectionList,
  StatusBar,
  StatusBarStyle,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as SMS from 'expo-sms';
import { useThemeContext } from '@/providers/ThemeProvider';
import { ChatAvatar } from '@/components/chat-avatar';
import {
  lookupNumber,
  requestContactsPermission,
  syncContacts,
  useContacts,
  type NumberLookup,
  type SealineContact,
} from '@/lib/contacts-sync';
import type { NormalizedContact } from '@/lib/contact-hash';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

const INVITE_TEXT = "Hi! I'm using Sealine for private messaging. Install it so we can chat.";

type Row =
  | { kind: 'sealine'; contact: SealineContact }
  | { kind: 'invite'; contact: NormalizedContact };

function looksLikeNumber(q: string): boolean {
  return (q.match(/\d/g) ?? []).length >= 6 && /^[+\d\s()-]+$/.test(q);
}

async function invite(e164: string): Promise<void> {
  if (!(await SMS.isAvailableAsync())) {
    Alert.alert('Messages not available', 'This device cannot send SMS.');
    return;
  }
  await SMS.sendSMSAsync([e164], INVITE_TEXT);
}

function openChat(contact: SealineContact) {
  // Replace, so Back from the conversation returns to the Chats list.
  router.replace({ pathname: '/chat/[chatId]', params: { chatId: contact.userId, name: contact.name } });
}

export default function NewChatScreen() {
  const { colors } = useThemeContext();
  const contacts = useContacts();
  const [query, setQuery] = useState('');
  const [checking, setChecking] = useState(false);
  const [lookup, setLookup] = useState<NumberLookup | null>(null);

  useEffect(() => {
    void syncContacts();
  }, []);

  // A new query clears the last number check.
  useEffect(() => setLookup(null), [query]);

  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const numberMode = looksLikeNumber(query.trim());

  const sections = useMemo(() => {
    const match = (name: string, e164: string) =>
      !q || name.toLowerCase().includes(q) || (digits.length >= 3 && e164.replace(/\D/g, '').includes(digits));
    const on: Row[] = contacts.onSealine.filter((c) => match(c.name, c.e164)).map((c) => ({ kind: 'sealine', contact: c }));
    const inv: Row[] = contacts.notOnSealine
      .filter((c) => match(c.name, c.e164))
      .map((c) => ({ kind: 'invite', contact: c }));
    const out: { title: string; data: Row[] }[] = [];
    if (on.length) out.push({ title: 'ON SEALINE', data: on });
    if (inv.length) out.push({ title: 'INVITE TO SEALINE', data: inv });
    return out;
  }, [contacts.onSealine, contacts.notOnSealine, q, digits]);

  const checkNumber = async () => {
    if (checking) return;
    setChecking(true);
    const r = await lookupNumber(query);
    setChecking(false);
    if (r.kind === 'found') {
      openChat(r.contact);
      return;
    }
    setLookup(r);
  };

  const allowContacts = async () => {
    if (await requestContactsPermission()) await syncContacts();
  };

  const header = (
    <>
      {!q ? (
        <TouchableOpacity
          style={styles.row}
          activeOpacity={0.6}
          onPress={() => Alert.alert('New group', 'Groups are coming in a later update.')}
        >
          <View style={[styles.actionIcon, { backgroundColor: colors.accentDim }]}>
            <Ionicons name="people-outline" size={20} color={colors.accent} />
          </View>
          <Text style={[styles.name, { color: colors.text }]}>New group</Text>
        </TouchableOpacity>
      ) : null}

      {contacts.permission === 'undetermined' ? (
        <View style={[styles.card, { backgroundColor: colors.searchBg }]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>Find your contacts on Sealine</Text>
          <Text style={[styles.cardText, { color: colors.textDim }]}>
            Only scrambled (hashed) numbers are checked. Names and numbers stay on your phone.
          </Text>
          <TouchableOpacity style={[styles.btn, { backgroundColor: colors.accent }]} onPress={allowContacts}>
            <Text style={styles.btnText}>Allow contacts</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {contacts.permission === 'denied' ? (
        <View style={[styles.card, { backgroundColor: colors.searchBg }]}>
          <Text style={[styles.cardText, { color: colors.textDim }]}>
            Contacts access is off. Type a phone number above to start a chat, or turn Contacts on in Settings.
          </Text>
          <TouchableOpacity onPress={() => void Linking.openSettings()}>
            <Text style={[styles.link, { color: colors.accent }]}>Open Settings</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {contacts.error ? <Text style={[styles.error, { color: colors.textDim }]}>{contacts.error}</Text> : null}

      {numberMode ? (
        <View style={[styles.card, { backgroundColor: colors.searchBg }]}>
          {lookup?.kind === 'not_on_sealine' ? (
            <>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{lookup.e164} isn&apos;t on Sealine</Text>
              <TouchableOpacity style={[styles.btn, { backgroundColor: colors.accent }]} onPress={() => void invite(lookup.e164)}>
                <Text style={styles.btnText}>Invite via SMS</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: colors.accent }]}
                onPress={checkNumber}
                disabled={checking}
                accessibilityLabel="Check this number"
              >
                {checking ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Check this number</Text>}
              </TouchableOpacity>
              {lookup?.kind === 'invalid' ? (
                <Text style={[styles.cardText, { color: colors.textDim }]}>That doesn&apos;t look like a valid phone number.</Text>
              ) : null}
              {lookup?.kind === 'self' ? (
                <Text style={[styles.cardText, { color: colors.textDim }]}>That&apos;s your own number.</Text>
              ) : null}
              {lookup?.kind === 'error' ? (
                <Text style={[styles.cardText, { color: colors.textDim }]}>Couldn&apos;t check the number. Try again.</Text>
              ) : null}
            </>
          )}
        </View>
      ) : null}
    </>
  );

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />

      <View style={styles.backRow}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.backTitle, { color: colors.text }]}>New chat</Text>
      </View>

      <View style={[styles.search, { backgroundColor: colors.searchBg }]}>
        <Ionicons name="search" size={16} color={colors.textDim} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          placeholder="Search name or number"
          placeholderTextColor={colors.textDim}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          onSubmitEditing={() => {
            if (numberMode) void checkNumber();
          }}
        />
        {q ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={16} color={colors.textDim} />
          </TouchableOpacity>
        ) : null}
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(item) => (item.kind === 'sealine' ? `s-${item.contact.userId}` : `i-${item.contact.e164}`)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl refreshing={contacts.syncing} onRefresh={() => void syncContacts()} tintColor={colors.accent} />
        }
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) => (
          <Text style={[styles.sectionLabel, { color: colors.textDim }]}>{section.title}</Text>
        )}
        renderItem={({ item }) =>
          item.kind === 'sealine' ? (
            <TouchableOpacity style={styles.row} activeOpacity={0.6} onPress={() => openChat(item.contact)}>
              <ChatAvatar name={item.contact.name} size={38} />
              <View style={styles.meta}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                  {item.contact.name}
                </Text>
                <Text style={[styles.sub, { color: colors.textDim }]}>On Sealine</Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View style={styles.row}>
              <ChatAvatar name={item.contact.name} size={38} />
              <View style={styles.meta}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                  {item.contact.name}
                </Text>
                <Text style={[styles.sub, { color: colors.textDim }]}>{item.contact.e164}</Text>
              </View>
              <TouchableOpacity onPress={() => void invite(item.contact.e164)} hitSlop={8}>
                <Text style={[styles.link, { color: colors.accent }]}>Invite</Text>
              </TouchableOpacity>
            </View>
          )
        }
        ListEmptyComponent={
          contacts.syncing ? (
            <View style={styles.empty}>
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : contacts.permission === 'granted' ? (
            <View style={styles.empty}>
              <Text style={[styles.emptyText, { color: colors.textDim }]}>
                {q ? 'No contact matches that.' : 'None of your contacts are on Sealine yet.'}
              </Text>
            </View>
          ) : null
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 12,
  },
  backTitle: { fontSize: 19, fontFamily: FONTS.heading },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    marginBottom: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: FONTS.body,
    paddingVertical: Platform.OS === 'ios' ? 11 : 8,
  },
  listContent: { paddingHorizontal: 8, paddingBottom: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 16,
  },
  actionIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  meta: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: FONTS.bodyMedium },
  sub: { fontSize: 12.5, fontFamily: FONTS.body, marginTop: 2 },
  sectionLabel: {
    fontSize: 10.5,
    letterSpacing: 0.5,
    fontFamily: FONTS.bodyMedium,
    paddingHorizontal: 12,
    paddingTop: 16,
    paddingBottom: 8,
  },
  card: { marginHorizontal: 12, marginTop: 8, padding: 14, borderRadius: 14, gap: 10 },
  cardTitle: { fontSize: 14.5, fontFamily: FONTS.bodyMedium },
  cardText: { fontSize: 13, fontFamily: FONTS.body, lineHeight: 19 },
  btn: { borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 14, fontFamily: FONTS.bodyMedium },
  link: { fontSize: 14, fontFamily: FONTS.bodyMedium },
  error: { fontSize: 12.5, fontFamily: FONTS.body, paddingHorizontal: 12, paddingTop: 8 },
  empty: { paddingTop: 40, paddingHorizontal: 30, alignItems: 'center' },
  emptyText: { fontSize: 13, fontFamily: FONTS.body, textAlign: 'center', lineHeight: 19 },
});
```

### Step 14 — Create `apps/mobile/scripts/contacts-e2e.ts`

New file. Paste exactly:

```ts
/**
 * S4-C4 — Contact sync end-to-end test against a RUNNING backend (LOCAL database).
 *
 * Runs the phone's OWN code (lib/contact-hash.ts) on a fake address book with
 * numbers written the way people save them, sends the hashes to
 * POST /contacts/match exactly like lib/contacts-sync.ts, and checks the result.
 *
 * Run from the repo root (same values as apps/backend/.env):
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."; $env:GLOBAL_SALT="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/contacts-e2e.ts
 */
import { batches, countryOf, hashE164, normalizeContacts } from '../lib/contact-hash';
import { check, finish, linkBrowser, phoneLogin, post, randomPhone, requireSecret } from '../../web/scripts/e2e-helpers';

const SALT = process.env.GLOBAL_SALT ?? '';

/** "+919612345678" -> "96123 45678" (how an Indian contact is usually saved). */
function local(e164: string): string {
  const d = e164.slice(3);
  return `${d.slice(0, 5)} ${d.slice(5)}`;
}

async function main() {
  requireSecret();
  if (!SALT) {
    console.error('Set GLOBAL_SALT first (same value as the backend).');
    process.exit(2);
  }
  console.log('S4-C4 contact sync end-to-end test\n');

  const me = await phoneLogin(randomPhone(), 'Mervin Tester');
  const friend = await phoneLogin(randomPhone(), 'Krisha Tester');
  const stranger = randomPhone(); // not on Sealine

  const addressBook = [
    { name: 'Krisha (college)', numbers: [local(friend.phone)] },
    { name: 'Krisha again', numbers: ['+91 ' + local(friend.phone)] },
    { name: 'Uncle', numbers: [stranger] },
    { name: 'Me', numbers: [me.phone] },
    { name: 'Bank', numbers: ['121'] },
  ];
  const all = normalizeContacts(addressBook, countryOf(me.phone)).filter((c) => c.e164 !== me.phone);
  check('address book -> 2 distinct valid numbers (own number and short code dropped)', all.length === 2, all);

  const byHash = new Map(all.map((c) => [hashE164(c.e164, SALT), c]));
  const found: { userId: string; name: string }[] = [];
  for (const batch of batches([...byHash.keys()])) {
    const r = await post('/contacts/match', { phoneHashes: batch }, me.accessToken);
    check('match -> 200', r.status === 200, r);
    for (const m of r.json.matches ?? []) {
      const localEntry = byHash.get(m.phoneHash);
      if (localEntry) found.push({ userId: m.userId, name: localEntry.name });
    }
  }
  check('the friend is found (phone hash == server hash)', found.length === 1 && found[0]?.userId === friend.userId, found);
  check('shown under the ADDRESS-BOOK name, not the profile name', found[0]?.name === 'Krisha (college)', found);

  // Manual entry: the stranger
  let r = await post('/contacts/match', { phoneHashes: [hashE164(stranger, SALT)] }, me.accessToken);
  check('manual entry of a number not on Sealine -> no match (invite case)', r.status === 200 && r.json.matches.length === 0, r);

  // Sealine Web sees the same people (S4-B5)
  const web = await linkBrowser(me);
  r = await post('/contacts/synced', {}, web.accessToken);
  check('the linked browser lists the friend', r.status === 200 && r.json.contacts?.[0]?.userId === friend.userId, r);

  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

### Step 15 — Run the checks

```
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm --filter sealine-mobile exec tsc --noEmit
cd apps/mobile
npx expo export --platform android --output-dir ../../tmp-export
cd ../..
Remove-Item -Recurse -Force tmp-export
```

✅ No errors anywhere (old warnings are fine). `tsc` prints nothing. The export ends with `Exported:` — that proves the app bundles with the new code.

### Step 16 — Run the end-to-end test (LOCAL database)

Terminal 1 (your `apps/backend/.env` must point at your **LOCAL** Postgres, never Supabase):

```
pnpm --filter @wpt/backend dev
```

Terminal 2 (PowerShell), the same values as in `apps/backend/.env`:

```
$env:SMS_GATEWAY_WEBHOOK_SECRET="<same as backend .env>"
$env:GLOBAL_SALT="<same as backend .env>"
pnpm --filter sealine-mobile exec tsx scripts/contacts-e2e.ts
```

✅ `6 passed, 0 failed`. It runs the phone's own hashing code on a fake address book (numbers written as `96123 45678`, `+91 96123 45678`, a short code, your own number) against the real backend, and checks Sealine Web sees the same contact.

### Step 17 — Test on two phones (record this)

Two phones (or one phone + an Android emulator), both with Expo Go, on the same Wi-Fi as your laptop. In `apps/mobile/.env`: `EXPO_PUBLIC_BACKEND_URL=http://<laptop LAN IP>:4000` and `EXPO_PUBLIC_GLOBAL_SALT=<same as the backend's GLOBAL_SALT>`. Start the backend, then `cd apps/mobile` and `npx expo start`. Log in on each phone with a different number. Save phone B's number in phone A's contacts in a local format (no +91), and save one number that is NOT on Sealine.

1. Phone A › New chat. ✅ The "Allow contacts" card. Tap it, allow.
2. ✅ Phone B appears under ON SEALINE with the name **from A's address book**. ✅ The other number is under INVITE TO SEALINE.
3. Tap **Invite**. ✅ Messages opens with the invite text filled in; nothing is sent until you press send.
4. Type phone B's number in the search, tap **Check this number**. ✅ Opens the chat with B.
5. Type a number that isn't on Sealine, tap **Check this number**. ✅ "isn't on Sealine" + **Invite via SMS**.
6. Type `12345`. ✅ "That doesn't look like a valid phone number."
7. Phone settings › Apps › Expo Go › Permissions: turn Contacts **off**. Reopen New chat. ✅ "Contacts access is off…" + Open Settings; typing a number still works.
8. Log out (Settings) and log in again. ✅ New chat starts empty, then syncs again (the list was wiped on logout).
9. Sealine Web linked to phone A › New chat. ✅ Phone B is listed there too.

No real phone numbers visible in the video (blur them).

### Step 18 — Commit, push, PR, merge

```
git add -A
git status
```

✅ `git status` lists only the files in the steps above (plus `pnpm-lock.yaml`, since this page installs packages). If anything else shows (`.env`, videos, notes), run `git restore --staged <file>` for it.

```
git commit -m "S4-C4: contacts sync end to end"
git push -u origin s4/c4-contacts
```

Open the PR into `main`. Your teammate reviews it against this page and approves. Merge it.

## DONE WHEN

C3 merged · C4 PR merged · `contacts-e2e` 6 passed (screenshot) · `pnpm --filter sealine-mobile test` passes · video of the two-phone test (items 1–9) on the card.

| Field | Detail |
| --- | --- |
| Task number | S4-C5 |
| Task name | 1:1 conversation: send and receive through the relay and the live connection |
| Team | Team Charlie (Mervin & Krisha) |
| Track | Mobile |
| Sprint | Sprint 4 |
| Priority | Must have |
| Due | 7 Dec 2026, 11:59 PM (passed — finish as soon as possible) |
| Branch | `s4/c5-conversation` |
| Depends on | S4-C4 merged · S4-B6 merged (the backend sends `senderUserId` with every message) |
| Blocks | S4-C6 |
| Planka card | S4-C5 — 1:1 conversation screen |

---

# S4-C5 — 1:1 conversation — Helping Doc

## WHAT YOU ARE BUILDING

The real conversation screen, and the Chats tab filled with real chats.

**Send (TAD §9.2):** the message appears at once with a **green clock**, online or offline, and goes into an outbox. The outbox sends it:  
`POST /relay/send { clientMessageId, recipientUserId, ciphertext, messageType: "text" }`  
The same `clientMessageId` (a v4 UUID) is used on every retry, so the server never stores a message twice. While the connection is down, the message stays green and waits (TAD §9.3). Refused by the server (blocked, too long) → red clock.

**Receive:** messages arrive on the live connection (socket event `message`), including the ones queued while the phone was offline (the backend sends them as soon as the socket connects). Each one is decrypted, saved, **then** acknowledged (`/relay/ack`). If the ack is lost, the backend sends it again and the duplicate is ignored.

**Same format as Sealine Web (S4-B6)** — a phone and a browser can talk to each other. The ciphertext is `encryptForDevice()` from `@wpt/crypto/message-crypto` (the STUB for now) over the plain text.

**History lives only on the phone** (the server deletes a message once delivered, PRD §5.17): saved per account in AsyncStorage (`sealine.chats.v1.<userId>`), wiped on logout.

**How the code is split** (so the hard part is tested without a phone):

- `lib/conversation-store.ts`: all chats and messages. Pure TypeScript, unit-tested.
- `lib/messaging-engine.ts`: outbox, receive, ack. Pure TypeScript; `scripts/messaging-e2e.ts` runs it against the real backend with two "phones" over real sockets.
- `lib/messaging.ts`: plugs the engine into the app (AsyncStorage, the Chats tab, crypto, expo-crypto UUIDs).
- `lib/realtime.ts`: **one** socket for the whole app. `useForceLogout` now uses it too. Two sockets would deliver every message twice. Every reconnect sends the newest token; an expired token is refreshed.
- `app/chat/[chatId].tsx`: the screen. The header says **"Test mode: not encrypted yet"** while the crypto is the stub.

S4-C6 adds grey/blue circles, read receipts, tap-to-retry and the "Reconnecting…" strip.

## STEPS

### Step 1 — Start a clean branch from main

```
git checkout main
git pull origin main
git checkout -b s4/c5-conversation
pnpm install
```

### Step 2 — Install one package

```
pnpm --filter sealine-mobile add expo-crypto@~15.0.9
```

✅ `apps/mobile/package.json` lists `"expo-crypto": "~15.0.9"` (for `randomUUID()`; React Native has no built-in one).

### Step 3 — Add the new unit test to the `test` script

In `apps/mobile/package.json`, replace the whole `"test"` line with:

```json
        "test": "tsx lib/chat-list.test.ts && tsx lib/legal-navigation.test.ts && tsx lib/link-code.test.ts && tsx lib/session-alerts.test.ts && tsx lib/verify-flow.test.ts && tsx lib/contact-hash.test.ts && tsx lib/conversation-store.test.ts"
```

### Step 4 — Create `apps/mobile/lib/conversation-store.ts`

New file. Paste exactly:

```ts
// lib/conversation-store.ts
//
// S4-C5 — Every 1:1 conversation on this phone, with its messages.
// No React and no React Native here, so it can be unit-tested with tsx.
//
// The server deletes a message as soon as it is delivered (TAD §9.2, PRD
// §5.17): chat history lives ONLY on the phone. lib/messaging.ts saves this
// state in AsyncStorage per account and mirrors a summary of every chat into
// lib/chat-store.ts, which the Chats tab (S4-C3) draws.

import type { ChatSummary, MessageStatus } from './chat-list';

export type ChatMessage = {
  /** clientMessageId (v4 uuid): the same id on the sender and the receiver. */
  id: string;
  mine: boolean;
  text: string;
  /** ms since 1970: written (mine) or created on the server (theirs). */
  at: number;
  /** Mine only: PRD §5.5 red clock / green clock / grey circle / blue circle. */
  status?: MessageStatus;
  /** Mine only: written but not accepted by the server yet (the outbox). */
  queued?: boolean;
  /** Theirs only: needed for the read receipt (S4-C6). */
  senderDeviceId?: string;
  /** Theirs only: the read receipt was sent (S4-C6). */
  readReported?: boolean;
};

export type Conversation = {
  partnerUserId: string;
  name: string;
  messages: ChatMessage[];
  unread: number;
  /** ms since 1970 of the last message, or when the chat was opened. */
  updatedAt: number;
};

export type ConversationState = { chats: Record<string, Conversation> };

export const EMPTY_STATE: ConversationState = { chats: {} };

type Listener = () => void;

export function createConversationStore(initial: ConversationState = EMPTY_STATE) {
  let state = initial;
  const listeners = new Set<Listener>();

  const commit = (next: ConversationState) => {
    state = next;
    for (const l of [...listeners]) l();
  };
  const put = (c: Conversation) => commit({ chats: { ...state.chats, [c.partnerUserId]: c } });

  return {
    get: () => state,
    /** Replace everything (loaded from storage, or logout). */
    reset(next: ConversationState = EMPTY_STATE) {
      commit(next);
    },
    subscribe(l: Listener): () => void {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },

    /** Create the chat if needed; update the name when a better one is known. */
    ensure(partnerUserId: string, name: string, now: number): Conversation {
      const c = state.chats[partnerUserId];
      if (c) {
        if (name && c.name !== name) {
          const updated = { ...c, name };
          put(updated);
          return updated;
        }
        return c;
      }
      const created: Conversation = { partnerUserId, name, messages: [], unread: 0, updatedAt: now };
      put(created);
      return created;
    },

    /** Add a message. Returns false (and changes nothing) for a duplicate id. */
    add(partnerUserId: string, name: string, m: ChatMessage, countUnread: boolean): boolean {
      const c = state.chats[partnerUserId] ?? this.ensure(partnerUserId, name, m.at);
      if (c.messages.some((x) => x.id === m.id)) return false;
      const messages = [...c.messages, m].sort((a, b) => a.at - b.at);
      put({ ...c, messages, unread: countUnread ? c.unread + 1 : c.unread, updatedAt: Math.max(c.updatedAt, m.at) });
      return true;
    },

    update(partnerUserId: string, id: string, patch: Partial<ChatMessage>): boolean {
      const c = state.chats[partnerUserId];
      if (!c) return false;
      let found = false;
      const messages = c.messages.map((m) => {
        if (m.id !== id) return m;
        found = true;
        return { ...m, ...patch };
      });
      if (found) put({ ...c, messages });
      return found;
    },

    /** PRD 6.3: the unread badge clears when the chat is opened. */
    clearUnread(partnerUserId: string): void {
      const c = state.chats[partnerUserId];
      if (c && c.unread > 0) put({ ...c, unread: 0 });
    },

    findMine(id: string): { partnerUserId: string; message: ChatMessage } | null {
      for (const c of Object.values(state.chats)) {
        const message = c.messages.find((m) => m.mine && m.id === id);
        if (message) return { partnerUserId: c.partnerUserId, message };
      }
      return null;
    },

    /** Outbox, oldest first. */
    queued(): { partnerUserId: string; message: ChatMessage }[] {
      const out: { partnerUserId: string; message: ChatMessage }[] = [];
      for (const c of Object.values(state.chats)) {
        for (const m of c.messages) if (m.mine && m.queued) out.push({ partnerUserId: c.partnerUserId, message: m });
      }
      return out.sort((a, b) => a.message.at - b.message.at);
    },
  };
}

export type ConversationStore = ReturnType<typeof createConversationStore>;

/** One Chats-list row per conversation (the shape S4-C3's list draws). */
export function toSummaries(state: ConversationState): ChatSummary[] {
  return Object.values(state.chats).map((c) => {
    const last = c.messages[c.messages.length - 1];
    return {
      id: c.partnerUserId,
      name: c.name,
      lastMessagePreview: last ? last.text : '',
      lastMessageAt: last ? last.at : null,
      lastMessageFromMe: !!last?.mine,
      lastMessageStatus: last?.mine ? last.status ?? 'sent' : null,
      unreadCount: c.unread,
    };
  });
}
```

### Step 5 — Create `apps/mobile/lib/conversation-store.test.ts`

New file. Paste exactly:

```ts
// lib/conversation-store.test.ts — S4-C5
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/conversation-store.test.ts

import { createConversationStore, toSummaries } from './conversation-store';

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) {
    console.error(`FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const s = createConversationStore();
let changes = 0;
s.subscribe(() => changes++);

s.ensure('u1', 'Asha', 1000);
check('ensure creates an empty chat', s.get().chats.u1?.messages.length === 0);
check('empty chat row: no time, no preview', toSummaries(s.get())[0]?.lastMessageAt === null);

check('add mine', s.add('u1', 'Asha', { id: 'm1', mine: true, text: 'hi', at: 2000, status: 'sent', queued: true }, false));
check('duplicate id ignored', !s.add('u1', 'Asha', { id: 'm1', mine: true, text: 'again', at: 2001 }, false));
check('add theirs, counted unread', s.add('u1', 'Asha', { id: 'm0', mine: false, text: 'earlier', at: 1500 }, true));
check('messages kept in time order', s.get().chats.u1?.messages.map((m) => m.id).join() === 'm0,m1');
check('unread 1', s.get().chats.u1?.unread === 1);
check('outbox lists the queued message', s.queued().map((q) => q.message.id).join() === 'm1');
check('findMine finds by id', s.findMine('m1')?.partnerUserId === 'u1');
check('findMine ignores their messages', s.findMine('m0') === null);

s.update('u1', 'm1', { queued: false, status: 'delivered' });
check('update changes one message', s.get().chats.u1?.messages[1]?.status === 'delivered' && s.queued().length === 0);
s.clearUnread('u1');
check('clearUnread', s.get().chats.u1?.unread === 0);

const row = toSummaries(s.get())[0];
check('row shows the last message + its status', row?.lastMessagePreview === 'hi' && row.lastMessageFromMe && row.lastMessageStatus === 'delivered', row);
check('ensure with a better name renames', s.ensure('u1', 'Asha K', 0).name === 'Asha K');
check('listeners were told about changes', changes > 5);
s.reset();
check('reset empties everything', Object.keys(s.get().chats).length === 0);

console.log(`\nconversation-store.test.ts: ${passed} checks passed`);
```

### Step 6 — Create `apps/mobile/lib/messaging-engine.ts`

New file. Paste exactly:

```ts
// lib/messaging-engine.ts
//
// S4-C5 — Sending and receiving 1:1 text messages. Pure TypeScript: the
// phone-only parts (storage, socket, crypto, API) are passed in, so the
// same engine is tested against a real backend with tsx
// (scripts/messaging-e2e.ts). lib/messaging.ts wires it into the app.
//
// Message format — the SAME as Sealine Web (S4-B6), so phone <-> web works:
//   POST /relay/send { clientMessageId (v4 uuid), recipientUserId, ciphertext, messageType: "text" }
//   ciphertext = encryptForDevice() of the plain text (@wpt/crypto, via lib/message-crypto.ts)
//   the receiver gets socket "message" { id, senderDeviceId, senderUserId, ciphertext, clientMessageId, ... }
//
// Send (TAD §9.2): saved at once with a GREEN CLOCK, online or offline, then
// sent from the outbox. Every retry reuses the same clientMessageId, so the
// server never stores it twice. While the connection is down the message
// stays green and waits (TAD §9.3).
//
// Receive: decrypt, save, THEN acknowledge (/relay/ack). If the ack is lost
// the backend sends the message again on the next connect, and the store
// ignores the duplicate. Messages queued while the phone was offline arrive
// on the socket as soon as it connects.

import type { ConversationStore, ChatMessage } from './conversation-store';

export type SocketLike = {
  readonly connected: boolean;
  on(event: string, fn: (...args: any[]) => void): unknown;
  off(event: string, fn: (...args: any[]) => void): unknown;
};

export type EngineDeps = {
  /** authPost from lib/api.ts. Throws an error with a numeric `status` for non-2xx answers. */
  api: <T>(path: string, body?: unknown) => Promise<T>;
  encrypt: (recipientId: string, text: string) => Promise<string>;
  decrypt: (senderDeviceId: string, ciphertextHex: string) => Promise<string>;
  newId: () => string;
  now: () => number;
  /** Name for a user id: the address-book name when this phone knows them. */
  nameFor: (userId: string) => string | undefined;
  maxTextLength: number;
};

type IncomingMessage = {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ciphertext: string | null;
  messageType: string;
  clientMessageId: string | null;
  groupId: string | null;
  createdAt?: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const UNKNOWN_NAME = 'Sealine user';

function statusOf(err: unknown): number | null {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
}

export type SendResult = 'ok' | 'empty' | 'too_long';

export function createMessagingEngine(deps: EngineDeps, store: ConversationStore) {
  let socket: SocketLike | null = null;
  let openChatId: string | null = null;
  let flushing = false;
  let flushAgain = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const nameFor = (userId: string) => deps.nameFor(userId) || store.get().chats[userId]?.name || UNKNOWN_NAME;

  function scheduleFlush(ms: number): void {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void flush();
    }, ms);
  }

  async function sendOne(partnerUserId: string, m: ChatMessage): Promise<'done' | 'retry' | 'stop'> {
    let ciphertext: string;
    try {
      ciphertext = await deps.encrypt(partnerUserId, m.text);
    } catch {
      store.update(partnerUserId, m.id, { status: 'failed', queued: false });
      return 'done';
    }
    try {
      await deps.api('/relay/send', {
        clientMessageId: m.id,
        recipientUserId: partnerUserId,
        ciphertext,
        messageType: 'text',
      });
      store.update(partnerUserId, m.id, { queued: false });
      return 'done';
    } catch (err) {
      const status = statusOf(err);
      if (status === 401) return 'stop'; // session over: the app is logging out
      if (status === null || status === 429 || status >= 500) return 'retry';
      // 400 / 403 BLOCKED / 404 no active devices / 413 too long: retrying won't help.
      store.update(partnerUserId, m.id, { status: 'failed', queued: false });
      return 'done';
    }
  }

  async function flush(): Promise<void> {
    if (flushing) {
      flushAgain = true;
      return;
    }
    flushing = true;
    try {
      do {
        flushAgain = false;
        for (const { partnerUserId, message } of store.queued()) {
          if (!socket?.connected) return; // offline gap: stay green, wait for "connect"
          const outcome = await sendOne(partnerUserId, message);
          if (outcome === 'stop') return;
          if (outcome === 'retry') {
            scheduleFlush(3000); // keep the order: later messages wait behind this one
            return;
          }
        }
      } while (flushAgain);
    } finally {
      flushing = false;
    }
  }

  async function receive(m: IncomingMessage): Promise<void> {
    if (!m || typeof m.id !== 'string') return;
    if (m.groupId) return; // groups are not built yet (known issue)
    const partner = m.senderUserId;
    if (!partner) return;

    const hasClientId = typeof m.clientMessageId === 'string' && UUID_RE.test(m.clientMessageId);
    let text: string;
    if (m.messageType !== 'text' || !m.ciphertext) {
      text = "This kind of message can't be shown yet.";
    } else {
      try {
        text = await deps.decrypt(m.senderDeviceId, m.ciphertext);
      } catch {
        text = "This message couldn't be decrypted.";
      }
    }
    const created = m.createdAt ? Date.parse(m.createdAt) : NaN;
    store.add(
      partner,
      nameFor(partner),
      {
        id: hasClientId ? (m.clientMessageId as string) : m.id,
        mine: false,
        text,
        at: Number.isFinite(created) ? created : deps.now(),
        senderDeviceId: m.senderDeviceId,
        readReported: !hasClientId,
      },
      openChatId !== partner,
    );
    try {
      await deps.api('/relay/ack', { messageId: m.id });
    } catch {
      /* the backend re-sends it on the next connect */
    }
  }

  const onMessage = (m: IncomingMessage) => {
    void receive(m);
  };
  const onConnect = () => {
    void flush();
  };

  return {
    /** Start listening on the live connection. Returns the stop function. */
    start(s: SocketLike): () => void {
      socket = s;
      s.on('message', onMessage);
      s.on('connect', onConnect);
      void flush();
      return () => {
        s.off('message', onMessage);
        s.off('connect', onConnect);
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = null;
        socket = null;
      };
    },

    /** Write a message: shown at once with a green clock, sent from the outbox. */
    sendText(partnerUserId: string, raw: string): SendResult {
      const text = raw.trim();
      if (!text) return 'empty';
      if (text.length > deps.maxTextLength) return 'too_long';
      store.add(
        partnerUserId,
        nameFor(partnerUserId),
        { id: deps.newId(), mine: true, text, at: deps.now(), status: 'sent', queued: true },
        false,
      );
      void flush();
      return 'ok';
    },

    /** The conversation on screen (null when none): its messages don't count as unread. */
    setOpenChat(partnerUserId: string | null): void {
      openChatId = partnerUserId;
      if (partnerUserId) store.clearUnread(partnerUserId);
    },

    /** For tests: wait until the outbox has been tried. */
    flush,
  };
}

export type MessagingEngine = ReturnType<typeof createMessagingEngine>;
```

### Step 7 — Create `apps/mobile/lib/realtime.ts`

New file. Paste exactly:

```ts
// lib/realtime.ts
//
// S4-C5 — The ONE live connection (socket.io, path /realtime) from this phone
// to the backend. hooks/useForceLogout.ts listens on it for force_logout;
// lib/messaging.ts listens for messages (and, from S4-C6, message status).
// One socket instead of two: the backend pushes every message to every socket
// of the device, so two sockets would mean every message twice.
//
// Every (re)connect sends the LATEST access token. When the backend refuses
// the token as expired ("Invalid token"), the token is refreshed (lib/api.ts)
// and the socket reconnects by itself.

import { io, type Socket } from 'socket.io-client';
import * as SecureStore from 'expo-secure-store';
import { BACKEND_URL, refreshAccessToken } from './api';

let socket: Socket | null = null;
let owner: string | null = null; // `${userId}:${deviceId}`

/** Open the connection for this user + device (once). */
export function connectRealtime(userId: string, deviceId: string): Socket {
  const key = `${userId}:${deviceId}`;
  if (socket && owner === key) return socket;
  disconnectRealtime();

  const s = io(BACKEND_URL, {
    // The server attaches Socket.IO to the "/realtime" HTTP path on the
    // default namespace (apps/backend/src/app.ts).
    path: '/realtime',
    transports: ['websocket', 'polling'],
    reconnection: true,
    auth: (cb) => {
      void SecureStore.getItemAsync('accessToken').then((token) => cb({ userId, deviceId, token }));
    },
  });

  s.on('connect_error', (err: Error) => {
    if (err.message !== 'Invalid token') {
      console.warn('Socket connection error:', err.message);
      return;
    }
    // A refused handshake is not retried by socket.io: refresh, then reconnect.
    void SecureStore.getItemAsync('accessToken')
      .then((stale) => refreshAccessToken(stale))
      .then((fresh) => {
        if (fresh && socket === s) s.connect();
      });
  });

  socket = s;
  owner = key;
  return s;
}

export function getRealtime(): Socket | null {
  return socket;
}

export function disconnectRealtime(): void {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
  owner = null;
}
```

### Step 8 — Replace `apps/mobile/hooks/useForceLogout.ts`

Delete everything in the file and paste exactly:

```ts
// hooks/useForceLogout.ts
// §7.3 — Force logout listener (ONB-1.7).
//
// Listens on the app's live connection (lib/realtime.ts, S4-C5) once the
// user has a valid session (userId + deviceId). On receiving `force_logout`
// from the server (pushed after a handoff transaction commits), it calls
// onForceLogout, which clears the session SILENTLY. PRD 5.2/5.3: the old
// phone shows NO warning and goes back to the SPLASH screen. The AuthGate in
// app/_layout.tsx does the navigation as soon as the session becomes
// logged-out.
//
// SECURITY: lib/realtime.ts passes the JWT access token in the handshake auth
// so the server can verify the connection belongs to a legitimate session.

import { useEffect, useRef } from 'react';
import * as SecureStore from 'expo-secure-store';
import { connectRealtime, disconnectRealtime } from '@/lib/realtime';

export function useForceLogout(
  userId: string | null,
  deviceId: string | null,
  onForceLogout: () => Promise<void>,
) {
  // Keep the latest callback without reconnecting the socket on every render.
  const onForceLogoutRef = useRef(onForceLogout);
  onForceLogoutRef.current = onForceLogout;

  useEffect(() => {
    if (!userId || !deviceId) return;

    const socket = connectRealtime(userId, deviceId);

    // §7.3 — force_logout received: old device was superseded.
    const onForce = async () => {
      // This socket speaks for the identity captured in `deviceId`. If the
      // store now holds a different device, this device re-logged in after
      // the push was queued — honouring it would wipe the session the user
      // just created (self-inflicted logout on the same phone).
      const currentDeviceId = await SecureStore.getItemAsync('deviceId');
      if (currentDeviceId !== deviceId) return;

      // Silent: no Alert, no message. AuthGate sends the phone to splash.
      await onForceLogoutRef.current();
    };
    socket.on('force_logout', onForce);

    return () => {
      socket.off('force_logout', onForce);
      disconnectRealtime();
    };
  }, [userId, deviceId]);
}
```

### Step 9 — Create `apps/mobile/lib/messaging.ts`

New file. Paste exactly:

```ts
// lib/messaging.ts
//
// S4-C5 — Wires the messaging engine (lib/messaging-engine.ts) into the app:
//   - the conversations are saved per account in AsyncStorage
//     (`sealine.chats.v1.<userId>`) and wiped on logout;
//   - every change is mirrored into lib/chat-store.ts, which the Chats tab draws;
//   - the engine listens on the app's one live connection (lib/realtime.ts).
//
// Screens use: useConversation(), openChat(), closeChat(), sendText().

import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { authPost } from './api';
import { setChats, clearChats } from './chat-store';
import { contactFor } from './contacts-sync';
import { createConversationStore, toSummaries, type Conversation, type ConversationState } from './conversation-store';
import { getMessageCrypto } from './message-crypto';
import { createMessagingEngine, type SendResult, type SocketLike } from './messaging-engine';

/** TAD §9.1 — same as MAX_TEXT_LENGTH in packages/shared and on Web. */
export const MAX_TEXT_LENGTH = 65536;

const KEY_PREFIX = 'sealine.chats.v1.';

const store = createConversationStore();
let userId: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let loading = false;

store.subscribe(() => {
  setChats(toSummaries(store.get()));
  if (!userId || loading) return;
  if (saveTimer) clearTimeout(saveTimer);
  const key = KEY_PREFIX + userId;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    AsyncStorage.setItem(key, JSON.stringify(store.get())).catch(() => undefined);
  }, 300);
});

const engine = createMessagingEngine(
  {
    api: authPost,
    encrypt: (recipientId, text) =>
      // STUB crypto ignores the id. With real Signal crypto this becomes one
      // ciphertext per recipient device (known issue).
      getMessageCrypto().encryptForDevice({ recipientDeviceId: recipientId, plaintext: text }),
    decrypt: (senderDeviceId, hex) => getMessageCrypto().decryptFromDevice({ senderDeviceId, ciphertextHex: hex }),
    newId: () => Crypto.randomUUID(),
    now: () => Date.now(),
    nameFor: (id) => contactFor(id)?.name,
    maxTextLength: MAX_TEXT_LENGTH,
  },
  store,
);

/** Load this account's chats and start listening. Returns the stop function. */
export async function startMessaging(forUserId: string, socket: SocketLike): Promise<() => void> {
  if (userId !== forUserId) {
    userId = forUserId;
    loading = true;
    try {
      const raw = await AsyncStorage.getItem(KEY_PREFIX + forUserId);
      const saved = raw ? (JSON.parse(raw) as ConversationState) : null;
      store.reset(saved && typeof saved.chats === 'object' && saved.chats ? saved : { chats: {} });
    } catch {
      store.reset();
    } finally {
      loading = false;
    }
  }
  return engine.start(socket);
}

/** Log out: forget every conversation on this phone. */
export async function clearConversations(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  userId = null;
  store.reset();
  clearChats();
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(KEY_PREFIX)));
  } catch {
    /* ignore */
  }
}

/** The conversation is on screen: create it if new, clear its unread badge. */
export function openChat(partnerUserId: string, name: string | undefined): void {
  store.ensure(partnerUserId, contactFor(partnerUserId)?.name || name || '', Date.now());
  engine.setOpenChat(partnerUserId);
}

export function closeChat(): void {
  engine.setOpenChat(null);
}

export function sendText(partnerUserId: string, text: string): SendResult {
  return engine.sendText(partnerUserId, text);
}

/** React: one conversation, re-drawn on every change. */
export function useConversation(partnerUserId: string): Conversation | undefined {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get().chats[partnerUserId],
    () => store.get().chats[partnerUserId],
  );
}
```

### Step 10 — Replace `apps/mobile/lib/local-data.ts`

Delete everything in the file and paste exactly:

```ts
// lib/local-data.ts
//
// S4-C4 — Everything this phone keeps for the logged-in account, wiped in
// one call when the account logs out or is logged out (PRD 5.3).

import { clearContacts } from './contacts-sync';
import { clearConversations } from './messaging';

export async function clearLocalData(): Promise<void> {
  await clearContacts();
  await clearConversations(); // S4-C5
}
```

### Step 11 — Replace `apps/mobile/providers/SessionProvider.tsx`

Delete everything in the file and paste exactly:

```tsx
// providers/SessionProvider.tsx
// §7.3 — Root provider. Wires session management + force_logout socket
// so both are active from the moment the app mounts.
import React, { createContext, useContext, useEffect, ReactNode } from 'react';
import { useSession } from '@/hooks/useSession';
import { useForceLogout } from '@/hooks/useForceLogout';
import { onSessionEnded } from '@/lib/api';
import { loadContacts } from '@/lib/contacts-sync';
import { startMessaging } from '@/lib/messaging';
import { connectRealtime } from '@/lib/realtime';

type SessionContextType = ReturnType<typeof useSession>;

const SessionContext = createContext<SessionContextType | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useSession();

  // When a force_logout arrives (handoff on another device), the session
  // is cleared silently and AuthGate (app/_layout.tsx) shows the splash.
  useForceLogout(session.userId, session.deviceId, session.silentLogout);

  // S4-C4: the refresh token was refused (lib/api.ts) -> same silent logout.
  const { silentLogout } = session;
  useEffect(() => onSessionEnded(() => void silentLogout()), [silentLogout]);

  // S4-C5: load this account's contacts + chats, then send and receive messages
  // on the same live connection useForceLogout uses.
  const { userId, deviceId } = session;
  useEffect(() => {
    if (!userId || !deviceId) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    void loadContacts()
      .then(() => startMessaging(userId, connectRealtime(userId, deviceId)))
      .then((s) => {
        if (cancelled) s();
        else stop = s;
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [userId, deviceId]);

  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSessionContext() {
  const context = useContext(SessionContext);
  if (context === undefined) {
    throw new Error('useSessionContext must be used within a SessionProvider');
  }
  return context;
}
```

### Step 12 — Replace `apps/mobile/app/chat/[chatId].tsx`

Delete everything in the file and paste exactly:

```tsx
// app/chat/[chatId].tsx
//
// S4-C5 — 1:1 conversation (Phase 4 prototype, screen "chat"):
//   header: back · avatar · name · encryption line
//   messages, newest at the bottom, with day separators
//   composer: text box + send button
//
// Sending: the message shows at once with a green clock (TAD §9.2) and is
// sent through the relay; it waits (still green) while the phone is offline.
// Receiving: messages arrive on the live connection, also the ones queued
// while the phone was offline. S4-C6 adds the other status states, read
// receipts and "tap to retry".

import React, { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  StatusBarStyle,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeContext } from '@/providers/ThemeProvider';
import { ChatAvatar } from '@/components/chat-avatar';
import { MessageStatusIcon } from '@/components/message-status-icon';
import { getMessageCrypto } from '@/lib/message-crypto';
import { MAX_TEXT_LENGTH, closeChat, openChat, sendText, useConversation } from '@/lib/messaging';
import type { ChatMessage } from '@/lib/conversation-store';
import type { ThemeColors } from '@/lib/theme';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

const COUNTER_FROM = MAX_TEXT_LENGTH - 2000;

function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function dayLabel(at: number): string {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

type Row = { kind: 'day'; key: string; label: string } | { kind: 'msg'; key: string; m: ChatMessage };

function Bubble({ m, colors }: { m: ChatMessage; colors: ThemeColors }) {
  return (
    <View style={[styles.bubbleRow, m.mine ? styles.mineRow : styles.theirsRow]} testID="message">
      <View
        style={[
          styles.bubble,
          m.mine
            ? [styles.mine, { backgroundColor: colors.outgoingBubble }]
            : [styles.theirs, { backgroundColor: colors.incomingBubble }],
        ]}
      >
        <Text style={[styles.text, { color: colors.text }]}>{m.text}</Text>
        <View style={styles.meta}>
          <Text style={[styles.time, { color: colors.textDim }]}>{clock(m.at)}</Text>
          {m.mine ? <MessageStatusIcon status={m.status ?? 'sent'} size={12} /> : null}
        </View>
      </View>
    </View>
  );
}

export default function ConversationScreen() {
  const { colors } = useThemeContext();
  const { chatId, name } = useLocalSearchParams<{ chatId: string; name?: string }>();
  const chat = useConversation(chatId);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const title = chat?.name || name || 'Chat';
  const stub = getMessageCrypto().mode === 'stub';

  // On screen: create the chat if it is new, clear its unread badge.
  useEffect(() => {
    openChat(chatId, name);
    return () => closeChat();
  }, [chatId, name]);

  // Newest first, because the list is drawn upside down (inverted).
  const rows = useMemo(() => {
    const out: Row[] = [];
    const msgs = chat?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]!;
      out.push({ kind: 'msg', key: m.id, m });
      const prev = msgs[i - 1];
      if (!prev || dayLabel(prev.at) !== dayLabel(m.at)) {
        out.push({ kind: 'day', key: `day-${m.id}`, label: dayLabel(m.at) });
      }
    }
    return out;
  }, [chat?.messages]);

  const over = draft.length > MAX_TEXT_LENGTH;

  const send = () => {
    const r = sendText(chatId, draft);
    if (r === 'too_long') {
      setError(`Messages can be up to ${MAX_TEXT_LENGTH.toLocaleString()} characters.`);
      return;
    }
    setError(null);
    if (r === 'ok') setDraft('');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg2 }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />
      <View style={[styles.header, { backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <ChatAvatar name={title} size={36} />
        <View style={styles.headerText}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[styles.sub, { color: colors.textDim }]} numberOfLines={1}>
            {stub ? 'Test mode: not encrypted yet' : 'End-to-end encrypted'}
          </Text>
        </View>
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <FlatList
          inverted
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={styles.list}
          renderItem={({ item }) =>
            item.kind === 'day' ? (
              <Text style={[styles.day, { color: colors.textDim }]}>{item.label}</Text>
            ) : (
              <Bubble m={item.m} colors={colors} />
            )
          }
          ListEmptyComponent={
            <Text style={[styles.empty, { color: colors.textDim }]}>No messages yet. Say hello!</Text>
          }
        />

        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}
        {draft.length >= COUNTER_FROM ? (
          <Text style={[styles.counter, { color: over ? colors.error : colors.textDim }]}>
            {draft.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
          </Text>
        ) : null}

        <View style={[styles.composer, { backgroundColor: colors.bg, borderTopColor: colors.border }]}>
          <TextInput
            style={[styles.input, { color: colors.text, backgroundColor: colors.inputBg }]}
            placeholder="Message"
            placeholderTextColor={colors.textDim}
            value={draft}
            onChangeText={setDraft}
            multiline
            accessibilityLabel={`Message ${title}`}
          />
          <TouchableOpacity
            style={[styles.send, { backgroundColor: colors.accent, opacity: !draft.trim() || over ? 0.4 : 1 }]}
            onPress={send}
            disabled={!draft.trim() || over}
            accessibilityLabel="Send"
          >
            <Ionicons name="send" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerText: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: FONTS.bodyMedium },
  sub: { fontSize: 11.5, fontFamily: FONTS.body, marginTop: 1 },
  list: { paddingHorizontal: 12, paddingVertical: 10 },
  day: { alignSelf: 'center', fontSize: 11, fontFamily: FONTS.bodyMedium, marginVertical: 10 },
  bubbleRow: { flexDirection: 'row', marginVertical: 2 },
  mineRow: { justifyContent: 'flex-end' },
  theirsRow: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '80%', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, borderRadius: 16 },
  mine: { borderBottomRightRadius: 4 },
  theirs: { borderBottomLeftRadius: 4 },
  text: { fontSize: 15, fontFamily: FONTS.body, lineHeight: 20 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  time: { fontSize: 10.5, fontFamily: FONTS.body },
  empty: { textAlign: 'center', fontSize: 13, fontFamily: FONTS.body, marginTop: 30, transform: [{ scaleY: -1 }] },
  error: { fontSize: 12.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4 },
  counter: { fontSize: 11.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4, textAlign: 'right' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    maxHeight: 120,
    minHeight: 40,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    fontFamily: FONTS.body,
  },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
```

### Step 13 — Create `apps/mobile/scripts/messaging-e2e.ts`

New file. Paste exactly:

```ts
/**
 * S4-C5 — The phone's REAL messaging engine (lib/messaging-engine.ts +
 * lib/conversation-store.ts) end-to-end against a RUNNING backend (LOCAL database).
 *
 * Two "phones" run the engine over real sockets with the real stub crypto:
 *   1. A sends -> green clock at once -> accepted by the server
 *   2. B receives it live, decrypted, under A's name, unread 1
 *   3. B opens the chat -> unread 0
 *   4. B offline: A sends; B reconnects -> gets it (offline queue)
 *   5. A offline: A writes -> stays green and queued; A reconnects -> sent
 *   6. Sealine Web (S4-B6 format) -> phone: received like any other message
 *   7. B blocks A -> A's next message turns into a red clock
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/messaging-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { getMessageCrypto } from '@wpt/crypto/message-crypto';
import { createConversationStore, toSummaries } from '../lib/conversation-store';
import { createMessagingEngine } from '../lib/messaging-engine';
import {
  API,
  check,
  finish,
  linkBrowser,
  mainSocket,
  phoneLogin,
  post,
  randomPhone,
  requireSecret,
  sleep,
  type Phone,
} from '../../web/scripts/e2e-helpers';

const crypto = getMessageCrypto();

function apiFor(token: string) {
  return async <T>(path: string, body: unknown = {}): Promise<T> => {
    const r = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error ?? `HTTP_${r.status}`), { status: r.status });
    return data as T;
  };
}

async function phoneApp(p: Phone, names: Record<string, string>) {
  const store = createConversationStore();
  const engine = createMessagingEngine(
    {
      api: apiFor(p.accessToken),
      encrypt: (id, text) => crypto.encryptForDevice({ recipientDeviceId: id, plaintext: text }),
      decrypt: (dev, hex) => crypto.decryptFromDevice({ senderDeviceId: dev, ciphertextHex: hex }),
      newId: () => randomUUID(),
      now: () => Date.now(),
      nameFor: (id) => names[id],
      maxTextLength: 65536,
    },
    store,
  );
  let socket = await mainSocket(p);
  let stop = engine.start(socket);
  return {
    store,
    engine,
    async offline() {
      stop();
      socket.disconnect();
      await sleep(300);
    },
    async online() {
      socket = await mainSocket(p);
      stop = engine.start(socket);
    },
    close() {
      stop();
      socket.disconnect();
    },
  };
}

async function until(ok: () => boolean, ms = 5000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ok()) return true;
    await sleep(100);
  }
  return ok();
}

async function main() {
  requireSecret();
  console.log('S4-C5 phone messaging engine end-to-end test\n');

  const pa = await phoneLogin(randomPhone(), 'Mervin Tester');
  const pb = await phoneLogin(randomPhone(), 'Krisha Tester');
  const A = await phoneApp(pa, { [pb.userId]: 'Krisha (college)' });
  const B = await phoneApp(pb, { [pa.userId]: 'Mervin' });

  // 1-2
  check('send -> ok', A.engine.sendText(pb.userId, '  வணக்கம் Krisha 👋  ') === 'ok');
  const mine = () => A.store.get().chats[pb.userId]?.messages.at(-1);
  check('shown at once with a green clock, in the outbox', mine()?.status === 'sent' && mine()?.queued === true, mine());
  check('text is trimmed', mine()?.text === 'வணக்கம் Krisha 👋');
  check('accepted by the server -> leaves the outbox', await until(() => mine()?.queued === false), mine());
  check('chat list row: preview, my message, green clock', (() => {
    const row = toSummaries(A.store.get())[0];
    return row?.lastMessagePreview === 'வணக்கம் Krisha 👋' && row.lastMessageFromMe && row.lastMessageStatus === 'sent' && row.name === 'Krisha (college)';
  })());
  const got = () => B.store.get().chats[pa.userId];
  check('B receives it live, decrypted, under the address-book name', await until(() => got()?.messages.length === 1) && got()?.messages[0]?.text === 'வணக்கம் Krisha 👋' && got()?.name === 'Mervin', got());
  check('same message id on both phones (clientMessageId)', got()?.messages[0]?.id === mine()?.id);
  check('unread 1 while the chat is closed', got()?.unread === 1);

  // 3
  B.engine.setOpenChat(pa.userId);
  check('B opens the chat -> unread 0', got()?.unread === 0);
  B.engine.sendText(pa.userId, 'Hi Mervin!');
  check('A receives the reply', await until(() => (A.store.get().chats[pb.userId]?.messages.length ?? 0) === 2));
  check('reply counts as unread on A (A has no chat open)', A.store.get().chats[pb.userId]?.unread === 1);
  B.engine.setOpenChat(null);

  // 4
  await B.offline();
  A.engine.sendText(pb.userId, 'Are you there?');
  await until(() => mine()?.queued === false);
  check('sent while B was offline', mine()?.text === 'Are you there?' && mine()?.queued === false);
  await B.online();
  check('B gets it when it comes back online', await until(() => got()?.messages.at(-1)?.text === 'Are you there?'), got()?.messages.map((m) => m.text));
  const count = got()?.messages.length;
  await B.offline();
  await B.online();
  await sleep(800);
  check('reconnecting again does not duplicate it (ack worked)', got()?.messages.length === count, got()?.messages.length);

  // 5
  await A.offline();
  A.engine.sendText(pb.userId, 'written offline');
  await sleep(600);
  check('offline: stays green and queued (not red)', mine()?.status === 'sent' && mine()?.queued === true, mine());
  await A.online();
  check('back online: the outbox sends it', await until(() => mine()?.queued === false));
  check('B receives the offline message', await until(() => got()?.messages.at(-1)?.text === 'written offline'));

  // 6
  const web = await linkBrowser(pa);
  const r = await post(
    '/relay/send',
    {
      clientMessageId: randomUUID(),
      recipientUserId: pb.userId,
      ciphertext: await crypto.encryptForDevice({ recipientDeviceId: pb.userId, plaintext: 'from Sealine Web' }),
      messageType: 'text',
    },
    web.accessToken,
  );
  check('Sealine Web sends (S4-B6 format)', r.status === 200, r);
  check('the phone shows the web message in the same chat', await until(() => got()?.messages.at(-1)?.text === 'from Sealine Web'));

  // 7
  const b = await post('/blocks/block', { blockedPhone: pa.phone }, pb.accessToken);
  check('B blocks A', b.status === 200 || b.status === 201, b);
  A.engine.sendText(pb.userId, 'blocked one');
  check('A: red clock (BLOCKED is not retried)', await until(() => mine()?.status === 'failed' && mine()?.queued === false), mine());

  check('too long -> refused before sending', A.engine.sendText(pb.userId, 'a'.repeat(65537)) === 'too_long');
  check('only spaces -> nothing sent', A.engine.sendText(pb.userId, '   ') === 'empty');

  A.close();
  B.close();
  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

### Step 14 — Run the checks

```
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm --filter sealine-mobile exec tsc --noEmit
cd apps/mobile
npx expo export --platform android --output-dir ../../tmp-export
cd ../..
Remove-Item -Recurse -Force tmp-export
```

✅ No errors anywhere (old warnings are fine). `tsc` prints nothing. The export ends with `Exported:` — that proves the app bundles with the new code.

### Step 15 — Run the end-to-end test (LOCAL database)

Restart the backend. Terminal 1 (your `apps/backend/.env` must point at your **LOCAL** Postgres, never Supabase):

```
pnpm --filter @wpt/backend dev
```

Terminal 2 (PowerShell), the same value as in `apps/backend/.env`:

```
$env:SMS_GATEWAY_WEBHOOK_SECRET="<same as backend .env>"
pnpm --filter sealine-mobile exec tsx scripts/messaging-e2e.ts
```

✅ `23 passed, 0 failed`.

### Step 16 — Test on two phones + Sealine Web (record this)

Two phones (or one phone + an Android emulator), both with Expo Go, on the same Wi-Fi as your laptop. In `apps/mobile/.env`: `EXPO_PUBLIC_BACKEND_URL=http://<laptop LAN IP>:4000` and `EXPO_PUBLIC_GLOBAL_SALT=<same as the backend's GLOBAL_SALT>`. Start the backend, then `cd apps/mobile` and `npx expo start`. Log in on each phone with a different number. A and B have each other in contacts (C4).

1. A › New chat › B. ✅ Empty chat, header "Test mode: not encrypted yet".
2. A sends `வணக்கம் 👋`. ✅ Appears at once with a green clock.
3. B's Chats tab. ✅ A row for A with the text and unread badge **1**. Open it. ✅ Badge gone, message shown.
4. Put B in airplane mode. A sends "are you there?". Turn airplane mode off on B. ✅ B receives it within a few seconds.
5. Put A in airplane mode. A writes "written offline". ✅ Green clock, nothing else. Airplane off. ✅ B receives it.
6. Close the app on A completely and reopen. ✅ All chats and messages are still there.
7. Link Sealine Web to B's account and send from Web to A. ✅ A receives it in the same chat.
8. A › Settings › Log out, log in again. ✅ The Chats tab is empty (history is on the phone only and wiped on logout).

### Step 17 — Commit, push, PR, merge

```
git add -A
git status
```

✅ `git status` lists only the files in the steps above (plus `pnpm-lock.yaml`, since this page installs a package). If anything else shows (`.env`, videos, notes), run `git restore --staged <file>` for it.

```
git commit -m "S4-C5: 1:1 conversation"
git push -u origin s4/c5-conversation
```

Open the PR into `main`. Your teammate reviews it against this page and approves. Merge it.

## DONE WHEN

PR merged · `messaging-e2e` 23 passed (screenshot) · unit tests pass · video of the two-phone test (items 1–8) on the card.

| Field | Detail |
| --- | --- |
| Task number | S4-C6 |
| Task name | Show the 4 message-status states (with read receipts and retry) |
| Team | Team Charlie (Mervin & Krisha) |
| Track | Mobile |
| Sprint | Sprint 4 |
| Priority | Must have |
| Due | 7 Dec 2026, 11:59 PM (passed — finish as soon as possible) |
| Branch | `s4/c6-message-status` |
| Depends on | S4-C5 merged |
| Planka card | S4-C6 — Show the 4 message-status states |

---

# S4-C6 — The 4 message-status states — Helping Doc

## WHAT YOU ARE BUILDING

PRD §5.5, the same 4 icons the Chats tab already draws (S4-C3):

| Icon | State | When |
| --- | --- | --- |
| Red clock | failed | Refused by the server (blocked, too long), or 5 tries failed **while connected**. **Tap it** to send the same message again (same id, so never twice). |
| Green clock | sent | Written, not delivered yet. Stays green while offline (TAD §9.3). |
| Grey circle | delivered | One of the other person's devices acknowledged it. |
| Blue circle | read | The other person had the chat open, with the app in front. |

- Updates arrive live (socket `message_status`) and are re-checked on every connect (`/relay/status/sync`), so a phone that was offline catches up.
- Read receipts (`/relay/status/read`) go out only for the chat on screen **and** only while the app is in the foreground (React Native `AppState`). A chat left open in the background does not mark messages read.
- Retries back off (2, 4, 8, 16 s) and keep the order: a later message waits behind the one being retried.
- An orange **"Reconnecting…"** strip shows while the live connection is down (TAD §9.5).

Same logic as Sealine Web (S4-B6), so the icons agree on both.

## STEPS

### Step 1 — Start a clean branch from main

```
git checkout main
git pull origin main
git checkout -b s4/c6-message-status
pnpm install
```

### Step 2 — Replace `apps/mobile/lib/messaging-engine.ts`

Delete everything in the file and paste exactly:

```ts
// lib/messaging-engine.ts
//
// S4-C5 — Sending and receiving 1:1 text messages. Pure TypeScript: the
// phone-only parts (storage, socket, crypto, API) are passed in, so the
// same engine is tested against a real backend with tsx
// (scripts/messaging-e2e.ts). lib/messaging.ts wires it into the app.
//
// Message format — the SAME as Sealine Web (S4-B6), so phone <-> web works:
//   POST /relay/send { clientMessageId (v4 uuid), recipientUserId, ciphertext, messageType: "text" }
//   ciphertext = encryptForDevice() of the plain text (@wpt/crypto, via lib/message-crypto.ts)
//   the receiver gets socket "message" { id, senderDeviceId, senderUserId, ciphertext, clientMessageId, ... }
//
// Send (TAD §9.2): saved at once with a GREEN CLOCK, online or offline, then
// sent from the outbox. Every retry reuses the same clientMessageId, so the
// server never stores it twice. While the connection is down the message
// stays green and waits (TAD §9.3).
//
// Receive: decrypt, save, THEN acknowledge (/relay/ack). If the ack is lost
// the backend sends the message again on the next connect, and the store
// ignores the duplicate. Messages queued while the phone was offline arrive
// on the socket as soon as it connects.
//
// S4-C6 — the 4 status states (PRD §5.5):
//   green clock  sent: written, not delivered yet (also while offline, TAD §9.3)
//   grey circle  delivered: one of the other person's devices acknowledged it
//   blue circle  read: the other person had the chat open
//   red clock    failed: refused by the server (blocked, too long) or 5 tries
//                failed WHILE CONNECTED. Tap it to try again (same id).
// Updates arrive live (socket "message_status") and are re-checked on every
// connect (/relay/status/sync). Read receipts go out (/relay/status/read)
// for messages in the chat on screen while the app is in the foreground.

import type { MessageStatus } from './chat-list';
import type { ConversationStore, ChatMessage } from './conversation-store';

export type SocketLike = {
  readonly connected: boolean;
  on(event: string, fn: (...args: any[]) => void): unknown;
  off(event: string, fn: (...args: any[]) => void): unknown;
};

export type EngineDeps = {
  /** authPost from lib/api.ts. Throws an error with a numeric `status` for non-2xx answers. */
  api: <T>(path: string, body?: unknown) => Promise<T>;
  encrypt: (recipientId: string, text: string) => Promise<string>;
  decrypt: (senderDeviceId: string, ciphertextHex: string) => Promise<string>;
  newId: () => string;
  now: () => number;
  /** Name for a user id: the address-book name when this phone knows them. */
  nameFor: (userId: string) => string | undefined;
  maxTextLength: number;
};

type IncomingMessage = {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ciphertext: string | null;
  messageType: string;
  clientMessageId: string | null;
  groupId: string | null;
  createdAt?: string;
};

type StatusEvent = { clientMessageId: string; state: MessageStatus };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const UNKNOWN_NAME = 'Sealine user';
export const MAX_ATTEMPTS = 5;
const RANK: Record<Exclude<MessageStatus, 'failed'>, number> = { sent: 1, delivered: 2, read: 3 };

function statusOf(err: unknown): number | null {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : null;
}

export type SendResult = 'ok' | 'empty' | 'too_long';

export function createMessagingEngine(deps: EngineDeps, store: ConversationStore) {
  let socket: SocketLike | null = null;
  let openChatId: string | null = null;
  let appActive = true;
  const attempts = new Map<string, number>();
  let flushing = false;
  let flushAgain = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const nameFor = (userId: string) => deps.nameFor(userId) || store.get().chats[userId]?.name || UNKNOWN_NAME;

  function scheduleFlush(ms: number): void {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void flush();
    }, ms);
  }

  // ── Status (S4-C6) ──
  function applyStatus(ev: StatusEvent): void {
    if (!ev || typeof ev.clientMessageId !== 'string') return;
    const found = store.findMine(ev.clientMessageId);
    if (!found) return;
    const { partnerUserId, message } = found;
    const cur = message.status;
    let next: MessageStatus | null = null;
    if (ev.state === 'failed') {
      if (cur === 'sent') next = 'failed';
    } else if (ev.state in RANK) {
      if (!cur || cur === 'failed' || RANK[ev.state] > RANK[cur]) next = ev.state;
    }
    if (next || message.queued) store.update(partnerUserId, message.id, { ...(next ? { status: next } : {}), queued: false });
  }

  async function syncStatuses(): Promise<void> {
    const ids: string[] = [];
    for (const c of Object.values(store.get().chats)) {
      for (const m of c.messages) if (m.mine && !m.queued && (m.status === 'sent' || m.status === 'delivered')) ids.push(m.id);
    }
    if (ids.length === 0) return;
    try {
      const r = await deps.api<{ statuses?: StatusEvent[] }>('/relay/status/sync', { clientMessageIds: ids.slice(-200) });
      for (const st of r.statuses ?? []) applyStatus(st);
    } catch {
      /* the next connect tries again */
    }
  }

  /** Read receipts for everything not yet reported in this chat. */
  function markChatRead(partnerUserId: string): void {
    const c = store.get().chats[partnerUserId];
    if (!c) return;
    for (const m of c.messages) {
      if (m.mine || m.readReported || !m.senderDeviceId) continue;
      store.update(partnerUserId, m.id, { readReported: true });
      deps.api('/relay/status/read', { senderDeviceId: m.senderDeviceId, clientMessageId: m.id }).catch((err: unknown) => {
        // 404 = the sender's status already expired: nothing more to do.
        if (statusOf(err) !== 404) store.update(partnerUserId, m.id, { readReported: false });
      });
    }
  }

  const viewing = (partnerUserId: string) => appActive && openChatId === partnerUserId;

  function markFailed(partnerUserId: string, id: string): void {
    attempts.delete(id);
    store.update(partnerUserId, id, { status: 'failed', queued: false });
    // If the server did accept it (only the answer was lost), record the failure there too.
    deps.api('/relay/status/failed', { clientMessageId: id, reason: 'RETRIES_EXHAUSTED' }).catch(() => undefined);
  }

  async function sendOne(partnerUserId: string, m: ChatMessage): Promise<'done' | 'retry' | 'stop'> {
    let ciphertext: string;
    try {
      ciphertext = await deps.encrypt(partnerUserId, m.text);
    } catch {
      markFailed(partnerUserId, m.id);
      return 'done';
    }
    try {
      const r = await deps.api<{ status?: StatusEvent }>('/relay/send', {
        clientMessageId: m.id,
        recipientUserId: partnerUserId,
        ciphertext,
        messageType: 'text',
      });
      attempts.delete(m.id);
      store.update(partnerUserId, m.id, { queued: false });
      if (r?.status) applyStatus(r.status); // a retried message may already be delivered
      return 'done';
    } catch (err) {
      const status = statusOf(err);
      if (status === 401) return 'stop'; // session over: the app is logging out
      if (status === null || status === 429 || status >= 500) return 'retry';
      // 400 / 403 BLOCKED / 404 no active devices / 413 too long: retrying won't help.
      markFailed(partnerUserId, m.id);
      return 'done';
    }
  }

  async function flush(): Promise<void> {
    if (flushing) {
      flushAgain = true;
      return;
    }
    flushing = true;
    try {
      do {
        flushAgain = false;
        for (const { partnerUserId, message } of store.queued()) {
          if (!socket?.connected) return; // offline gap: stay green, wait for "connect"
          const outcome = await sendOne(partnerUserId, message);
          if (outcome === 'stop') return;
          if (outcome === 'retry') {
            const n = (attempts.get(message.id) ?? 0) + 1;
            attempts.set(message.id, n);
            if (n >= MAX_ATTEMPTS) {
              markFailed(partnerUserId, message.id);
              continue;
            }
            scheduleFlush(1000 * 2 ** n); // keep the order: later messages wait behind this one
            return;
          }
        }
      } while (flushAgain);
    } finally {
      flushing = false;
    }
  }

  async function receive(m: IncomingMessage): Promise<void> {
    if (!m || typeof m.id !== 'string') return;
    if (m.groupId) return; // groups are not built yet (known issue)
    const partner = m.senderUserId;
    if (!partner) return;

    const hasClientId = typeof m.clientMessageId === 'string' && UUID_RE.test(m.clientMessageId);
    let text: string;
    if (m.messageType !== 'text' || !m.ciphertext) {
      text = "This kind of message can't be shown yet.";
    } else {
      try {
        text = await deps.decrypt(m.senderDeviceId, m.ciphertext);
      } catch {
        text = "This message couldn't be decrypted.";
      }
    }
    const created = m.createdAt ? Date.parse(m.createdAt) : NaN;
    store.add(
      partner,
      nameFor(partner),
      {
        id: hasClientId ? (m.clientMessageId as string) : m.id,
        mine: false,
        text,
        at: Number.isFinite(created) ? created : deps.now(),
        senderDeviceId: m.senderDeviceId,
        readReported: !hasClientId,
      },
      !viewing(partner),
    );
    try {
      await deps.api('/relay/ack', { messageId: m.id });
    } catch {
      /* the backend re-sends it on the next connect */
    }
    if (viewing(partner)) markChatRead(partner);
  }

  const onMessage = (m: IncomingMessage) => {
    void receive(m);
  };
  const onConnect = () => {
    void syncStatuses();
    void flush();
  };

  return {
    /** Start listening on the live connection. Returns the stop function. */
    start(s: SocketLike): () => void {
      socket = s;
      s.on('message', onMessage);
      s.on('message_status', applyStatus);
      s.on('connect', onConnect);
      if (s.connected) void syncStatuses();
      void flush();
      return () => {
        s.off('message', onMessage);
        s.off('message_status', applyStatus);
        s.off('connect', onConnect);
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = null;
        socket = null;
      };
    },

    /** Write a message: shown at once with a green clock, sent from the outbox. */
    sendText(partnerUserId: string, raw: string): SendResult {
      const text = raw.trim();
      if (!text) return 'empty';
      if (text.length > deps.maxTextLength) return 'too_long';
      store.add(
        partnerUserId,
        nameFor(partnerUserId),
        { id: deps.newId(), mine: true, text, at: deps.now(), status: 'sent', queued: true },
        false,
      );
      void flush();
      return 'ok';
    },

    /** The conversation on screen (null when none): its messages don't count as unread. */
    setOpenChat(partnerUserId: string | null): void {
      openChatId = partnerUserId;
      if (partnerUserId) {
        store.clearUnread(partnerUserId);
        if (appActive) markChatRead(partnerUserId);
      }
    },

    /** S4-C6: app in the foreground (AppState "active")? Read receipts only go out then. */
    setAppActive(active: boolean): void {
      appActive = active;
      if (active && openChatId) markChatRead(openChatId);
    },

    /** S4-C6: tap on a red clock — send the same message (same id) again. */
    retry(partnerUserId: string, id: string): void {
      attempts.delete(id);
      store.update(partnerUserId, id, { status: 'sent', queued: true });
      void flush();
    },

    /** For tests: wait until the outbox has been tried. */
    flush,
  };
}

export type MessagingEngine = ReturnType<typeof createMessagingEngine>;
```

### Step 3 — Replace `apps/mobile/lib/messaging.ts`

Delete everything in the file and paste exactly:

```ts
// lib/messaging.ts
//
// S4-C5 — Wires the messaging engine (lib/messaging-engine.ts) into the app:
//   - the conversations are saved per account in AsyncStorage
//     (`sealine.chats.v1.<userId>`) and wiped on logout;
//   - every change is mirrored into lib/chat-store.ts, which the Chats tab draws;
//   - the engine listens on the app's one live connection (lib/realtime.ts).
//
// Screens use: useConversation(), openChat(), closeChat(), sendText(),
// retryMessage() and useConnected() (S4-C6).

import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { authPost } from './api';
import { setChats, clearChats } from './chat-store';
import { contactFor } from './contacts-sync';
import { createConversationStore, toSummaries, type Conversation, type ConversationState } from './conversation-store';
import { getMessageCrypto } from './message-crypto';
import { createMessagingEngine, type SendResult, type SocketLike } from './messaging-engine';

/** TAD §9.1 — same as MAX_TEXT_LENGTH in packages/shared and on Web. */
export const MAX_TEXT_LENGTH = 65536;

const KEY_PREFIX = 'sealine.chats.v1.';

const store = createConversationStore();
let userId: string | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let loading = false;

store.subscribe(() => {
  setChats(toSummaries(store.get()));
  if (!userId || loading) return;
  if (saveTimer) clearTimeout(saveTimer);
  const key = KEY_PREFIX + userId;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    AsyncStorage.setItem(key, JSON.stringify(store.get())).catch(() => undefined);
  }, 300);
});

const engine = createMessagingEngine(
  {
    api: authPost,
    encrypt: (recipientId, text) =>
      // STUB crypto ignores the id. With real Signal crypto this becomes one
      // ciphertext per recipient device (known issue).
      getMessageCrypto().encryptForDevice({ recipientDeviceId: recipientId, plaintext: text }),
    decrypt: (senderDeviceId, hex) => getMessageCrypto().decryptFromDevice({ senderDeviceId, ciphertextHex: hex }),
    newId: () => Crypto.randomUUID(),
    now: () => Date.now(),
    nameFor: (id) => contactFor(id)?.name,
    maxTextLength: MAX_TEXT_LENGTH,
  },
  store,
);

// ── S4-C6: connection state, for the "Reconnecting…" strip ──
let connected = false;
const connectionListeners = new Set<() => void>();
function setConnected(v: boolean): void {
  if (connected === v) return;
  connected = v;
  for (const l of [...connectionListeners]) l();
}
export function useConnected(): boolean {
  return useSyncExternalStore(
    (l) => {
      connectionListeners.add(l);
      return () => {
        connectionListeners.delete(l);
      };
    },
    () => connected,
    () => connected,
  );
}

// S4-C6: read receipts only while the app is on screen.
AppState.addEventListener('change', (s) => engine.setAppActive(s === 'active'));

/** Load this account's chats and start listening. Returns the stop function. */
export async function startMessaging(forUserId: string, socket: SocketLike): Promise<() => void> {
  if (userId !== forUserId) {
    userId = forUserId;
    loading = true;
    try {
      const raw = await AsyncStorage.getItem(KEY_PREFIX + forUserId);
      const saved = raw ? (JSON.parse(raw) as ConversationState) : null;
      store.reset(saved && typeof saved.chats === 'object' && saved.chats ? saved : { chats: {} });
    } catch {
      store.reset();
    } finally {
      loading = false;
    }
  }
  const onUp = () => setConnected(true);
  const onDown = () => setConnected(false);
  socket.on('connect', onUp);
  socket.on('disconnect', onDown);
  setConnected(socket.connected);
  const stop = engine.start(socket);
  return () => {
    socket.off('connect', onUp);
    socket.off('disconnect', onDown);
    stop();
  };
}

/** Log out: forget every conversation on this phone. */
export async function clearConversations(): Promise<void> {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  userId = null;
  store.reset();
  clearChats();
  try {
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(KEY_PREFIX)));
  } catch {
    /* ignore */
  }
}

/** The conversation is on screen: create it if new, clear its unread badge. */
export function openChat(partnerUserId: string, name: string | undefined): void {
  store.ensure(partnerUserId, contactFor(partnerUserId)?.name || name || '', Date.now());
  engine.setOpenChat(partnerUserId);
}

export function closeChat(): void {
  engine.setOpenChat(null);
}

export function sendText(partnerUserId: string, text: string): SendResult {
  return engine.sendText(partnerUserId, text);
}

/** S4-C6: tap on a red clock. */
export function retryMessage(partnerUserId: string, messageId: string): void {
  engine.retry(partnerUserId, messageId);
}

/** React: one conversation, re-drawn on every change. */
export function useConversation(partnerUserId: string): Conversation | undefined {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get().chats[partnerUserId],
    () => store.get().chats[partnerUserId],
  );
}
```

### Step 4 — Replace `apps/mobile/app/chat/[chatId].tsx`

Delete everything in the file and paste exactly:

```tsx
// app/chat/[chatId].tsx
//
// S4-C5 — 1:1 conversation (Phase 4 prototype, screen "chat"):
//   header: back · avatar · name · encryption line
//   messages, newest at the bottom, with day separators
//   composer: text box + send button
//
// Sending: the message shows at once with a green clock (TAD §9.2) and is
// sent through the relay; it waits (still green) while the phone is offline.
// Receiving: messages arrive on the live connection, also the ones queued
// while the phone was offline.
// S4-C6: grey circle (delivered) and blue circle (read) come from the
// server; a red clock is a button that sends the message again; an orange
// "Reconnecting…" strip shows while the live connection is down (TAD §9.5).

import React, { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  StatusBarStyle,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeContext } from '@/providers/ThemeProvider';
import { ChatAvatar } from '@/components/chat-avatar';
import { MessageStatusIcon } from '@/components/message-status-icon';
import { getMessageCrypto } from '@/lib/message-crypto';
import {
  MAX_TEXT_LENGTH,
  closeChat,
  openChat,
  retryMessage,
  sendText,
  useConnected,
  useConversation,
} from '@/lib/messaging';
import type { ChatMessage } from '@/lib/conversation-store';
import type { ThemeColors } from '@/lib/theme';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

const COUNTER_FROM = MAX_TEXT_LENGTH - 2000;

function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function dayLabel(at: number): string {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

type Row = { kind: 'day'; key: string; label: string } | { kind: 'msg'; key: string; m: ChatMessage };

function Bubble({ m, colors, partnerUserId }: { m: ChatMessage; colors: ThemeColors; partnerUserId: string }) {
  const failed = m.mine && m.status === 'failed';
  return (
    <View style={[styles.bubbleRow, m.mine ? styles.mineRow : styles.theirsRow]} testID="message">
      <View
        style={[
          styles.bubble,
          m.mine
            ? [styles.mine, { backgroundColor: colors.outgoingBubble }]
            : [styles.theirs, { backgroundColor: colors.incomingBubble }],
        ]}
      >
        <Text style={[styles.text, { color: colors.text }]}>{m.text}</Text>
        <View style={styles.meta}>
          <Text style={[styles.time, { color: colors.textDim }]}>{clock(m.at)}</Text>
          {failed ? (
            <TouchableOpacity
              onPress={() => retryMessage(partnerUserId, m.id)}
              hitSlop={10}
              accessibilityLabel="Not sent. Tap to try again"
            >
              <MessageStatusIcon status="failed" size={12} />
            </TouchableOpacity>
          ) : m.mine ? (
            <MessageStatusIcon status={m.status ?? 'sent'} size={12} />
          ) : null}
        </View>
        {failed ? <Text style={[styles.failed, { color: colors.error }]}>Not sent. Tap the clock to try again.</Text> : null}
      </View>
    </View>
  );
}

export default function ConversationScreen() {
  const { colors } = useThemeContext();
  const { chatId, name } = useLocalSearchParams<{ chatId: string; name?: string }>();
  const chat = useConversation(chatId);
  const online = useConnected();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const title = chat?.name || name || 'Chat';
  const stub = getMessageCrypto().mode === 'stub';

  // On screen: create the chat if it is new, clear its unread badge.
  useEffect(() => {
    openChat(chatId, name);
    return () => closeChat();
  }, [chatId, name]);

  // Newest first, because the list is drawn upside down (inverted).
  const rows = useMemo(() => {
    const out: Row[] = [];
    const msgs = chat?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]!;
      out.push({ kind: 'msg', key: m.id, m });
      const prev = msgs[i - 1];
      if (!prev || dayLabel(prev.at) !== dayLabel(m.at)) {
        out.push({ kind: 'day', key: `day-${m.id}`, label: dayLabel(m.at) });
      }
    }
    return out;
  }, [chat?.messages]);

  const over = draft.length > MAX_TEXT_LENGTH;

  const send = () => {
    const r = sendText(chatId, draft);
    if (r === 'too_long') {
      setError(`Messages can be up to ${MAX_TEXT_LENGTH.toLocaleString()} characters.`);
      return;
    }
    setError(null);
    if (r === 'ok') setDraft('');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg2 }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />
      <View style={[styles.header, { backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <ChatAvatar name={title} size={36} />
        <View style={styles.headerText}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[styles.sub, { color: colors.textDim }]} numberOfLines={1}>
            {stub ? 'Test mode: not encrypted yet' : 'End-to-end encrypted'}
          </Text>
        </View>
      </View>

      {!online ? (
        <View style={styles.recon} accessibilityRole="alert">
          <Text style={styles.reconText}>Reconnecting… messages you write will send when you&apos;re back online.</Text>
        </View>
      ) : null}

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <FlatList
          inverted
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={styles.list}
          renderItem={({ item }) =>
            item.kind === 'day' ? (
              <Text style={[styles.day, { color: colors.textDim }]}>{item.label}</Text>
            ) : (
              <Bubble m={item.m} colors={colors} partnerUserId={chatId} />
            )
          }
          ListEmptyComponent={
            <Text style={[styles.empty, { color: colors.textDim }]}>No messages yet. Say hello!</Text>
          }
        />

        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}
        {draft.length >= COUNTER_FROM ? (
          <Text style={[styles.counter, { color: over ? colors.error : colors.textDim }]}>
            {draft.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
          </Text>
        ) : null}

        <View style={[styles.composer, { backgroundColor: colors.bg, borderTopColor: colors.border }]}>
          <TextInput
            style={[styles.input, { color: colors.text, backgroundColor: colors.inputBg }]}
            placeholder="Message"
            placeholderTextColor={colors.textDim}
            value={draft}
            onChangeText={setDraft}
            multiline
            accessibilityLabel={`Message ${title}`}
          />
          <TouchableOpacity
            style={[styles.send, { backgroundColor: colors.accent, opacity: !draft.trim() || over ? 0.4 : 1 }]}
            onPress={send}
            disabled={!draft.trim() || over}
            accessibilityLabel="Send"
          >
            <Ionicons name="send" size={18} color="#fff" />
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerText: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: FONTS.bodyMedium },
  sub: { fontSize: 11.5, fontFamily: FONTS.body, marginTop: 1 },
  list: { paddingHorizontal: 12, paddingVertical: 10 },
  day: { alignSelf: 'center', fontSize: 11, fontFamily: FONTS.bodyMedium, marginVertical: 10 },
  bubbleRow: { flexDirection: 'row', marginVertical: 2 },
  mineRow: { justifyContent: 'flex-end' },
  theirsRow: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '80%', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, borderRadius: 16 },
  mine: { borderBottomRightRadius: 4 },
  theirs: { borderBottomLeftRadius: 4 },
  text: { fontSize: 15, fontFamily: FONTS.body, lineHeight: 20 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  time: { fontSize: 10.5, fontFamily: FONTS.body },
  failed: { fontSize: 11, fontFamily: FONTS.body, marginTop: 2 },
  recon: { backgroundColor: '#E0A93B', paddingVertical: 6, paddingHorizontal: 16 },
  reconText: { color: '#111', fontSize: 12, fontFamily: FONTS.bodyMedium },
  empty: { textAlign: 'center', fontSize: 13, fontFamily: FONTS.body, marginTop: 30, transform: [{ scaleY: -1 }] },
  error: { fontSize: 12.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4 },
  counter: { fontSize: 11.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4, textAlign: 'right' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    maxHeight: 120,
    minHeight: 40,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    fontFamily: FONTS.body,
  },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
```

### Step 5 — Edit `apps/mobile/scripts/messaging-e2e.ts`

With grey circles working, the C5 test's "green clock" check can see grey instead (the other phone is online). **Find:**

```ts
  check('chat list row: preview, my message, green clock', (() => {
    const row = toSummaries(A.store.get())[0];
    return row?.lastMessagePreview === 'வணக்கம் Krisha 👋' && row.lastMessageFromMe && row.lastMessageStatus === 'sent' && row.name === 'Krisha (college)';
  })());
```

**Replace with:**

```ts
  // S4-C6: B is online, so the green clock may already have turned grey.
  check('chat list row: preview, my message, status icon', (() => {
    const row = toSummaries(A.store.get())[0];
    return row?.lastMessagePreview === 'வணக்கம் Krisha 👋' && row.lastMessageFromMe && (row.lastMessageStatus === 'sent' || row.lastMessageStatus === 'delivered') && row.name === 'Krisha (college)';
  })());
```

### Step 6 — Create `apps/mobile/scripts/status-e2e.ts`

New file. Paste exactly:

```ts
/**
 * S4-C6 — The 4 message states, end-to-end with the phone's REAL engine
 * against a RUNNING backend (LOCAL database).
 *
 *   1. green clock -> grey circle when the other phone receives it
 *   2. grey -> blue when the other phone has the chat open (app in front)
 *   3. app in the background with the chat open -> stays grey until it comes back
 *   4. sender offline while it is read -> blue after reconnect (status sync)
 *   5. blocked -> red clock; tap to retry -> red again; unblocked + retry -> delivered
 *   6. server unreachable while "connected" -> red clock after 5 tries (~30 s)
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/status-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { getMessageCrypto } from '@wpt/crypto/message-crypto';
import { createConversationStore } from '../lib/conversation-store';
import { createMessagingEngine } from '../lib/messaging-engine';
import { API, check, finish, mainSocket, phoneLogin, post, randomPhone, requireSecret, sleep, type Phone } from '../../web/scripts/e2e-helpers';

const crypto = getMessageCrypto();

async function phoneApp(p: Phone, opts: { breakApi?: () => boolean } = {}) {
  const store = createConversationStore();
  const api = async <T>(path: string, body: unknown = {}): Promise<T> => {
    if (opts.breakApi?.() && path === '/relay/send') throw new Error('network down'); // no status = network error
    const r = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.accessToken}` },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error ?? `HTTP_${r.status}`), { status: r.status });
    return data as T;
  };
  const engine = createMessagingEngine(
    {
      api,
      encrypt: (id, text) => crypto.encryptForDevice({ recipientDeviceId: id, plaintext: text }),
      decrypt: (dev, hex) => crypto.decryptFromDevice({ senderDeviceId: dev, ciphertextHex: hex }),
      newId: () => randomUUID(),
      now: () => Date.now(),
      nameFor: () => undefined,
      maxTextLength: 65536,
    },
    store,
  );
  let socket = await mainSocket(p);
  let stop = engine.start(socket);
  return {
    store,
    engine,
    async offline() {
      stop();
      socket.disconnect();
      await sleep(300);
    },
    async online() {
      socket = await mainSocket(p);
      stop = engine.start(socket);
    },
    close() {
      stop();
      socket.disconnect();
    },
  };
}

async function until(ok: () => boolean, ms = 6000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (ok()) return true;
    await sleep(100);
  }
  return ok();
}

async function main() {
  requireSecret();
  console.log('S4-C6 message status end-to-end test\n');
  const pa = await phoneLogin(randomPhone(), 'Mervin Tester');
  const pb = await phoneLogin(randomPhone(), 'Krisha Tester');
  let apiBroken = false;
  const A = await phoneApp(pa, { breakApi: () => apiBroken });
  const B = await phoneApp(pb);
  const last = () => A.store.get().chats[pb.userId]?.messages.at(-1);

  // 1
  A.engine.sendText(pb.userId, 'one');
  check('green clock first', last()?.status === 'sent');
  check('grey circle once B has it', await until(() => last()?.status === 'delivered'), last());

  // 2
  B.engine.setOpenChat(pa.userId);
  check('blue circle once B opens the chat', await until(() => last()?.status === 'read'), last());
  A.engine.sendText(pb.userId, 'two (B has the chat open)');
  check('next message goes straight to blue', await until(() => last()?.status === 'read'), last());

  // 3
  B.engine.setAppActive(false);
  A.engine.sendText(pb.userId, 'three (B in background)');
  await until(() => last()?.status === 'delivered');
  await sleep(800);
  check('B in the background: grey, not blue', last()?.status === 'delivered', last());
  B.engine.setAppActive(true);
  check('B back in front: blue', await until(() => last()?.status === 'read'), last());
  B.engine.setOpenChat(null);

  // 4
  A.engine.sendText(pb.userId, 'four');
  await until(() => last()?.status === 'delivered');
  await A.offline();
  B.engine.setOpenChat(pa.userId);
  await sleep(800);
  B.engine.setOpenChat(null);
  check('A offline: still grey on A', last()?.status === 'delivered');
  await A.online();
  check('A back online: blue from the status sync', await until(() => last()?.status === 'read'), last());

  // 5
  let r = await post('/blocks/block', { blockedPhone: pa.phone }, pb.accessToken);
  check('B blocks A', r.status === 200 || r.status === 201, r);
  A.engine.sendText(pb.userId, 'five (blocked)');
  check('blocked: red clock', await until(() => last()?.status === 'failed'), last());
  const failedId = last()!.id;
  A.engine.retry(pb.userId, failedId);
  check('retry -> green clock again at once', last()?.status === 'sent');
  check('still blocked -> red again', await until(() => last()?.status === 'failed'), last());
  r = await post('/blocks/unblock', { blockedPhone: pa.phone }, pb.accessToken);
  check('B unblocks A', r.status === 200, r);
  A.engine.retry(pb.userId, failedId);
  check('retry after unblock -> delivered (same message, same id)', await until(() => last()?.id === failedId && last()?.status === 'delivered'), last());
  const ids = B.store.get().chats[pa.userId]?.messages.filter((m) => m.id === failedId).length;
  check('B has it exactly once', ids === 1, ids);

  // 6
  apiBroken = true;
  A.engine.sendText(pb.userId, 'six (server unreachable)');
  await sleep(1500);
  check('first failures: still green', last()?.status === 'sent' && last()?.queued === true, last());
  console.log('        (waiting ~30 s for 5 tries with back-off)');
  check('after 5 tries while connected: red clock', await until(() => last()?.status === 'failed', 40000), last());
  apiBroken = false;
  A.engine.retry(pb.userId, last()!.id);
  check('tap to retry -> delivered', await until(() => last()?.status === 'delivered'), last());

  A.close();
  B.close();
  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

### Step 7 — Run the checks

```
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm --filter sealine-mobile exec tsc --noEmit
cd apps/mobile
npx expo export --platform android --output-dir ../../tmp-export
cd ../..
Remove-Item -Recurse -Force tmp-export
```

✅ No errors anywhere (old warnings are fine). `tsc` prints nothing. The export ends with `Exported:` — that proves the app bundles with the new code.

### Step 8 — Run the end-to-end tests (LOCAL database)

Restart the backend. Terminal 1 (your `apps/backend/.env` must point at your **LOCAL** Postgres, never Supabase):

```
pnpm --filter @wpt/backend dev
```

Terminal 2 (PowerShell), the same value as in `apps/backend/.env`:

```
$env:SMS_GATEWAY_WEBHOOK_SECRET="<same as backend .env>"
pnpm --filter sealine-mobile exec tsx scripts/status-e2e.ts
```

✅ `18 passed, 0 failed` (it waits about 30 s for the 5 tries). Wait one minute (the backend limits logins per minute), then:

```
pnpm --filter sealine-mobile exec tsx scripts/messaging-e2e.ts
```

✅ `23 passed, 0 failed`.

### Step 9 — Test on two phones (record this)

Two phones (or one phone + an Android emulator), both with Expo Go, on the same Wi-Fi as your laptop. In `apps/mobile/.env`: `EXPO_PUBLIC_BACKEND_URL=http://<laptop LAN IP>:4000` and `EXPO_PUBLIC_GLOBAL_SALT=<same as the backend's GLOBAL_SALT>`. Start the backend, then `cd apps/mobile` and `npx expo start`. Log in on each phone with a different number.

1. A sends to B while B's app is closed. ✅ Green clock. Open B's app (Chats tab, not the chat). ✅ A's icon turns **grey**.
2. B opens the chat. ✅ A's icon turns **blue**; the Chats-tab row on A shows the blue circle too.
3. B leaves the chat open and presses Home. A sends. ✅ Grey on A, not blue. B comes back to the app. ✅ Blue.
4. A in airplane mode: ✅ the orange "Reconnecting…" strip. Write a message: ✅ green. Airplane off: ✅ strip gone, message grey/blue.
5. B blocks A (`POST /blocks/block` with B's token, or C7 when merged). A sends. ✅ **Red clock** + "Not sent. Tap the clock to try again." B unblocks. A taps the red clock. ✅ It goes green, then grey; B gets it **once**.

### Step 10 — Commit, push, PR, merge

```
git add -A
git status
```

✅ `git status` lists only the 5 files in the steps above. If anything else shows (`.env`, videos, notes), run `git restore --staged <file>` for it.

```
git commit -m "S4-C6: 4 message status states"
git push -u origin s4/c6-message-status
```

Open the PR into `main`. Your teammate reviews it against this page and approves. Merge it.

## DONE WHEN

PR merged · `status-e2e` 18 passed and `messaging-e2e` 23 passed (screenshots) · video of the two-phone test (items 1–5) on the card.

| Field | Detail |
| --- | --- |
| Task number | S4-C7 |
| Task name | Block / unblock and report-a-message, connected to the existing routes |
| Team | Team Charlie (Mervin & Krisha) |
| Track | Mobile |
| Sprint | Sprint 4 |
| Priority | Must have |
| Due | 7 Dec 2026, 11:59 PM (passed — finish as soon as possible) |
| Branch | `s4/c7-block-report` |
| Depends on | S4-C6 merged |
| Planka card | S4-C7 — Block/unblock and report-a-message |

---

# S4-C7 — Block / unblock and report a message — Helping Doc

## WHAT YOU ARE BUILDING

The backend routes already exist (DB-2.4): `/blocks/check`, `/blocks/block`, `/blocks/unblock`, `/reports/file`. They take the other person's **E.164 number** and hash it on the server. The phone knows the number from the contacts sync (C4).

In the conversation:

- **"⋮" menu** in the header → **Block** (confirm box) or **Unblock**, and **Report**.
- **Long-press one of their messages** → Report / Report and block.
- A blocked chat shows **"You blocked &lt;name&gt;. Tap to unblock."** instead of the text box. Blocking is two-way: neither side can message the other (TAD §15.1). Messages that hit a block get a red clock (C6).

**Report** (TAD §15.2, PRD moderation): the phone sends its **own decrypted view** of the chat as evidence: the last **20 messages or the last 7 days, whichever is smaller**, ending at the reported message, each labelled "Me:" or "&lt;name&gt;:". The confirm box says this, and that evidence is kept for 30 days. `lib/report-evidence.ts` builds it (pure, unit-tested); the backend applies the same bound again.

People not in your contacts: the app has no number for them, so Block/Report shows "Add this number to your contacts first" (known issue M-05).

## STEPS

### Step 1 — Start a clean branch from main

```
git checkout main
git pull origin main
git checkout -b s4/c7-block-report
pnpm install
```

### Step 2 — Add the new unit test to the `test` script

In `apps/mobile/package.json`, replace the whole `"test"` line with:

```json
        "test": "tsx lib/chat-list.test.ts && tsx lib/legal-navigation.test.ts && tsx lib/link-code.test.ts && tsx lib/session-alerts.test.ts && tsx lib/verify-flow.test.ts && tsx lib/contact-hash.test.ts && tsx lib/conversation-store.test.ts && tsx lib/report-evidence.test.ts"
```

### Step 3 — Create `apps/mobile/lib/report-evidence.ts`

New file. Paste exactly:

```ts
// lib/report-evidence.ts
//
// S4-C7 — What a report sends (TAD §15.2): the reporter's OWN decrypted view
// of the chat, bounded to the last 20 messages or the last 7 days, whichever
// is smaller, ending at the message being reported. The backend applies the
// same bound again; this keeps the phone from sending more than it must.
// Pure function, unit-tested in lib/report-evidence.test.ts.

import type { ChatMessage } from './conversation-store';

export const MAX_EVIDENCE_MESSAGES = 20;
export const MAX_EVIDENCE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type Evidence = { content: string; createdAt: string };

export function buildEvidence(
  messages: readonly ChatMessage[],
  reportedId: string,
  partnerName: string,
  now: number,
): Evidence[] {
  const end = messages.findIndex((m) => m.id === reportedId);
  if (end < 0) return [];
  return messages
    .slice(0, end + 1)
    .filter((m) => now - m.at <= MAX_EVIDENCE_AGE_MS)
    .slice(-MAX_EVIDENCE_MESSAGES)
    .map((m) => ({
      content: `${m.mine ? 'Me' : partnerName}: ${m.text}`,
      createdAt: new Date(m.at).toISOString(),
    }));
}
```

### Step 4 — Create `apps/mobile/lib/report-evidence.test.ts`

New file. Paste exactly:

```ts
// lib/report-evidence.test.ts — S4-C7
// Run from the repo root: pnpm --filter sealine-mobile exec tsx lib/report-evidence.test.ts

import { buildEvidence } from './report-evidence';
import type { ChatMessage } from './conversation-store';

let passed = 0;
function check(name: string, ok: boolean, detail?: unknown): void {
  if (!ok) {
    console.error(`FAIL ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
    process.exit(1);
  }
  passed += 1;
  console.log(`  ok  ${name}`);
}

const DAY = 24 * 60 * 60 * 1000;
const now = 100 * DAY;
const msgs: ChatMessage[] = Array.from({ length: 30 }, (_, i) => ({
  id: `m${i}`,
  mine: i % 2 === 0,
  text: `text ${i}`,
  at: now - (30 - i) * 60_000, // one per minute, all today
}));

let ev = buildEvidence(msgs, 'm29', 'Ravi', now);
check('at most 20 messages', ev.length === 20, ev.length);
check('ends with the reported message', ev.at(-1)?.content === 'Ravi: text 29', ev.at(-1));
check('labels who said it', ev[0]?.content === 'Me: text 10', ev[0]);

ev = buildEvidence(msgs, 'm5', 'Ravi', now);
check('reporting an older message sends only messages up to it', ev.length === 6 && ev.at(-1)?.content === 'Ravi: text 5', ev);

const old: ChatMessage[] = [
  { id: 'a', mine: false, text: 'eight days ago', at: now - 8 * DAY },
  { id: 'b', mine: false, text: 'six days ago', at: now - 6 * DAY },
  { id: 'c', mine: true, text: 'today', at: now - 1000 },
];
ev = buildEvidence(old, 'c', 'Ravi', now);
check('nothing older than 7 days', ev.length === 2 && ev[0]?.content === 'Ravi: six days ago', ev);
check('createdAt is ISO', ev[1]?.createdAt === new Date(now - 1000).toISOString());
check('unknown id -> nothing', buildEvidence(old, 'zz', 'Ravi', now).length === 0);

console.log(`\nreport-evidence.test.ts: ${passed} checks passed`);
```

### Step 5 — Create `apps/mobile/lib/moderation.ts`

New file. Paste exactly:

```ts
// lib/moderation.ts
//
// S4-C7 — Block / unblock and report, from inside a conversation.
// Existing backend routes (DB-2.4): blocks and reports are keyed by the
// phone number's hash, so the phone sends the other person's E.164 number
// and the server hashes it. Blocking is two-way: neither side can message
// the other (TAD §15.1). Uses lib/api.ts, so an expired token is refreshed.

import { authPost } from './api';
import type { Evidence } from './report-evidence';

export async function isBlocked(e164: string): Promise<boolean> {
  const r = await authPost<{ isBlocked?: boolean }>('/blocks/check', { blockedPhone: e164 });
  return r.isBlocked === true;
}

export async function block(e164: string): Promise<void> {
  await authPost('/blocks/block', { blockedPhone: e164 });
}

export async function unblock(e164: string): Promise<void> {
  await authPost('/blocks/unblock', { blockedPhone: e164 });
}

/** File a report with the bounded evidence (lib/report-evidence.ts). */
export async function report(e164: string, messages: Evidence[]): Promise<void> {
  await authPost('/reports/file', { reportedPhone: e164, messages });
}
```

### Step 6 — Replace `apps/mobile/app/chat/[chatId].tsx`

Delete everything in the file and paste exactly:

```tsx
// app/chat/[chatId].tsx
//
// S4-C5 — 1:1 conversation (Phase 4 prototype, screen "chat"):
//   header: back · avatar · name · encryption line
//   messages, newest at the bottom, with day separators
//   composer: text box + send button
//
// Sending: the message shows at once with a green clock (TAD §9.2) and is
// sent through the relay; it waits (still green) while the phone is offline.
// Receiving: messages arrive on the live connection, also the ones queued
// while the phone was offline.
// S4-C6: grey circle (delivered) and blue circle (read) come from the
// server; a red clock is a button that sends the message again; an orange
// "Reconnecting…" strip shows while the live connection is down (TAD §9.5).
// S4-C7: "⋮" menu -> Block / Unblock, Report. Long-press their message ->
// Report (or Report and block). Blocking is two-way (TAD §15.1); a blocked
// chat shows "You blocked …" instead of the composer.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  StatusBarStyle,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeContext } from '@/providers/ThemeProvider';
import { ChatAvatar } from '@/components/chat-avatar';
import { MessageStatusIcon } from '@/components/message-status-icon';
import { getMessageCrypto } from '@/lib/message-crypto';
import {
  MAX_TEXT_LENGTH,
  closeChat,
  openChat,
  retryMessage,
  sendText,
  useConnected,
  useConversation,
} from '@/lib/messaging';
import type { ChatMessage } from '@/lib/conversation-store';
import { contactFor } from '@/lib/contacts-sync';
import { block, isBlocked, report, unblock } from '@/lib/moderation';
import { buildEvidence } from '@/lib/report-evidence';
import type { ThemeColors } from '@/lib/theme';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

const COUNTER_FROM = MAX_TEXT_LENGTH - 2000;

function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function dayLabel(at: number): string {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

type Row = { kind: 'day'; key: string; label: string } | { kind: 'msg'; key: string; m: ChatMessage };

function Bubble({
  m,
  colors,
  partnerUserId,
  onLongPress,
}: {
  m: ChatMessage;
  colors: ThemeColors;
  partnerUserId: string;
  onLongPress: (m: ChatMessage) => void;
}) {
  const failed = m.mine && m.status === 'failed';
  return (
    <View style={[styles.bubbleRow, m.mine ? styles.mineRow : styles.theirsRow]} testID="message">
      <TouchableOpacity
        activeOpacity={0.8}
        onLongPress={() => onLongPress(m)}
        delayLongPress={350}
        style={styles.bubbleTouch}
      >
        <View
          style={[
            styles.bubble,
            m.mine
              ? [styles.mine, { backgroundColor: colors.outgoingBubble }]
              : [styles.theirs, { backgroundColor: colors.incomingBubble }],
          ]}
        >
          <Text style={[styles.text, { color: colors.text }]}>{m.text}</Text>
          <View style={styles.meta}>
            <Text style={[styles.time, { color: colors.textDim }]}>{clock(m.at)}</Text>
            {failed ? (
              <TouchableOpacity
                onPress={() => retryMessage(partnerUserId, m.id)}
                hitSlop={10}
                accessibilityLabel="Not sent. Tap to try again"
              >
                <MessageStatusIcon status="failed" size={12} />
              </TouchableOpacity>
            ) : m.mine ? (
              <MessageStatusIcon status={m.status ?? 'sent'} size={12} />
            ) : null}
          </View>
          {failed ? (
            <Text style={[styles.failed, { color: colors.error }]}>Not sent. Tap the clock to try again.</Text>
          ) : null}
        </View>
      </TouchableOpacity>
    </View>
  );
}

export default function ConversationScreen() {
  const { colors } = useThemeContext();
  const { chatId, name } = useLocalSearchParams<{ chatId: string; name?: string }>();
  const chat = useConversation(chatId);
  const online = useConnected();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const title = chat?.name || name || 'Chat';
  const stub = getMessageCrypto().mode === 'stub';
  // S4-C7: block / report need the other person's number, known from the contacts sync.
  const phone = contactFor(chatId)?.e164 ?? null;
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!phone) return;
    let alive = true;
    isBlocked(phone)
      .then((b) => {
        if (alive) setBlocked(b);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [phone]);

  const needPhone = () =>
    Alert.alert(
      'Not available',
      'Block and report work for people in your contacts. Add this number to your contacts first.',
    );

  const doBlock = useCallback(() => {
    if (!phone) return needPhone();
    Alert.alert(`Block ${title}?`, "Blocked contacts can't message you, and you can't message them.", [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: () => {
          block(phone)
            .then(() => setBlocked(true))
            .catch(() => Alert.alert('Not blocked', 'Something went wrong. Try again.'));
        },
      },
    ]);
  }, [phone, title]);

  const doUnblock = useCallback(() => {
    if (!phone) return needPhone();
    unblock(phone)
      .then(() => setBlocked(false))
      .catch(() => Alert.alert('Not unblocked', 'Something went wrong. Try again.'));
  }, [phone]);

  const doReport = useCallback(
    (m: ChatMessage | undefined, alsoBlock: boolean) => {
      if (!phone) return needPhone();
      const evidence = m ? buildEvidence(chat?.messages ?? [], m.id, title, Date.now()) : [];
      report(phone, evidence)
        .then(() => (alsoBlock ? block(phone).then(() => setBlocked(true)) : undefined))
        .then(() =>
          Alert.alert(
            'Report sent',
            alsoBlock
              ? `Thanks. Sealine's team will review it. ${title} is blocked.`
              : "Thanks. Sealine's team will review it.",
          ),
        )
        .catch(() => Alert.alert('Report not sent', 'Something went wrong. Try again.'));
    },
    [phone, title, chat?.messages],
  );

  const confirmReport = useCallback(
    (m: ChatMessage | undefined) => {
      Alert.alert(
        `Report ${title}?`,
        "The last messages of this chat (up to 20, from the last 7 days) are sent to Sealine's team. They are kept for 30 days.",
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Report', onPress: () => doReport(m, false) },
          { text: 'Report and block', style: 'destructive', onPress: () => doReport(m, true) },
        ],
      );
    },
    [title, doReport],
  );

  const openMenu = () => {
    const lastTheirs = [...(chat?.messages ?? [])].reverse().find((x) => !x.mine);
    Alert.alert(title, undefined, [
      blocked ? { text: 'Unblock', onPress: doUnblock } : { text: 'Block', style: 'destructive', onPress: doBlock },
      { text: 'Report', onPress: () => confirmReport(lastTheirs ?? chat?.messages.at(-1)) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const onLongPress = (m: ChatMessage) => {
    if (m.mine) return;
    confirmReport(m);
  };

  // On screen: create the chat if it is new, clear its unread badge.
  useEffect(() => {
    openChat(chatId, name);
    return () => closeChat();
  }, [chatId, name]);

  // Newest first, because the list is drawn upside down (inverted).
  const rows = useMemo(() => {
    const out: Row[] = [];
    const msgs = chat?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]!;
      out.push({ kind: 'msg', key: m.id, m });
      const prev = msgs[i - 1];
      if (!prev || dayLabel(prev.at) !== dayLabel(m.at)) {
        out.push({ kind: 'day', key: `day-${m.id}`, label: dayLabel(m.at) });
      }
    }
    return out;
  }, [chat?.messages]);

  const over = draft.length > MAX_TEXT_LENGTH;

  const send = () => {
    const r = sendText(chatId, draft);
    if (r === 'too_long') {
      setError(`Messages can be up to ${MAX_TEXT_LENGTH.toLocaleString()} characters.`);
      return;
    }
    setError(null);
    if (r === 'ok') setDraft('');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg2 }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />
      <View style={[styles.header, { backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <ChatAvatar name={title} size={36} />
        <View style={styles.headerText}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[styles.sub, { color: colors.textDim }]} numberOfLines={1}>
            {stub ? 'Test mode: not encrypted yet' : 'End-to-end encrypted'}
          </Text>
        </View>
        <TouchableOpacity onPress={openMenu} hitSlop={8} accessibilityLabel="More options">
          <Ionicons name="ellipsis-vertical" size={20} color={colors.text} />
        </TouchableOpacity>
      </View>

      {!online ? (
        <View style={styles.recon} accessibilityRole="alert">
          <Text style={styles.reconText}>Reconnecting… messages you write will send when you&apos;re back online.</Text>
        </View>
      ) : null}

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <FlatList
          inverted
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={styles.list}
          renderItem={({ item }) =>
            item.kind === 'day' ? (
              <Text style={[styles.day, { color: colors.textDim }]}>{item.label}</Text>
            ) : (
              <Bubble m={item.m} colors={colors} partnerUserId={chatId} onLongPress={onLongPress} />
            )
          }
          ListEmptyComponent={
            <Text style={[styles.empty, { color: colors.textDim }]}>No messages yet. Say hello!</Text>
          }
        />

        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}
        {draft.length >= COUNTER_FROM ? (
          <Text style={[styles.counter, { color: over ? colors.error : colors.textDim }]}>
            {draft.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
          </Text>
        ) : null}

        {blocked ? (
          <TouchableOpacity
            style={[styles.composer, styles.blockedBar, { backgroundColor: colors.bg, borderTopColor: colors.border }]}
            onPress={doUnblock}
            accessibilityRole="button"
          >
            <Text style={[styles.blockedText, { color: colors.textDim }]}>You blocked {title}. Tap to unblock.</Text>
          </TouchableOpacity>
        ) : (
          <View style={[styles.composer, { backgroundColor: colors.bg, borderTopColor: colors.border }]}>
            <TextInput
              style={[styles.input, { color: colors.text, backgroundColor: colors.inputBg }]}
              placeholder="Message"
              placeholderTextColor={colors.textDim}
              value={draft}
              onChangeText={setDraft}
              multiline
              accessibilityLabel={`Message ${title}`}
            />
            <TouchableOpacity
              style={[styles.send, { backgroundColor: colors.accent, opacity: !draft.trim() || over ? 0.4 : 1 }]}
              onPress={send}
              disabled={!draft.trim() || over}
              accessibilityLabel="Send"
            >
              <Ionicons name="send" size={18} color="#fff" />
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerText: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: FONTS.bodyMedium },
  sub: { fontSize: 11.5, fontFamily: FONTS.body, marginTop: 1 },
  list: { paddingHorizontal: 12, paddingVertical: 10 },
  day: { alignSelf: 'center', fontSize: 11, fontFamily: FONTS.bodyMedium, marginVertical: 10 },
  bubbleRow: { flexDirection: 'row', marginVertical: 2 },
  mineRow: { justifyContent: 'flex-end' },
  theirsRow: { justifyContent: 'flex-start' },
  bubbleTouch: { maxWidth: '80%' },
  blockedBar: { justifyContent: 'center', paddingVertical: 14 },
  blockedText: { fontSize: 13, fontFamily: FONTS.body, textAlign: 'center' },
  bubble: { maxWidth: '100%', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, borderRadius: 16 },
  mine: { borderBottomRightRadius: 4 },
  theirs: { borderBottomLeftRadius: 4 },
  text: { fontSize: 15, fontFamily: FONTS.body, lineHeight: 20 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  time: { fontSize: 10.5, fontFamily: FONTS.body },
  failed: { fontSize: 11, fontFamily: FONTS.body, marginTop: 2 },
  recon: { backgroundColor: '#E0A93B', paddingVertical: 6, paddingHorizontal: 16 },
  reconText: { color: '#111', fontSize: 12, fontFamily: FONTS.bodyMedium },
  empty: { textAlign: 'center', fontSize: 13, fontFamily: FONTS.body, marginTop: 30, transform: [{ scaleY: -1 }] },
  error: { fontSize: 12.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4 },
  counter: { fontSize: 11.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4, textAlign: 'right' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    maxHeight: 120,
    minHeight: 40,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    fontFamily: FONTS.body,
  },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
```

### Step 7 — Create `apps/mobile/scripts/moderation-e2e.ts`

New file. Paste exactly:

```ts
/**
 * S4-C7 — Block / unblock and report from a conversation, end-to-end against
 * a RUNNING backend (LOCAL database). Uses the same calls as lib/moderation.ts
 * and the phone's own evidence builder (lib/report-evidence.ts).
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/moderation-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { getMessageCrypto } from '@wpt/crypto/message-crypto';
import { buildEvidence } from '../lib/report-evidence';
import type { ChatMessage } from '../lib/conversation-store';
import { check, finish, phoneLogin, post, randomPhone, requireSecret } from '../../web/scripts/e2e-helpers';

const crypto = getMessageCrypto();

async function send(from: { accessToken: string }, toUserId: string, text: string) {
  return post(
    '/relay/send',
    {
      clientMessageId: randomUUID(),
      recipientUserId: toUserId,
      ciphertext: await crypto.encryptForDevice({ recipientDeviceId: toUserId, plaintext: text }),
      messageType: 'text',
    },
    from.accessToken,
  );
}

async function main() {
  requireSecret();
  console.log('S4-C7 block / report end-to-end test\n');
  const me = await phoneLogin(randomPhone(), 'Mervin Tester');
  const spammer = await phoneLogin(randomPhone(), 'Spam Tester');

  let r = await post('/blocks/check', { blockedPhone: spammer.phone }, me.accessToken);
  check('not blocked at first', r.status === 200 && r.json.isBlocked === false, r);

  r = await post('/blocks/block', { blockedPhone: spammer.phone }, me.accessToken);
  check('block -> ok', r.status === 200 || r.status === 201, r);
  r = await post('/blocks/check', { blockedPhone: spammer.phone }, me.accessToken);
  check('check -> blocked (the chat shows "You blocked …")', r.json.isBlocked === true, r);

  r = await send(spammer, me.userId, 'buy now');
  check('they cannot message me -> 403 BLOCKED', r.status === 403 && r.json.error === 'BLOCKED', r);
  r = await send(me, spammer.userId, 'stop');
  check('I cannot message them either (two-way, TAD §15.1) -> 403', r.status === 403, r);

  r = await post('/blocks/unblock', { blockedPhone: spammer.phone }, me.accessToken);
  check('unblock -> ok', r.status === 200, r);
  r = await send(spammer, me.userId, 'hello again');
  check('after unblock they can message again', r.status === 200, r);

  // Report a message with the phone's own evidence builder
  const now = Date.now();
  const chat: ChatMessage[] = Array.from({ length: 25 }, (_, i) => ({
    id: `m${i}`,
    mine: i % 3 === 0,
    text: `line ${i}`,
    at: now - (25 - i) * 60_000,
  }));
  const evidence = buildEvidence(chat, 'm24', 'Spam Tester', now);
  check('evidence: 20 messages ending at the reported one', evidence.length === 20 && evidence.at(-1)?.content === 'Me: line 24' && evidence[0]?.content === 'Spam Tester: line 5');
  r = await post('/reports/file', { reportedPhone: spammer.phone, messages: evidence }, me.accessToken);
  check('report -> filed', (r.status === 200 || r.status === 201) && typeof r.json.reportId === 'string', r);
  r = await post('/reports/get', { reportId: r.json.reportId }, me.accessToken);
  const snap = r.json?.decryptedMessageSnapshot;
  check('the server kept at most 20 messages of evidence', Array.isArray(snap) && snap.length > 0 && snap.length <= 20, snap?.length);

  r = await post('/reports/file', { reportedPhone: me.phone, messages: [] }, me.accessToken);
  check('cannot report yourself -> 400', r.status === 400, r);

  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

### Step 8 — Run the checks

```
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm --filter sealine-mobile exec tsc --noEmit
cd apps/mobile
npx expo export --platform android --output-dir ../../tmp-export
cd ../..
Remove-Item -Recurse -Force tmp-export
```

✅ No errors anywhere (old warnings are fine). `tsc` prints nothing. The export ends with `Exported:` — that proves the app bundles with the new code.

### Step 9 — Run the end-to-end test (LOCAL database)

Terminal 1 (your `apps/backend/.env` must point at your **LOCAL** Postgres, never Supabase):

```
pnpm --filter @wpt/backend dev
```

Terminal 2 (PowerShell), the same value as in `apps/backend/.env`:

```
$env:SMS_GATEWAY_WEBHOOK_SECRET="<same as backend .env>"
pnpm --filter sealine-mobile exec tsx scripts/moderation-e2e.ts
```

✅ `11 passed, 0 failed`.

### Step 10 — Test on two phones (record this)

Two phones (or one phone + an Android emulator), both with Expo Go, on the same Wi-Fi as your laptop. In `apps/mobile/.env`: `EXPO_PUBLIC_BACKEND_URL=http://<laptop LAN IP>:4000` and `EXPO_PUBLIC_GLOBAL_SALT=<same as the backend's GLOBAL_SALT>`. Start the backend, then `cd apps/mobile` and `npx expo start`. Log in on each phone with a different number. A and B have each other in contacts.

1. A opens the chat with B › "⋮" › Block › confirm. ✅ "You blocked B. Tap to unblock." replaces the text box.
2. B sends to A. ✅ Red clock on B; A gets nothing.
3. A taps the bar to unblock. ✅ Text box back. B taps its red clock. ✅ A receives it once.
4. A long-presses one of B's messages › Report. ✅ "Report sent".
5. Sealine Web `/console` (S4-B8, if merged), or `SELECT id, status FROM reports ORDER BY created_at DESC LIMIT 1;` in psql on your LOCAL database: ✅ a new pending report.
6. A long-presses one of B's messages › **Report and block**. ✅ "Report sent … B is blocked." and the blocked bar.
7. Open a chat with someone NOT in A's contacts (they message A first) › "⋮" › Block. ✅ "Add this number to your contacts first".

### Step 11 — Commit, push, PR, merge

```
git add -A
git status
```

✅ `git status` lists only the files in the steps above (`package.json`, 4 new files in `lib/` and `scripts/`, and the chat screen). If anything else shows (`.env`, videos, notes), run `git restore --staged <file>` for it.

```
git commit -m "S4-C7: block/unblock and report from the chat"
git push -u origin s4/c7-block-report
```

Open the PR into `main`. Your teammate reviews it against this page and approves. Merge it.

## DONE WHEN

PR merged · `moderation-e2e` 11 passed (screenshot) · unit tests pass · video of the two-phone test (items 1–7) on the card.

Good, the psql line is correct. Next C8.

| Field | Detail |
| --- | --- |
| Task number | S4-C8 |
| Task name | Register the push token using the `platform` column (TAD 6.8) |
| Team | Team Charlie (Mervin & Krisha) |
| Track | Mobile (plus one small backend route) |
| Sprint | Sprint 4 |
| Priority | Must have |
| Due | 7 Dec 2026, 11:59 PM (passed — finish as soon as possible) |
| Branch | `s4/c8-push-token` |
| Depends on | S4-C7 merged |
| Planka card | S4-C8 — Register the push token using platform |

---

# S4-C8 — Register the push token (platform) — Helping Doc

## WHAT YOU ARE BUILDING

The `push_tokens` table already has `platform` (migration 026, TAD 6.8), but nothing could fill it: there was no route.

**Backend —** `apps/backend/src/routes/push.ts`**:**

- `POST /api/v1/push/register { token, platform }` — `platform` is `android` (FCM) / `ios` (APNs) / `web`. One token per device; the device comes from the access token, never from the body. A token that moved to another device row (reinstall) is taken away from the old one.
- `POST /api/v1/push/unregister {}` — removes this device's token (logout).

**Phone —** `apps/mobile/lib/push.ts`**:** after login, ask for the Notifications permission (Android 13+: a "Messages" channel first, or the prompt never shows), get the **native device token** (`getDevicePushTokenAsync`: an FCM token on Android, an APNs token on iPhone) and register it. On logout, unregister.

**Where there is no token (and that's expected):**

- **Expo Go on Android** (Expo SDK 53+ removed remote push from Expo Go). A development build with Firebase set up (`google-services.json`) is needed — Samson's Firebase project; not part of this card.
- **iPhone**, until the Apple Developer account exists (TAD §4: opened at Samson's decision).
- The user says no to notifications (PRD: never a hard blocker).

In those cases the log shows `[push] token not registered: unavailable` (or `denied`) and everything else works.

**Not in this card:** sending pushes from the backend (FCM/APNs sender, only when the device has no live socket, TAD §10.3). Known issue M-03.

## STEPS

### Step 1 — Start a clean branch from main

```
git checkout main
git pull origin main
git checkout -b s4/c8-push-token
pnpm install
```

### Step 2 — Install one package

```
pnpm --filter sealine-mobile add expo-notifications@~0.32.17
```

✅ `apps/mobile/package.json` lists `"expo-notifications": "~0.32.17"` (the version Expo SDK 54 expects).

### Step 3 — Create `apps/backend/src/routes/push.ts`

New file. Paste exactly:

```ts
/**
 * S4-C8 — Push tokens (TAD §6.8, §10.1).
 *
 * POST /push/register    Body: { token: string, platform: "android" | "ios" | "web" }
 *   200 -> { ok: true }
 *   Saves THIS device's push token (one per device; the device comes from
 *   the access token, never from the body). A token that moved to a new
 *   device (reinstall) is taken away from the old device row.
 *
 * POST /push/unregister  Body: {}
 *   200 -> { ok: true }   Removes this device's token (log out).
 *
 * Sending pushes (FCM / APNs / Web Push, only to devices with no live socket,
 * TAD §10.3) is NOT built yet — see KNOWN_ISSUES.md.
 */

import { Router, type Request, type Response } from "express";
import { and, eq, ne, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { pushTokens } from "../db/push-tokens-schema.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";

const router: Router = Router();

router.use(requireAuth);

export const PLATFORMS = ["android", "ios", "web"] as const;
export type PushPlatform = (typeof PLATFORMS)[number];

/** Valid body -> { token, platform }, or null. Tokens are 1..4096 printable characters. */
export function parsePushBody(body: unknown): { token: string; platform: PushPlatform } | null {
  const b = body as { token?: unknown; platform?: unknown } | null;
  if (!b || typeof b.token !== "string" || typeof b.platform !== "string") return null;
  const token = b.token.trim();
  if (token.length === 0 || token.length > 4096 || !/^[\x21-\x7e]+$/.test(token)) return null;
  if (!(PLATFORMS as readonly string[]).includes(b.platform)) return null;
  return { token, platform: b.platform as PushPlatform };
}

const registerLimit = rateLimit({
  maxRequests: 10,
  windowMs: 60_000,
  keyFn: (req) => `push-register:${req.res?.locals.auth?.sub ?? req.ip ?? "unknown"}`,
});

router.post("/register", registerLimit, async (req: Request, res: Response) => {
  try {
    const deviceId = res.locals.auth!.deviceId;
    const parsed = parsePushBody(req.body);
    if (!parsed) {
      res.status(400).json({ error: "INVALID_PUSH_TOKEN", message: "token (string) and platform (android|ios|web) are required" });
      return;
    }
    const db = getDb();
    await db.transaction(async (tx) => {
      // The same token on another device row = the app was reinstalled.
      await tx.delete(pushTokens).where(and(eq(pushTokens.token, parsed.token), ne(pushTokens.deviceId, deviceId)));
      await tx
        .insert(pushTokens)
        .values({ deviceId, token: parsed.token, platform: parsed.platform })
        .onConflictDoUpdate({
          target: pushTokens.deviceId,
          set: { token: parsed.token, platform: parsed.platform, updatedAt: sql`now()` },
        });
    });
    res.json({ ok: true });
  } catch {
    console.error("POST /push/register error");
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/unregister", async (_req: Request, res: Response) => {
  try {
    await getDb().delete(pushTokens).where(eq(pushTokens.deviceId, res.locals.auth!.deviceId));
    res.json({ ok: true });
  } catch {
    console.error("POST /push/unregister error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
```

### Step 4 — Create `apps/backend/src/routes/push.test.ts`

New file. Paste exactly:

```ts
/**
 * S4-C8 — unit test for the /push/register body check (no database needed).
 * Run: pnpm --filter @wpt/backend exec tsx src/routes/push.test.ts
 */
import assert from "node:assert/strict";
import { parsePushBody } from "./push.js";

assert.deepEqual(parsePushBody({ token: " abc:DEF-123_x ", platform: "android" }), { token: "abc:DEF-123_x", platform: "android" });
assert.deepEqual(parsePushBody({ token: "a1b2", platform: "ios" }), { token: "a1b2", platform: "ios" });
assert.equal(parsePushBody({ token: "x", platform: "windows" }), null, "unknown platform");
assert.equal(parsePushBody({ token: "", platform: "android" }), null, "empty token");
assert.equal(parsePushBody({ token: "has space", platform: "android" }), null, "spaces inside");
assert.equal(parsePushBody({ token: "x".repeat(4097), platform: "android" }), null, "too long");
assert.equal(parsePushBody({ token: 42, platform: "android" }), null, "not a string");
assert.equal(parsePushBody(null), null, "no body");

console.log("push.test.ts: all checks passed");
```

### Step 5 — Mount the route in `apps/backend/src/app.ts`

Add this line right **below** `import contactsRoutes from "./routes/contacts.js";`:

```ts
import pushRoutes from "./routes/push.js";
```

Add these two lines right **below** `app.use(`/api/\${API_VERSION}/contacts`, contactsRoutes);`:

```ts
  // S4-C8: push tokens (register / unregister this device).
  app.use(`/api/${API_VERSION}/push`, pushRoutes);
```

### Step 6 — Add the unit test to the backend `test` script

In `apps/backend/package.json`, at the end of the `"test"` line, just before the closing `"`, add:

```
 && tsx src/routes/push.test.ts
```

✅ The line now ends with `… && tsx src/routes/push.test.ts",`.

### Step 7 — Create `apps/mobile/lib/push.ts`

New file. Paste exactly:

```ts
// lib/push.ts
//
// S4-C8 — Register this phone's push token with the backend (TAD §6.8,
// §10.1): POST /push/register { token, platform }. The platform column says
// which service delivers to it: android -> FCM, ios -> APNs.
//
// When there is no token, the app still works (PRD: no permission is a hard
// blocker); messages arrive whenever the app is open. A token is NOT
// available:
//   - in Expo Go (Android, Expo SDK 53+ removed remote push from Expo Go):
//     a development build with Firebase set up (google-services.json) is needed;
//   - on iPhone until the Apple Developer account exists (TAD §4: APNs is
//     opened at Samson's decision);
//   - when the user says no to notifications.
// Sending the pushes from the backend is not built yet (KNOWN_ISSUES.md).

import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { API_BASE, authPost } from './api';

export type PushResult = 'registered' | 'denied' | 'unavailable' | 'error';

export async function registerPushToken(): Promise<PushResult> {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return 'unavailable';
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return 'unavailable'; // Expo Go

  try {
    if (Platform.OS === 'android') {
      // Android 13+: the permission prompt only appears once a channel exists.
      await Notifications.setNotificationChannelAsync('messages', {
        name: 'Messages',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    let perm = await Notifications.getPermissionsAsync();
    if (!perm.granted && perm.canAskAgain) perm = await Notifications.requestPermissionsAsync();
    if (!perm.granted) return 'denied';

    const { data } = await Notifications.getDevicePushTokenAsync();
    if (typeof data !== 'string' || !data) return 'unavailable';
    await authPost('/push/register', { token: data, platform: Platform.OS });
    return 'registered';
  } catch (err) {
    console.warn('Push token not registered:', err instanceof Error ? err.message : String(err));
    return 'error';
  }
}

/**
 * Log out: tell the backend to forget this device's token. A plain request
 * (no refresh, no retry): if it fails, the device row is revoked anyway.
 */
export async function unregisterPushToken(): Promise<void> {
  try {
    const token = await SecureStore.getItemAsync('accessToken');
    if (!token) return;
    await fetch(`${API_BASE}/push/unregister`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: '{}',
    });
  } catch {
    /* offline: ignore */
  }
}
```

### Step 8 — Replace `apps/mobile/providers/SessionProvider.tsx`

Delete everything in the file and paste exactly:

```tsx
// providers/SessionProvider.tsx
// §7.3 — Root provider. Wires session management + force_logout socket
// so both are active from the moment the app mounts.
import React, { createContext, useContext, useEffect, ReactNode } from 'react';
import { useSession } from '@/hooks/useSession';
import { useForceLogout } from '@/hooks/useForceLogout';
import { onSessionEnded } from '@/lib/api';
import { loadContacts } from '@/lib/contacts-sync';
import { startMessaging } from '@/lib/messaging';
import { registerPushToken } from '@/lib/push';
import { connectRealtime } from '@/lib/realtime';

type SessionContextType = ReturnType<typeof useSession>;

const SessionContext = createContext<SessionContextType | undefined>(undefined);

export function SessionProvider({ children }: { children: ReactNode }) {
  const session = useSession();

  // When a force_logout arrives (handoff on another device), the session
  // is cleared silently and AuthGate (app/_layout.tsx) shows the splash.
  useForceLogout(session.userId, session.deviceId, session.silentLogout);

  // S4-C4: the refresh token was refused (lib/api.ts) -> same silent logout.
  const { silentLogout } = session;
  useEffect(() => onSessionEnded(() => void silentLogout()), [silentLogout]);

  // S4-C5: load this account's contacts + chats, then send and receive messages
  // on the same live connection useForceLogout uses.
  const { userId, deviceId } = session;
  useEffect(() => {
    if (!userId || !deviceId) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    void loadContacts()
      .then(() => startMessaging(userId, connectRealtime(userId, deviceId)))
      .then((s) => {
        if (cancelled) s();
        else stop = s;
      })
      // S4-C8: register this phone's push token (skipped quietly where not available).
      .then(() => (cancelled ? undefined : registerPushToken()))
      .then((r) => {
        if (r && r !== 'registered') console.log(`[push] token not registered: ${r}`);
      });
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [userId, deviceId]);

  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSessionContext() {
  const context = useContext(SessionContext);
  if (context === undefined) {
    throw new Error('useSessionContext must be used within a SessionProvider');
  }
  return context;
}
```

### Step 9 — Edit `apps/mobile/hooks/useSession.ts`

Two small changes.

**Find:**

```ts
import { clearLocalData } from '@/lib/local-data';
```

**Replace with:**

```ts
import { clearLocalData } from '@/lib/local-data';
import { unregisterPushToken } from '@/lib/push';
```

**Find:**

```ts
  const logout = async () => {
    await clearLocalData();
```

**Replace with:**

```ts
  const logout = async () => {
    await unregisterPushToken(); // S4-C8: before the tokens are deleted
    await clearLocalData();
```

### Step 10 — Create `apps/mobile/scripts/push-e2e.ts`

New file. Paste exactly:

```ts
/**
 * S4-C8 — Push token registration end-to-end against a RUNNING backend (LOCAL database).
 * Same calls as lib/push.ts.
 *
 * Run from the repo root:
 *   $env:SMS_GATEWAY_WEBHOOK_SECRET="..."
 *   pnpm --filter sealine-mobile exec tsx scripts/push-e2e.ts
 */
import { randomUUID } from 'node:crypto';
import { check, finish, phoneLogin, post, randomPhone, requireSecret } from '../../web/scripts/e2e-helpers';

async function main() {
  requireSecret();
  console.log('S4-C8 push token end-to-end test\n');
  const phone = randomPhone();
  const first = await phoneLogin(phone, 'Push Tester');
  const token = `fcm-test-${randomUUID()}`;

  let r = await post('/push/register', { token, platform: 'android' }, first.accessToken);
  check('register (android) -> 200', r.status === 200 && r.json.ok === true, r);
  r = await post('/push/register', { token: token + '-new', platform: 'android' }, first.accessToken);
  check('register again with a new token (token refresh) -> 200, replaces it', r.status === 200, r);
  r = await post('/push/register', { token, platform: 'windows' }, first.accessToken);
  check('unknown platform -> 400', r.status === 400, r);
  r = await post('/push/register', { token: '', platform: 'ios' }, first.accessToken);
  check('empty token -> 400', r.status === 400, r);
  r = await post('/push/register', { token, platform: 'android' });
  check('no access token -> 401', r.status === 401, r);

  // Same number logs in on a new phone (or the app is reinstalled) and gets the same token.
  const second = await phoneLogin(phone);
  r = await post('/push/register', { token: token + '-new', platform: 'ios' }, second.accessToken);
  check('the same token on the new device -> 200 (moved, not duplicated)', r.status === 200, r);

  r = await post('/push/unregister', {}, second.accessToken);
  check('unregister (log out) -> 200', r.status === 200 && r.json.ok === true, r);
  r = await post('/push/unregister', {}, second.accessToken);
  check('unregister twice -> still 200', r.status === 200, r);

  finish();
}

main().catch((err) => {
  console.error('\nCRASHED:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

### Step 11 — Run the checks

```
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm --filter sealine-mobile exec tsc --noEmit
cd apps/mobile
npx expo export --platform android --output-dir ../../tmp-export
cd ../..
Remove-Item -Recurse -Force tmp-export
```

✅ No errors anywhere (old warnings are fine). `pnpm run test` prints `push.test.ts: all checks passed`. `tsc` prints nothing. The export ends with `Exported:` — that proves the app bundles with the new code.

### Step 12 — Run the end-to-end test (LOCAL database)

Restart the backend (it must load the new route). Terminal 1 (your `apps/backend/.env` must point at your **LOCAL** Postgres, never Supabase):

```
pnpm --filter @wpt/backend dev
```

Terminal 2 (PowerShell), the same value as in `apps/backend/.env`:

```
$env:SMS_GATEWAY_WEBHOOK_SECRET="<same as backend .env>"
pnpm --filter sealine-mobile exec tsx scripts/push-e2e.ts
```

✅ `8 passed, 0 failed`.

### Step 13 — Test on a phone (record this)

1. Expo Go (Android or iPhone): log in. ✅ The app works; the Metro log shows `[push] token not registered: unavailable`. ✅ No crash, no error screen.
2. Only if you have Android Studio: `cd apps/mobile`, `npx expo run:android` (development build). Log in. ✅ The Notifications permission prompt appears. Allow. Without Firebase set up the log shows `Push token not registered: …` and `[push] token not registered: error` — expected until Samson adds `google-services.json`. Write down the exact message on the card.
3. Say **Don't allow** on a fresh install (development build). ✅ `[push] token not registered: denied`; messaging still works.
4. With your LOCAL backend, run the push-e2e script and show the `push_tokens` table in psql before and after (`SELECT platform, left(token, 20) FROM push_tokens;`).

### Step 14 — Commit, push, PR, merge

```
git add -A
git status
```

✅ `git status` lists only the files in the steps above, plus `pnpm-lock.yaml` (this page installs a package). If anything else shows (`.env`, videos, notes, an `android/` folder from item 2 of the phone test), run `git restore --staged <file>` for it.

```
git commit -m "S4-C8: push token registration (platform)"
git push -u origin s4/c8-push-token
```

Open the PR into `main`. Your teammate reviews it against this page and approves. Merge it.

### Step 15 — Supabase: nothing to do

No migration in this card: `push_tokens.platform` already exists (026). Check once in Supabase › Table editor › `push_tokens`: ✅ the `platform` column is there.

## DONE WHEN

PR merged · `push-e2e` 8 passed (screenshot) · the phone-test video/screenshots on the card, including the exact log message from item 2 if you could build one.

| Field | Detail |
| --- | --- |
| Task number | S4-C9 |
| Task name | Handover: mobile README, crypto README section, known issues, walkthrough video |
| Team | Team Charlie (Mervin & Krisha) |
| Track | Mobile |
| Sprint | Sprint 4 |
| Priority | Must have |
| Due | 7 Dec 2026, 11:59 PM (passed — finish as soon as possible) — the LAST thing you do |
| Branch | `s4/c9-handover` |
| Depends on | S4-C4 to S4-C8 merged |
| Planka card | S4-C9 — Handover (shared page with A10 / B10) |

---

# S4-C9 — Handover: mobile README, known issues, video — Helping Doc

## WHAT

The shared handover page (A10 / B10 / C9) still applies: README, known issues, a 10–15 min video. This page gives Team Charlie's texts ready to paste, plus the branch clean-up.

## STEPS

### Step 1 — Start a clean branch from main

```
git checkout main
git pull origin main
git checkout -b s4/c9-handover
pnpm install
```

### Step 2 — Replace `apps/mobile/README.md`

Delete everything in the file and paste exactly:

````markdown
# Sealine Mobile (`apps/mobile`)

## What this part does

The Sealine phone app (Android and iPhone), built with Expo (React Native) and `expo-router`.

- **Sign up / log in by reverse SMS:** the phone sends an SMS to our gateway number; no OTP (S4-C2).
- **Chats tab:** the list of conversations, newest first, with unread badges and the status icon of my last message (S4-C3).
- **Contacts sync:** finds which address-book contacts are on Sealine by sending only hashed numbers. New Chat lists them; a typed number can be checked; people not on Sealine get "Invite via SMS" (S4-C4).
- **1:1 text messages** through the relay and the live connection, including messages written or received while offline (S4-C5).
- **4 message states:** red clock (failed, tap to retry), green clock (sent), grey circle (delivered), blue circle (read) (S4-C6).
- **Block / unblock and report** from the conversation (S4-C7).
- **Push token registration** with `platform` (S4-C8). Sending pushes is not built yet.
- **Link Sealine Web** (Settings › Scan QR Code) and silent logout when another phone logs in.

Encryption is the **STUB** (not real encryption) until the security review. The conversation header says "Test mode: not encrypted yet" while it is.

## How to run it (exact commands)

From the repo root, once:

```
pnpm install
copy apps\mobile\.env.example apps\mobile\.env      (macOS/Linux: cp apps/mobile/.env.example apps/mobile/.env)
```

Fill in `apps/mobile/.env` (see the next section), then:

```
pnpm --filter @wpt/backend dev        (terminal 1, port 4000)
cd apps/mobile
npx expo start                        (terminal 2)
```

Scan the QR code with Expo Go (Android) or the Camera app (iPhone). The phone and the computer must be on the same Wi-Fi.

Development build (needed for push tokens on Android): `npx expo run:android` (Android Studio installed).

## Environment variables (name — what it is — where the value comes from; NO real values)

| Name | What it is | Where the value comes from |
|---|---|---|
| `EXPO_PUBLIC_BACKEND_URL` | Backend the app talks to (no `/api/v1`) | `http://<your computer's LAN IP>:4000` for a real phone; the deployed backend URL otherwise |
| `EXPO_PUBLIC_GLOBAL_SALT` | Salt for contact hashing | **Exactly** the backend's `GLOBAL_SALT`. If they differ, no contact ever matches |

`EXPO_PUBLIC_…` values are built into the app and anyone can read them. The salt is shared by design (TAD §14.2, disclosed in the Privacy Policy). Never put any other secret in one.

The test scripts also read `SMS_GATEWAY_WEBHOOK_SECRET` and `GLOBAL_SALT` from the shell (the same values as `apps/backend/.env`, LOCAL only).

## Main files (path — one line each)

| Path | What it is |
|---|---|
| `app/_layout.tsx` | Root stack, fonts, `AuthGate` (logged-out users only see the public screens) |
| `providers/SessionProvider.tsx` | Session, force-logout listener, starts contacts + messaging + push for the logged-in account |
| `hooks/useSession.ts` | Login state, silent logout, logout (wipes this phone's data for the account) |
| `hooks/useForceLogout.ts` | `force_logout` on the live connection → silent logout (PRD 5.3) |
| `app/verify-number.tsx` | "Verify your number" by reverse SMS (S4-C2) |
| `app/(tabs)/index.tsx` | Chats tab (S4-C3) |
| `app/new-chat.tsx` | New Chat: contacts on Sealine, number check, invite (S4-C4) |
| `app/chat/[chatId].tsx` | Conversation: bubbles, statuses, retry, block/report menu (S4-C5–C7) |
| `lib/api.ts` | Every authenticated call; refreshes the 1-hour access token |
| `lib/realtime.ts` | The ONE socket.io connection (`/realtime`) |
| `lib/contact-hash.ts` | E.164 + SHA-256(salt + number); must match the backend byte for byte |
| `lib/contacts-sync.ts` | Address book → hashes → `/contacts/match` → saved matches |
| `lib/conversation-store.ts` | All chats and messages (pure, unit-tested) |
| `lib/messaging-engine.ts` | Outbox, receive, ack, statuses, read receipts, retry (pure, tested against a real backend) |
| `lib/messaging.ts` | Wires the engine into the app; saves chats in AsyncStorage |
| `lib/moderation.ts`, `lib/report-evidence.ts` | Block / unblock / report; evidence bound (20 messages or 7 days) |
| `lib/push.ts` | Push token register / unregister |
| `lib/message-crypto.ts` | The ONLY file that imports `@wpt/crypto` |
| `lib/chat-store.ts`, `lib/chat-list.ts` | Rows of the Chats tab |
| `scripts/*.ts` | End-to-end test scripts (see Tests) |

## How it talks to the rest (APIs / sockets / packages it uses)

REST (`EXPO_PUBLIC_BACKEND_URL` + `/api/v1`):

| Call | Used for |
|---|---|
| `/onboarding/verify/start`, `/onboarding/verify/check` | Reverse-SMS verification |
| `/onboarding/refresh` | New access token (lib/api.ts) |
| `/onboarding/session/check`, `/onboarding/login/handoff` | Session checks, new-phone login |
| `/profile/create`, `/profile/get`, `/profile/update` | Profile |
| `/contacts/match` | `{ phoneHashes: [...] }` (max 1,000) → who is on Sealine |
| `/relay/send`, `/relay/ack` | Send `{ clientMessageId, recipientUserId, ciphertext, messageType: "text" }`; acknowledge |
| `/relay/status/read`, `/relay/status/sync`, `/relay/status/failed` | Message status (blue circle, re-check on connect, gave up) |
| `/blocks/check`, `/blocks/block`, `/blocks/unblock`, `/reports/file` | Moderation (E.164 number; the server hashes it) |
| `/push/register`, `/push/unregister` | Push token `{ token, platform }` |
| `/linking/scan` | Link Sealine Web |

Socket.IO, path `/realtime`, default namespace, auth `{ userId, deviceId, token }`: `force_logout`, `message` (has `senderUserId`), `message_status`.

Message format (shared with Sealine Web): plaintext = the message text; ciphertext = `encryptForDevice()` from `@wpt/crypto/message-crypto`; `clientMessageId` = v4 UUID.

On the phone only (AsyncStorage, wiped on logout): `sealine.contacts.v1.<userId>`, `sealine.chats.v1.<userId>`. Tokens are in SecureStore.

## Tests (exact commands + what passing looks like)

Unit tests (no backend; CI runs them): `pnpm --filter sealine-mobile test` → every file ends with "passed" and no `FAIL`.

Typecheck and lint: `pnpm --filter sealine-mobile exec tsc --noEmit` (no output) and `pnpm --filter sealine-mobile lint` (0 errors).

End-to-end, against the backend on your LOCAL database (set `SMS_GATEWAY_WEBHOOK_SECRET`, and `GLOBAL_SALT` for contacts):

| Command | Passing looks like |
|---|---|
| `pnpm --filter sealine-mobile exec tsx scripts/contacts-e2e.ts` | `6 passed, 0 failed` |
| `pnpm --filter sealine-mobile exec tsx scripts/messaging-e2e.ts` | `23 passed, 0 failed` |
| `pnpm --filter sealine-mobile exec tsx scripts/status-e2e.ts` | `18 passed, 0 failed` (takes about 45 s) |
| `pnpm --filter sealine-mobile exec tsx scripts/moderation-e2e.ts` | `11 passed, 0 failed` |
| `pnpm --filter sealine-mobile exec tsx scripts/push-e2e.ts` | `8 passed, 0 failed` |

The bundle builds: `npx expo export --platform android` (from `apps/mobile`) ends with `Exported`.

Run them one at a time. The backend allows only a few verifications per minute from one network: if a script stops with `RATE_LIMITED`, wait a minute and run it again.

Never point the test scripts at Supabase. They create test accounts.

## Not finished / known limits

See `KNOWN_ISSUES.md` (rows M-01 to M-10). The big ones:
- Encryption is the STUB. Real Signal needs one ciphertext per recipient device.
- Push: tokens are registered, but nothing sends a push yet; Android needs a development build with Firebase; iPhone waits for the Apple Developer account.
- Block and report only work for people whose number is in your contacts.
- Groups, media, voice notes, reply, delete, typing indicator and backup are not built.
````

### Step 3 — Add a section to the top of `packages/crypto/README.md`

Keep everything that is in the file. Directly **below** the first line `# @wpt/crypto` (and its empty line), paste:

```markdown
## Message crypto interface (S4-C1)

**The apps use only this:** `import { getMessageCrypto } from "@wpt/crypto/message-crypto"` (in the apps, through `lib/message-crypto.ts`).

| Method | Use |
|---|---|
| `encryptForDevice({ recipientDeviceId, plaintext })` | 1:1 → hex ciphertext for `/relay/send` |
| `decryptFromDevice({ senderDeviceId, ciphertextHex })` | 1:1 → text; throws `CryptoDecodeError` if it can't |
| `encryptForGroup` / `decryptFromGroup` | groups (not used by the apps yet) |
| `mode` | `"stub"` today, `"signal"` after the switch |

**Today it is the STUB:** `"WPT0"` + the UTF-8 bytes, hex-encoded. That is **not** encryption; the server can read every message. Both apps show "Test mode: not encrypted yet" while `mode === "stub"`.

**Switching on Signal (after the mandatory security review):** change `getMessageCrypto()` in `src/message-crypto.ts` to return the Signal engine. No app code changes, but the apps must then send one ciphertext per recipient device (the `recipients` form of `/relay/send`), not one per user (KNOWN_ISSUES W-02 / M-02).

Tests: `pnpm --filter @wpt/crypto test`.

---
```

✅ The file now reads: `# @wpt/crypto` → the new section → `---` → "Single home for Signal-Protocol orchestration…" and the rest, unchanged.

### Step 4 — Add your rows to `KNOWN_ISSUES.md`

**If** `KNOWN_ISSUES.md` **exists in the repo root** (Team Beta's B10 creates it): add these rows at the end of its table. **If it doesn't exist yet**, create it with this header first, then the rows:

```markdown
# Known issues

Everything we know is broken, unfinished or skipped at the end of Sprint 4.
Each team adds its own rows (Alpha: T-, Beta: W-, Charlie: M-).

| ID | Area | What is wrong / missing | How to reproduce | Severity (High/Med/Low) | Card |
|---|---|---|---|---|---|
```

Rows:

```markdown
| M-01 | Mobile crypto | Messages use the STUB, not real encryption. | Open a chat: the header says "Test mode: not encrypted yet". | High | S4-C1 |
| M-02 | Mobile crypto | One ciphertext per user (`recipientUserId`), not per device. Real Signal needs per-device ciphertexts. | Read `lib/messaging.ts` (encrypt) and `lib/messaging-engine.ts` (`sendOne`). | High (blocks real encryption) | S4-C5 |
| M-03 | Push | Tokens are registered, but the backend sends no pushes yet (FCM/APNs sender, TAD §10.3–10.4). Messages arrive only when the app is open. | Close the app, send it a message: no notification. | High | S4-C8 |
| M-04 | Push | Android needs a development build with Firebase (`google-services.json`); Expo Go gives no token. iPhone needs the Apple Developer account (APNs). | Run in Expo Go: the log says `[push] token not registered: unavailable`. | Med | S4-C8 |
| M-05 | Block / report | Only works for people whose number is in your contacts (the app needs their number). Senders not in contacts show as "Sealine user" and can't be blocked from the chat. | Get a message from a number not in your contacts, open the menu, tap Block. | Med | S4-C7 |
| M-06 | Blocked contacts screen | Settings › Blocked contacts shows hashes, not names. | Block someone, open Blocked contacts. | Low | S4-C7 |
| M-07 | Contacts | Matches only grow: a contact deleted from the address book stays in New Chat until logout. Sync runs when New Chat opens (and on pull-down), not in the background. | Delete a contact, reopen New Chat. | Low | S4-C4 |
| M-08 | Chat history | Chats live only on this phone (AsyncStorage) and are wiped on logout. No backup yet (PRD: local encrypted backup). | Log out and back in: chats are gone. | Med | S4-C5 |
| M-09 | Messages | Only text. Groups, photos, voice notes, reply, delete, typing indicator and in-chat search are not built. Group messages to this phone stay queued on the server. | Send a photo from Sealine Web. | Med | S4-C5 |
| M-10 | Testing | The new screens (New Chat, conversation, block/report) have not been run on a real phone yet. Their logic was tested against a real backend, and the Android bundle builds. Team Alpha's device test (A9) is the check. | — | Med | S4-C4–C8 |
```

(If your two-phone videos from C4–C8 already showed the screens working, change M-10 to say so, with the dates.)

### Step 5 — Check every command in the README works

On a clean terminal, follow `apps/mobile/README.md` › "How to run it" and "Tests" exactly, on your LOCAL database. ✅ Every number matches (6 / 23 / 18 / 11 / 8 passed). If a command in the README is wrong, fix the README, not the test.

### Step 6 — Run the checks

```
pnpm run lint
pnpm run typecheck
pnpm run test
pnpm --filter sealine-mobile exec tsc --noEmit
```

✅ No errors anywhere (old warnings are fine). `tsc` prints nothing.

### Step 7 — Commit, push, PR, merge

```
git add -A
git status
```

✅ `git status` lists only `apps/mobile/README.md`, `packages/crypto/README.md` and `KNOWN_ISSUES.md`. If anything else shows (`.env`, videos, notes), run `git restore --staged <file>` for it.

```
git commit -m "S4-C9: mobile handover docs"
git push -u origin s4/c9-handover
```

Open the PR into `main`. Your teammate reviews it against this page and approves. Merge it.

### Step 8 — Close your old branches

All Team Charlie branches are merged by now. Delete them on GitHub:

```
git fetch origin --prune
git branch -r --merged origin/main | Select-String "origin/s4/c"
git branch -r --no-merged origin/main | Select-String "origin/s4/c"
```

The second list must be **empty** (if not, check on GitHub that each one's PR says "Merged"; if a PR is not merged, archive the branch first: `git tag archive/<name> origin/<branch>` then `git push origin archive/<name>`). Then, one by one, for every branch:

```
git push origin --delete <branch name without origin/>
```

✅ `git branch -r` shows no `s4/c…` branch.

### Step 9 — Walkthrough video (10–15 min)

Follow the shared handover page: folders and main files → run from scratch → demo **every** mobile feature on two phones (reverse-SMS login, Chats tab, contacts sync + invite, send/receive with all 4 statuses, offline + reconnect, block/report, logout wipes the phone's data, linking Sealine Web) → the top 3 known issues (M-01, M-03, M-05) and where they are in the code.  
Upload it to the card's **Attachments** (or a Google Drive link in the card). **Never commit a video to git.** No passwords, tokens or real phone numbers on screen.

## DONE WHEN

PR merged · video on the card · `s4/c…` branches deleted (screenshot of GitHub › Branches) · Teams Alpha and Beta each comment that they could follow `apps/mobile/README.md`.

All six Team Charlie helping docs (S4-C4 to S4-C9) are above, one message per card. Each is ready to paste into Docmost in the same layout as the Beta pages.

I checked them by applying all six docs, in order, to a clean copy of the code and comparing the result with the branches I built and tested. The code matched exactly; only line-ending differences showed up. The test counts in the docs come from runs against a real local backend: contacts 6, messaging 23, status 18, block/report 11, push 8, all passing. The Android app also builds.

Things the team should know before starting:

- **C3 is still not merged.** Its pull request clashes with C2 in `apps/mobile/package.json`. Step 1 of the C4 page walks them through fixing that first.
- **They need two Team Beta cards merged first.** C4 needs B5 (the backend contact-matching route and the shared test helpers in `apps/web/scripts/e2e-helpers.ts`). C5 needs B6 (the backend now says who sent each message). Charlie can't run its tests until both are on main.
- **None of this has been run on a real phone yet.** Each card ends with a two-phone test to record on video, and C9 adds this to the known-issues list as M-10.
- **Push notifications are only partly done.** The phone now registers its notification token with the backend, but the backend doesn't send any notifications yet. Android also needs a development build with your Firebase project set up, and iPhone needs the Apple Developer account. Both are your decisions, so they're logged as known issues rather than left for the interns.
- **Block and report only work for people in the user's contacts**, because the app needs their phone number to do it (known issue M-05).
- I haven't changed anything in Planka.