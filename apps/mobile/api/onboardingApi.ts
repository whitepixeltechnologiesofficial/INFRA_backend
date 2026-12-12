// api/onboardingApi.ts
//
// ONB — API layer for onboarding.
//
// SECURITY: All authenticated endpoints now receive the JWT via
// Authorization header. userId is derived from the token server-side,
// never sent in request bodies. This prevents IDOR attacks.

import * as SecureStore from 'expo-secure-store';
import type { VerifyCheckResult } from '@/lib/verify-flow';

const BACKEND_URL =
  process.env.EXPO_PUBLIC_BACKEND_URL ?? 'http://localhost:4000';
const API_BASE = `${BACKEND_URL}/api/v1/onboarding`;
const PROFILE_BASE = `${BACKEND_URL}/api/v1/profile`;

// ── Unauthenticated POST (verify start/check, accept-legal, refresh) ──
async function apiPost<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = await res.json();

  if (!res.ok) {
    const error = new Error(data.error || `HTTP ${res.status}`);
    (error as any).status = res.status;
    (error as any).body = data;
    throw error;
  }

  return data as T;
}

// ── Authenticated POST (profile, session/check) ──
async function apiAuthPost<T>(path: string, body: unknown): Promise<T> {
  const token = await SecureStore.getItemAsync('accessToken');

  const res = await fetch(`${PROFILE_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const data = await res.json();

  if (!res.ok) {
    const error = new Error(data.error || `HTTP ${res.status}`);
    (error as any).status = res.status;
    (error as any).body = data;
    throw error;
  }

  return data as T;
}

// ── Authenticated POST for onboarding routes (session/check) ──
async function apiOnboardingAuthPost<T>(path: string, body: unknown): Promise<T> {
  const token = await SecureStore.getItemAsync('accessToken');

  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const data = await res.json();

  if (!res.ok) {
    const error = new Error(data.error || `HTTP ${res.status}`);
    (error as any).status = res.status;
    (error as any).body = data;
    throw error;
  }

  return data as T;
}

// ── Types ──

export type DevicePlatform = 'ios' | 'android' | 'web';

// ── S4-B1 / S4-C2: reverse-SMS verification (replaces OTP) ──
export type StartVerificationParams = {
  phoneNumber: string;
  platform: 'ios' | 'android';
};
export type StartVerificationResult = {
  verificationId: string;
  pollToken: string;
  /** Exact SMS text to send, e.g. "SEALINE VERIFY 7KQ2M9XA". */
  smsText: string;
  /** The gateway phone's number (E.164) the SMS goes to. */
  gatewayNumber: string;
  expiresInSeconds: number;
};
export type CheckVerificationParams = { verificationId: string; pollToken: string };
export type { VerifyCheckResult as CheckVerificationResult } from '@/lib/verify-flow';

// ── OTPmethod: backend + phone derive the same 6-digit code ──
export type StartDeviceOtpParams = {
  phoneNumber: string;
  platform: 'ios' | 'android';
};
export type StartDeviceOtpResult = {
  verificationId: string;
  /** Random one-time value both sides hash with the phone number. */
  challenge: string;
  expiresInSeconds: number;
};

export type ConfirmDeviceOtpParams = { verificationId: string; otp: string };
export type ConfirmDeviceOtpResult = {
  status: 'success';
  routing: 'chats' | 'profile_setup';
  accessToken: string;
  refreshToken: string;
  userId: string;
  sessionId: string;
  deviceId: string;
};

export type CheckExistingUserParams = { phoneNumber: string };
export type CheckExistingUserResult = { exists: boolean };

export type CreateProfileParams = {
  name: string;
  photo?: string;
  about: string;
};

export type CreateProfileResult = {
  success: true;
  userId: string;
  profile: {
    id: string;
    name: string;
    photo?: string;
    about: string;
    phoneNumber: string;
    createdAt: string;
  };
};

export type GetProfileResult = {
  id: string;
  name: string;
  photo?: string;
  about: string;
  phoneNumber: string;
  createdAt: string;
  updatedAt: string;
};

export type UpdateProfileParams = {
  name?: string;
  photo?: string;
  about?: string;
};

export type UpdateProfileResult = {
  success: true;
  profile: GetProfileResult;
};

export type LoginHandoffParams = {
  refreshToken: string;
  deviceInfo: {
    deviceId: string;
    deviceName: string;
    platform: 'ios' | 'android' | 'web';
  };
};

export type LoginHandoffResult = {
  success: true;
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  deviceId: string;
  message: string;
  previousDevicesLoggedOut: number;
};

export const onboardingApi = {
  /** S4-C2: ask the server for a code + the gateway number. */
  async startVerification({ phoneNumber, platform }: StartVerificationParams): Promise<StartVerificationResult> {
    return apiPost<StartVerificationResult>('/verify/start', { phoneNumber, platform });
  },

  /** S4-C2: ask whether our SMS has arrived (called every 2 s). */
  async checkVerification({ verificationId, pollToken }: CheckVerificationParams): Promise<VerifyCheckResult> {
    return apiPost<VerifyCheckResult>('/verify/check', { verificationId, pollToken });
  },

  /** OTPmethod: get the one-time challenge the phone derives its code from. */
  async startDeviceOtp({ phoneNumber, platform }: StartDeviceOtpParams): Promise<StartDeviceOtpResult> {
    return apiPost<StartDeviceOtpResult>('/otp/start', { phoneNumber, platform });
  },

  /** OTPmethod: send the code the phone derived; the server compares it. */
  async confirmDeviceOtp({ verificationId, otp }: ConfirmDeviceOtpParams): Promise<ConfirmDeviceOtpResult> {
    return apiPost<ConfirmDeviceOtpResult>('/otp/confirm', { verificationId, otp });
  },

  async checkExistingUser({ phoneNumber }: CheckExistingUserParams): Promise<CheckExistingUserResult> {
    return apiPost<CheckExistingUserResult>('/check-existing-user', { phoneNumber });
  },

  async handleLoginHandoff({
    refreshToken,
    deviceInfo,
  }: LoginHandoffParams): Promise<LoginHandoffResult> {
    return apiPost<LoginHandoffResult>('/login/handoff', {
      refreshToken,
      deviceInfo,
    });
  },

  async checkSessionValidity({
    deviceId,
  }: {
    deviceId: string;
  }): Promise<{ isValid: boolean; message?: string }> {
    return apiOnboardingAuthPost<{ isValid: boolean; message?: string }>('/session/check', {
      deviceId,
    });
  },

  async createProfile({ name, photo, about }: CreateProfileParams): Promise<CreateProfileResult> {
    return apiAuthPost<CreateProfileResult>('/create', {
      name,
      photo,
      about,
    });
  },

  async getProfile(): Promise<GetProfileResult> {
    return apiAuthPost<GetProfileResult>('/get', {});
  },

  async updateProfile({ name, photo, about }: UpdateProfileParams): Promise<UpdateProfileResult> {
    return apiAuthPost<UpdateProfileResult>('/update', {
      name,
      photo,
      about,
    });
  },

  async acceptLegal(phoneNumber: string): Promise<{ success: true }> {
    return apiPost<{ success: true }>('/accept-legal', { phoneNumber });
  },

  async refreshTokens(refreshToken: string): Promise<{ accessToken: string }> {
    return apiPost<{ accessToken: string }>('/refresh', { refreshToken });
  },
};