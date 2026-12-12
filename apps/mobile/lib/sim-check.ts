// lib/sim-check.ts
//
// OTPmethod — confirm the number the user typed belongs to a SIM in THIS phone.
//
// Android only: iOS exposes no API for the SIM's own number. The native side is
// the local Expo module in apps/mobile/modules/sim-number. If it is missing
// (e.g. running in Expo Go, which has no custom native modules), the check
// fails closed with a clear reason instead of crashing.
//
// Product decision (card OTPmethod): a mismatch or an unreadable number BLOCKS
// sign-in. Carriers often do not store line1Number, so users on such SIMs will
// see the "can't read this SIM's number" message. That is deliberate.

import { requireNativeModule } from 'expo-modules-core';
import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile';
import { PermissionsAndroid, Platform, type Permission } from 'react-native';

/** TelephonyManager.SIM_STATE_READY */
export const SIM_STATE_READY = 5;

type SimInfo = {
  phoneNumber: string | null;
  simState: number;
  carrierName: string;
  hasReadNumbers: boolean;
  hasReadState: boolean;
};

export type SimCheckResult =
  | { ok: true; deviceNumber: string }
  | {
      ok: false;
      reason: 'unsupported' | 'permission_denied' | 'no_sim' | 'unavailable' | 'mismatch';
      deviceNumber?: string;
    };

/** Normalize a raw SIM number the same way the backend normalizes E.164. */
function normalizeToE164(raw: string, likeE164: string): string | null {
  const like = parsePhoneNumberFromString(likeE164);
  const attempts: Array<() => ReturnType<typeof parsePhoneNumberFromString>> = [
    () => parsePhoneNumberFromString(raw),
    () => (like?.country ? parsePhoneNumberFromString(raw, like.country) : undefined),
    () => (/^\d{8,15}$/.test(raw) ? parsePhoneNumberFromString(`+${raw}`) : undefined),
  ];

  for (const attempt of attempts) {
    const parsed = attempt();
    if (parsed?.isValid()) return parsed.number;
  }
  return null;
}

async function requestPhonePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;

  const wanted: Permission[] = [PermissionsAndroid.PERMISSIONS.READ_PHONE_STATE];
  if (PermissionsAndroid.PERMISSIONS.READ_PHONE_NUMBERS) {
    wanted.push(PermissionsAndroid.PERMISSIONS.READ_PHONE_NUMBERS);
  }

  try {
    for (const permission of wanted) {
      const already = await PermissionsAndroid.check(permission);
      if (already) continue;
      const status = await PermissionsAndroid.request(permission);
      if (status !== PermissionsAndroid.RESULTS.GRANTED) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function checkSimMatches(enteredE164: string): Promise<SimCheckResult> {
  if (Platform.OS !== 'android') {
    return { ok: false, reason: 'unsupported' };
  }

  // Resolve the native module first: in Expo Go it is absent, and asking for
  // phone permissions there would only produce a misleading prompt.
  let native: { getSimInfo(): SimInfo };
  try {
    native = requireNativeModule('SimNumber') as { getSimInfo(): SimInfo };
  } catch {
    // Expo Go, or a build that did not include the local module.
    return { ok: false, reason: 'unavailable' };
  }

  if (!(await requestPhonePermissions())) {
    return { ok: false, reason: 'permission_denied' };
  }

  let info: SimInfo;
  try {
    info = native.getSimInfo();
  } catch {
    return { ok: false, reason: 'unavailable' };
  }

  if (!info || info.simState !== SIM_STATE_READY) {
    return { ok: false, reason: 'no_sim' };
  }

  if (!info.phoneNumber) {
    return { ok: false, reason: 'unavailable' };
  }

  const deviceNumber = normalizeToE164(info.phoneNumber, enteredE164);
  if (!deviceNumber) {
    return { ok: false, reason: 'unavailable' };
  }

  if (deviceNumber !== enteredE164) {
    return { ok: false, reason: 'mismatch', deviceNumber };
  }

  return { ok: true, deviceNumber };
}

/** User-facing copy for a failed SIM check. */
export function simCheckMessage(result: Extract<SimCheckResult, { ok: false }>, entered: string): string {
  switch (result.reason) {
    case 'unsupported':
      return 'SIM verification is only available in the Android app. Please sign in on the phone that owns this number.';
    case 'permission_denied':
      return 'Allow Phone permission so the app can confirm this number belongs to this phone.';
    case 'no_sim':
      return 'No SIM found in this phone. Insert the SIM for this number and try again.';
    case 'unavailable':
      return "We couldn't read this phone's SIM number. Make sure the SIM is inserted and Phone permission is allowed, then try again.";
    case 'mismatch':
      return `This number is not the SIM in this phone. Put the SIM for ${entered} in this phone, or sign in on the phone that has it.`;
  }
}
