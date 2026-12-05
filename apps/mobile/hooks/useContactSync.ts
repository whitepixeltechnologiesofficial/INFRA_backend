// hooks/useContactSync.ts
// §7.4 — Contact sync: upload phone hashes to backend for server-side matching.
//
// Called after profile setup or on login. Reads device contacts, normalizes to
// E.164, uploads to backend (contact_hashes table), and stores hashes in
// localStorage so web can use them for New Chat matching.

import { useCallback } from 'react';
import * as Contacts from 'expo-contacts';
import * as SecureStore from 'expo-secure-store';
import { onboardingApi } from '@/api/onboardingApi';
import { Platform } from 'react-native';

const CONTACT_HASHES_KEY = 'sealine.contactHashes';

/** Normalize a phone number to E.164 (best effort without libphonenumber). */
function toE164(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  // India: 10 digits -> +91XXXXXXXXXX
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  // Already has country code
  if (digits.length > 10 && digits.length <= 15) {
    return `+${digits}`;
  }
  return null;
}

export async function syncContacts(): Promise<{ success: boolean; count: number }> {
  try {
    // Request permission
    const { status } = await Contacts.requestPermissionsAsync();
    if (status !== 'granted') {
      console.warn('Contact permission not granted');
      return { success: false, count: 0 };
    }

    // Fetch contacts with phone numbers
    const { data } = await Contacts.getContactsAsync({
      fields: [Contacts.Fields.Name, Contacts.Fields.PhoneNumbers],
    });

    // Extract and normalize phone numbers with contact names
    const contacts: { phoneNumber: string; contactName: string }[] = [];
    for (const contact of data) {
      const contactName = contact.name || "";
      if (contact.phoneNumbers) {
        for (const pn of contact.phoneNumbers) {
          if (pn.number) {
            const e164 = toE164(pn.number);
            if (e164) {
              contacts.push({ phoneNumber: e164, contactName });
            }
          }
        }
      }
    }

    // Deduplicate by phone number, keeping first contact name
    const seen = new Set<string>();
    const uniqueContacts = contacts.filter((c) => {
      if (seen.has(c.phoneNumber)) return false;
      seen.add(c.phoneNumber);
      return true;
    });

    const uniqueNumbers = uniqueContacts.map((c) => c.phoneNumber);
    if (uniqueNumbers.length === 0) {
      // Store empty array so web knows sync happened but found nothing
      try {
        localStorage.setItem(CONTACT_HASHES_KEY, JSON.stringify([]));
      } catch { /* ignore */ }
      return { success: true, count: 0 };
    }

    // Upload to backend with contact names
    console.log('[ContactSync] Calling syncContacts with', uniqueContacts.length, 'contacts');
    const result = await onboardingApi.syncContacts(uniqueContacts);
    console.log('[ContactSync] Result:', result);

    // Store hashes locally for web (re-fetch from backend would be ideal,
    // but we can also just store the raw numbers and let web hash them
    // using the same GLOBAL_SALT - but web doesn't have the salt.
    // For now, store the hashes returned by backend if it echoes them,
    // or just mark that sync completed.
    try {
      localStorage.setItem(CONTACT_HASHES_KEY, JSON.stringify(uniqueNumbers.map(n => `synced_${n}`)));
    } catch { /* ignore */ }

    return { success: true, count: result.count };
  } catch (error: any) {
    console.error('Contact sync failed:', error);
    console.error('Error status:', error.status);
    console.error('Error body:', error.body);
    return { success: false, count: 0 };
  }
}

/** Get locally stored contact hashes (for web New Chat matching). */
export function getStoredContactHashes(): string[] {
  try {
    const stored = localStorage.getItem(CONTACT_HASHES_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
}