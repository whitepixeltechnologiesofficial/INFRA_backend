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
