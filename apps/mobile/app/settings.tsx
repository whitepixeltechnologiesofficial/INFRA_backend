import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { APP_NAME } from '@wpt/shared';
import { authPost } from '@/lib/api';
import { signOut, useApp } from '@/lib/app';
import { useBlocked } from '@/lib/blocked';
import { askNotifications, notificationState } from '@/lib/push';
import type { ThemeMode } from '@/lib/theme';
import { useThemeContext } from '@/providers/ThemeProvider';
import { Avatar, Btn, F, Label, Row, Screen, T, Toggle, fileSize, useColors, useTools } from '@/components/ui';

export default function Settings() {
  const c = useColors();
  const { account, setAccount, session, files } = useApp();
  const { themeMode, setThemeMode } = useThemeContext();
  const { ask, toast, fail } = useTools();
  const blocked = useBlocked();
  const [allowed, setAllowed] = useState<'on' | 'ask' | 'off'>('on');
  const [used, setUsed] = useState('');
  useEffect(() => {
    void notificationState().then(setAllowed).catch(() => undefined);
    void files.used().then((n) => setUsed(fileSize(n))).catch(() => undefined);
  }, [files]);
  const change = async (patch: { presenceVisible?: boolean; notificationsEnabled?: boolean }) => {
    if (!account) return;
    setAccount({ ...account, ...patch });
    try {
      await authPost('/account/settings', patch);
    } catch (e) {
      setAccount(account);
      fail(e);
    }
  };
  const web = account?.devices.some((d) => d.type === 'web');
  return (
    <Screen title="Settings">
      <Pressable accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push('/edit-profile')} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 16, padding: 20, backgroundColor: pressed ? c.bg2 : 'transparent' })}>
        <Avatar id={session.userId} name={account?.name ?? ''} photo={account?.photo} size={64} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: c.text, fontFamily: F.heading, fontSize: 20 }}>{account?.name ?? '…'}</Text>
          <T dim size={14} lines={2}>{account?.about || 'Edit your profile'}</T>
        </View>
      </Pressable>
      <Label>Preferences</Label>
      {allowed === 'on' ? (
        <Row icon="notifications-outline" label="Notifications" hint="Show who wrote, never what" right={<Toggle label="Notifications" on={account?.notificationsEnabled ?? true} disabled={!account} onChange={(v) => void change({ notificationsEnabled: v })} />} />
      ) : (
        <Row icon="notifications-off-outline" label="Notifications are off" hint={allowed === 'off' ? "Turn them on in your phone's settings" : undefined} right={allowed === 'ask' ? <Btn small title="Turn on" onPress={() => void askNotifications().then(async () => setAllowed(await notificationState()))} /> : <View />} />
      )}
      <Row icon="eye-outline" label="Show when I'm online" hint="If off, you can't see others' status either" right={<Toggle label="Show when I'm online" on={account?.presenceVisible ?? true} disabled={!account} onChange={(v) => void change({ presenceVisible: v })} />} />
      <View style={{ paddingHorizontal: 20, paddingVertical: 10, gap: 10 }}>
        <T size={16}>Theme</T>
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', gap: 4, padding: 4, borderRadius: 13, backgroundColor: c.bg3 }}>
          {(['system', 'light', 'dark'] as ThemeMode[]).map((t) => (
            <Pressable key={t} accessibilityRole="radio" accessibilityState={{ checked: themeMode === t }} onPress={() => setThemeMode(t)} style={{ flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: themeMode === t ? c.bg : 'transparent' }}>
              <Text style={{ color: themeMode === t ? c.text : c.textDim, fontFamily: F.bold, fontSize: 14 }}>{t === 'system' ? 'Like phone' : t === 'light' ? 'Light' : 'Dark'}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Label>Account</Label>
      <Row icon="call-outline" label="Change phone number" hint={account?.phoneNumber ?? undefined} onPress={() => router.push('/change-number')} />
      <Row icon="laptop-outline" label="Linked devices" hint={web ? 'A browser is linked' : 'Use your account on a computer'} onPress={() => router.push('/devices')} />
      <Row icon="ban-outline" label="Blocked people" hint={blocked.list.length ? String(blocked.list.length) : undefined} onPress={() => router.push('/blocked')} />
      <Row icon="save-outline" label="Backup" hint="Save your chats in a file with a password" onPress={() => router.push('/backup')} />
      <Row icon="folder-outline" label="Photos and files" hint={used ? `${used} on this phone` : undefined} right={<View />} />
      <Label>{' '}</Label>
      <Row icon="log-out-outline" label="Log out" onPress={() => ask({ title: 'Log out?', text: 'Your chats are only on this phone. Logging out deletes them here and logs out the linked browser too. Make a backup first if you want to keep them.', ok: 'Log out', danger: true, run: () => signOut(true) })} />
      <Row icon="trash-outline" label="Delete account" danger onPress={() => ask({
        title: 'Delete your account?', must: 'DELETE', ok: 'Delete', danger: true,
        text: 'Your account, profile and all chats on this phone are deleted for good. Others keep the messages you sent them. This number can sign up again after 48 hours.',
        run: async () => {
          await authPost('/account/delete', { confirm: 'DELETE' });
          await signOut(false);
          toast('Your account is deleted');
        },
      })} />
      <T dim size={13} center style={{ paddingTop: 22 }}>{APP_NAME} {Constants.expoConfig?.version ?? ''}</T>
    </Screen>
  );
}
