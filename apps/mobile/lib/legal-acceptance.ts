// lib/legal-acceptance.ts
//
// Durable legal acceptance gate. Uses expo-secure-store so the choice survives
// app restores and OS upgrades. The version string is compared against the
// backend legalVersion field to detect out-of-date acceptance.

import { secure } from './secure';

const KEY = 'legalAcceptedVersion';
const LEGAL_ACCEPTANCE_VERSION = 'v1.1';

export async function hasAcceptedLegal(): Promise<boolean> {
  try {
    const stored = await secure.get(KEY);
    return stored === LEGAL_ACCEPTANCE_VERSION;
  } catch {
    return false;
  }
}

export async function recordLegalAcceptance(): Promise<void> {
  await secure.set(KEY, LEGAL_ACCEPTANCE_VERSION);
}

export async function requireLegalAccepted(): Promise<boolean> {
  return hasAcceptedLegal();
}