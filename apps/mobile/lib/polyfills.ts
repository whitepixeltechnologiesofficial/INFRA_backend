// Secure random numbers for @noble/* on the phone (Hermes has no crypto object).
// Imported first in app/_layout.tsx.
import * as ExpoCrypto from 'expo-crypto';

const g = globalThis as unknown as { crypto?: { getRandomValues?: unknown; randomUUID?: unknown } };
g.crypto ??= {};
g.crypto.getRandomValues ??= ExpoCrypto.getRandomValues;
g.crypto.randomUUID ??= ExpoCrypto.randomUUID;

export const newId = (): string => ExpoCrypto.randomUUID();
