// Notifications. They say WHO wrote or called, never what (PRD 5.12).
//
// With the app closed, the backend sends them through Google (FCM) or Apple
// (APNs); that needs the keys of those services (LAUNCH.md). While the app is
// still running behind another app, it shows them itself.
import { AppState, Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { APP_NAME } from '@wpt/shared';
import { authPost } from './api';

const native = Platform.OS === 'android' || Platform.OS === 'ios';
let remote = false;
export const isOnScreen = (): boolean => AppState.currentState === 'active' || !native;

if (native) {
  // The open app shows messages and calls itself.
  Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false }) });
}

/** Android groups notifications in channels the person can turn off one by one. */
async function channels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const lockscreenVisibility = Notifications.AndroidNotificationVisibility.PUBLIC;
  await Notifications.setNotificationChannelAsync('messages', { name: 'Messages', importance: Notifications.AndroidImportance.HIGH, lockscreenVisibility });
  await Notifications.setNotificationChannelAsync('calls', { name: 'Incoming calls', importance: Notifications.AndroidImportance.MAX, lockscreenVisibility, vibrationPattern: [0, 800, 800, 800, 800, 800], sound: 'default', bypassDnd: false });
}
export async function notificationState(): Promise<'on' | 'ask' | 'off'> {
  if (!native) return 'off';
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'on' : p.canAskAgain ? 'ask' : 'off';
}
export async function askNotifications(): Promise<boolean> {
  if (!native) return false;
  await channels(); // Android 13+ only asks once a channel exists
  const ok = (await Notifications.requestPermissionsAsync()).granted;
  if (ok) await registerPush();
  return ok;
}

/** Tells the backend where to reach this phone. Never asks for permission itself. */
export async function registerPush(): Promise<void> {
  if (!native || Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return;
  try {
    await channels();
    if (!(await Notifications.getPermissionsAsync()).granted) return;
    const { data } = await Notifications.getDevicePushTokenAsync();
    if (typeof data !== 'string' || !data) return;
    await authPost('/push/register', { token: data, platform: Platform.OS });
    remote = true;
  } catch (e) {
    // No Firebase or Apple keys in this build: messages still arrive while the app runs.
    if (__DEV__) console.log('[push] not available', e instanceof Error ? e.message : e);
  }
}

export async function notifyLocal(kind: 'message' | 'call', chatId: string, body: string): Promise<void> {
  if (!native || isOnScreen() || remote) return; // the backend's own notification comes too
  await Notifications.scheduleNotificationAsync({
    identifier: `${kind}:${chatId}`,
    content: { title: APP_NAME, body, sound: 'default', data: { kind, chatId } },
    trigger: Platform.OS === 'android' ? { channelId: kind === 'call' ? 'calls' : 'messages' } : null,
  }).catch(() => undefined);
}
export async function clearNotifications(): Promise<void> {
  if (native) await Notifications.dismissAllNotificationsAsync().catch(() => undefined);
}

/** The chat of a notification the person tapped, also when that started the app. */
export function onNotificationTap(open: (chatId: string) => void): () => void {
  if (!native) return () => undefined;
  const go = (r: Notifications.NotificationResponse | null) => {
    const d = r?.notification.request.content.data as { chatId?: unknown } | undefined;
    if (typeof d?.chatId === 'string') open(d.chatId);
  };
  const last = Notifications.getLastNotificationResponse();
  if (last) {
    go(last);
    Notifications.clearLastNotificationResponse();
  }
  const sub = Notifications.addNotificationResponseReceivedListener(go);
  return () => sub.remove();
}
