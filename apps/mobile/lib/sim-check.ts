// lib/sim-check.ts
//
// OTPmethod — confirm the number the user typed belongs to a SIM in THIS phone.
//
// Two very different environments:
//
//   installed app (dev/release build)
//     The local native module reads every active subscription and compares
//     line1Number with the typed number. If Android exposes no number, we do
//     NOT let the login through; the caller offers the reverse-SMS fallback.
//
//   Expo Go
//     Expo Go cannot load the local module and exposes no API for line1Number.
//     expo-cellular can tell us the carrier, but a carrier does NOT prove the
//     typed number. So Expo Go always fails closed here and the caller sends
//     the user to reverse SMS (one tap) instead.
//
// A readable number that differs from the typed number is always a hard stop.

import * as Cellular from 'expo-cellular';
import Constants, { ExecutionEnvironment } from 'expo-constants';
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

export type SimCheckFailureReason =
  | 'permission_denied'
  | 'no_sim'
  | 'mismatch'
  | 'unverified_client'
  | 'number_unreadable';

export type SimCheckResult =
  | { ok: true; deviceNumber: string }
  | {
      ok: false;
      reason: SimCheckFailureReason;
      deviceNumber?: string;
      /** Carrier seen by expo-cellular (Expo Go only), for the error copy. */
      carrier?: string;
    };

const RATIONALE = {
  title: 'Allow phone access',
  message:
    'Sealine checks this phone’s SIM so your one-time code is created on this device. No SMS is sent.',
  buttonPositive: 'Allow',
  buttonNegative: 'Not now',
} as const;

/** The app the user sees this dialog in (Expo Go while testing, the built app otherwise). */
const APP_LABEL =
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient
    ? 'Expo Go'
    : (Constants.expoConfig?.name ?? 'Sealine');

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

/**
 * Expo Go path. expo-cellular can read the carrier, but not the SIM's phone
 * number, so it can never prove the typed number. Fail closed and hand the
 * user to reverse SMS.
 */
async function checkWithCellular(enteredE164: string): Promise<SimCheckResult> {
  let carrier: string | undefined;
  try {
    const permission = await Cellular.requestPermissionsAsync();
    if (permission.granted) {
      carrier = (await Cellular.getCarrierNameAsync().catch(() => null)) ?? undefined;
    }
  } catch {
    // expo-cellular unavailable — still fail closed, just without a carrier.
  }

  if (__DEV__) {
    console.log('[sim] expo-go cannot verify the SIM number', {
      carrier,
      expectedCountry: parsePhoneNumberFromString(enteredE164)?.country ?? null,
    });
  }

  return { ok: false, reason: 'unverified_client', carrier };
}

export async function checkSimMatches(enteredE164: string): Promise<SimCheckResult> {
  // No SIM API on iOS — reverse SMS is the only proof there.
  if (Platform.OS !== 'android') {
    return { ok: false, reason: 'unverified_client' };
  }

  let native: { getSimInfo(): SimInfo };
  try {
    native = requireNativeModule('SimNumber') as { getSimInfo(): SimInfo };
  } catch {
    // Expo Go / build without the local module.
    return checkWithCellular(enteredE164);
  }

  if (!(await requestPhonePermissions())) {
    return { ok: false, reason: 'permission_denied' };
  }

  let info: SimInfo;
  try {
    info = native.getSimInfo();
  } catch {
    return { ok: false, reason: 'number_unreadable' };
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

  // SIM is there but the OS did not give us a number: do not guess.
  if (rawNumbers.length === 0) {
    return { ok: false, reason: 'number_unreadable' };
  }

  const normalized = unique(
    rawNumbers
      .map((raw) => normalizeToE164(raw, enteredE164))
      .filter((v): v is string => v !== null),
  );

  if (normalized.length === 0) {
    return { ok: false, reason: 'number_unreadable' };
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
      return `Phone permission is off. Open Settings → Apps → ${APP_LABEL} → Permissions → Phone, turn it on, then try again.`;
    case 'no_sim':
      return 'No SIM found in this phone. Insert the SIM for this number and try again.';
    case 'mismatch':
      return `This number is not the SIM in this phone. Put the SIM for ${entered} in this phone, or sign in on the phone that has it.`;
    case 'unverified_client':
      return result.carrier
        ? `Expo Go can see your ${result.carrier} SIM, but it cannot read the SIM’s phone number. Open the installed Sealine app, or verify with one SMS instead.`
        : 'Expo Go cannot read this phone’s SIM number. Open the installed Sealine app, or verify with one SMS instead.';
    case 'number_unreadable':
      return 'Android did not expose this SIM’s phone number, so we cannot confirm it. Verify with one SMS instead.';
  }
}
