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