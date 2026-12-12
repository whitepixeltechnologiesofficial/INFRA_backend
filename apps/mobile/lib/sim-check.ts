// lib/sim-check.ts
//
// OTPmethod — confirm the number the user typed belongs to a SIM in THIS phone.
//
// Order on purpose:
//   1. ask for Phone permission (with a rationale the user can understand)
//   2. read every active SIM (dual-SIM/eSIM aware)
//   3. compare only when the OS actually exposes a number
//
// The OS frequently returns no line1Number at all (carriers do not store the
// MSISDN, and iOS has no API). In that case we DO NOT block: the flow goes on
// and the one-time code is generated. Only a real "no SIM" or a readable
// mismatch stops sign-in.
//
// The native reader is the local module in apps/mobile/modules/sim-number.
// If it is missing (Expo Go has no custom native modules), the check is
// skipped rather than trapping the user.

import { requireNativeModule } from 'expo-modules-core';
import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile';
import { PermissionsAndroid, Platform, type Permission } from 'react-native';

type SimInfo = {
  phoneNumber?: string | null;
  phoneNumbers?: string[];
  simState?: number;
  simStates?: number[];
  simPresent?: boolean;
  simCount?: number;
  carrierName?: string;
  hasReadNumbers?: boolean;
  hasReadState?: boolean;
};

export type SimCheckResult =
  | { ok: true; deviceNumber: string | null; numberUnreadable?: boolean }
  | {
      ok: false;
      reason: 'permission_denied' | 'no_sim' | 'mismatch';
      deviceNumber?: string;
    };

const RATIONALE = {
  title: 'Allow phone access',
  message:
    'Sealine checks this phone’s SIM so your one-time code is created on this device. No SMS is sent.',
  buttonPositive: 'Allow',
  buttonNegative: 'Not now',
} as const;

async function requestOne(permission: Permission): Promise<boolean> {
  const already = await PermissionsAndroid.check(permission);
  if (already) return true;
  const status = await PermissionsAndroid.request(permission, RATIONALE);
  return status === PermissionsAndroid.RESULTS.GRANTED;
}

async function requestPhonePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    // READ_PHONE_STATE is the one that gives us SIM slots + states.
    if (!(await requestOne(PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE))) {
      return false;
    }
    // READ_PHONE_NUMBERS is the number itself. If the user says no, keep going:
    // some Android versions still expose line1Number through READ_PHONE_STATE.
    try {
      await requestOne(PermissionsAndroid.PERMISSIONS.READ_PHONE_NUMBERS);
    } catch {
      // Permission not declared / not supported — not fatal.
    }
    return true;
  } catch {
    return false;
  }
}

/** Drop placeholders like "Unknown", "", "0000000000". */
function usableNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || /^unknown$/i.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 6 || /^0+$/.test(digits)) return null;
  return trimmed;
}

/** Normalize a raw SIM number to E.164 using the typed number's country. */
function normalizeToE164(raw: string, likeE164: string): string | null {
  const cleaned = raw.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  if (!cleaned) return null;

  const like = parsePhoneNumberFromString(likeE164);
  const attempts: Array<() => ReturnType<typeof parsePhoneNumberFromString>> = [
    () => parsePhoneNumberFromString(cleaned),
    () => (like?.country ? parsePhoneNumberFromString(cleaned, like.country) : undefined),
    () => (/^\d{8,15}$/.test(cleaned) ? parsePhoneNumberFromString(`+${cleaned}`) : undefined),
  ];

  for (const attempt of attempts) {
    const parsed = attempt();
    if (parsed?.isValid()) return parsed.number;
  }
  return null;
}

function sameNumber(a: string, b: string): boolean {
  if (a === b) return true;
  const pa = parsePhoneNumberFromString(a);
  const pb = parsePhoneNumberFromString(b);
  return !!pa && !!pb && pa.country === pb.country && pa.nationalNumber === pb.nationalNumber;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function mask(number: string | null | undefined): string | null {
  if (!number) return null;
  return `***${number.slice(-4)}`;
}

export async function checkSimMatches(enteredE164: string): Promise<SimCheckResult> {
  // No SIM API on iOS — do not dead-end the app there.
  if (Platform.OS !== 'android') {
    return { ok: true, deviceNumber: null, numberUnreadable: true };
  }

  let native: { getSimInfo(): SimInfo };
  try {
    native = requireNativeModule('SimNumber') as { getSimInfo(): SimInfo };
  } catch {
    // Expo Go / build without the local module: skip instead of blocking.
    if (__DEV__) console.log('[sim] native module missing — skipping SIM check');
    return { ok: true, deviceNumber: null, numberUnreadable: true };
  }

  if (!(await requestPhonePermissions())) {
    return { ok: false, reason: 'permission_denied' };
  }

  let info: SimInfo;
  try {
    info = native.getSimInfo();
  } catch {
    return { ok: true, deviceNumber: null, numberUnreadable: true };
  }

  if (__DEV__) {
    console.log('[sim] info', {
      simPresent: info?.simPresent,
      simCount: info?.simCount,
      simState: info?.simState,
      simStates: info?.simStates,
      carrier: info?.carrierName,
      numbers: (info?.phoneNumbers ?? []).map(mask),
    });
  }

  if (info?.simPresent === false) {
    return { ok: false, reason: 'no_sim' };
  }

  const rawNumbers = unique(
    [info?.phoneNumber, ...(info?.phoneNumbers ?? [])].filter(
      (v): v is string => usableNumber(v) !== null,
    ),
  );

  // SIM is there but the OS did not give us a number: continue.
  if (rawNumbers.length === 0) {
    return { ok: true, deviceNumber: null, numberUnreadable: true };
  }

  const normalized = unique(
    rawNumbers
      .map((raw) => normalizeToE164(raw, enteredE164))
      .filter((v): v is string => v !== null),
  );

  if (normalized.length === 0) {
    return { ok: true, deviceNumber: null, numberUnreadable: true };
  }

  if (normalized.some((number) => sameNumber(number, enteredE164))) {
    return { ok: true, deviceNumber: enteredE164 };
  }

  return { ok: false, reason: 'mismatch', deviceNumber: normalized[0] };
}

/** User-facing copy for a failed SIM check. */
export function simCheckMessage(
  result: Extract<SimCheckResult, { ok: false }>,
  entered: string,
): string {
  switch (result.reason) {
    case 'permission_denied':
      return 'Phone permission is off. Open Settings → Apps → Sealine → Permissions → Phone, turn it on, then try again.';
    case 'no_sim':
      return 'No SIM found in this phone. Insert the SIM for this number and try again.';
    case 'mismatch':
      return `This number is not the SIM in this phone. Put the SIM for ${entered} in this phone, or sign in on the phone that has it.`;
  }
}
