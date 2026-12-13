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
import { unregisterPushToken } from '@/lib/push';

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
    await unregisterPushToken(); // S4-C8: before the tokens are deleted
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