// What the app asks for, in plain words, before the phone asks (prototype "permissions").
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { APP_NAME } from '@wpt/shared';
import { useApp } from '@/lib/app';
import { requestContactsPermission, syncContacts } from '@/lib/contacts-sync';
import { askNotifications } from '@/lib/push';
import { Btn, F, T, useColors, type IconName } from '@/components/ui';

const LIST: [IconName, string, string][] = [
  ['people-outline', 'Contacts', `Finds people you know who are on ${APP_NAME}. Only scrambled numbers are checked.`],
  ['notifications-outline', 'Notifications', 'Tells you about new messages and calls when the app is closed.'],
  ['mic-outline', 'Microphone and camera', 'For calls, voice messages and photos. You are asked when you first use them.'],
];
export default function Permissions() {
  const c = useColors();
  const { client } = useApp();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    // One question after the other; "no" is fine everywhere.
    const contacts = await requestContactsPermission().catch(() => false);
    await askNotifications().catch(() => false);
    if (contacts) void syncContacts().then(() => client.refreshNames());
    router.replace('/chats');
  };
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg, padding: 20 }}>
      <ScrollView contentContainerStyle={{ paddingTop: 36, gap: 26 }}>
        <View style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={{ color: c.text, fontFamily: F.heading, fontSize: 29 }}>A few permissions</Text>
          <T dim>The app works best with these. You can change them later in your phone&apos;s settings.</T>
        </View>
        {LIST.map(([icon, title, text]) => (
          <View key={title} style={{ flexDirection: 'row', gap: 16 }}>
            <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: c.accentDim, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={icon} size={23} color={c.accent} /></View>
            <View style={{ flex: 1 }}><T bold size={16}>{title}</T><T dim size={14}>{text}</T></View>
          </View>
        ))}
      </ScrollView>
      <View style={{ gap: 10, paddingTop: 12 }}>
        <Btn title="Continue" busy={busy} onPress={() => void go()} />
        <Btn title="Not now" kind="plain" disabled={busy} onPress={() => router.replace('/chats')} />
      </View>
    </SafeAreaView>
  );
}
