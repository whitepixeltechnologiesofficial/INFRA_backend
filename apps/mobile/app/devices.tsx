// Linked devices: this phone and at most one browser (PRD 5.18).
import { View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { authPost } from '@/lib/api';
import { useApp } from '@/lib/app';
import { Btn, Label, Note, Row, Screen, listTime, useTools } from '@/components/ui';

export default function Devices() {
  const { account, client } = useApp();
  const { ask, toast } = useTools();
  useFocusEffect(useCallback(() => void client.syncAccount().catch(() => undefined), [client]));
  const web = account?.devices.find((d) => d.type === 'web');
  return (
    <Screen title="Linked devices">
      <Note>Open {process.env.EXPO_PUBLIC_WEB_URL?.replace(/^https?:\/\//, '') ?? 'the web app'} on your computer. It shows a code. Scan it with this phone.</Note>
      <View style={{ paddingHorizontal: 20, paddingBottom: 10 }}><Btn title={web ? 'Link another browser' : 'Link a browser'} icon="qr-code-outline" onPress={() => router.push('/scan')} /></View>
      {web ? (
        <>
          <Label>Linked now</Label>
          <Row icon="laptop-outline" label="Browser" hint={`Linked ${listTime(new Date(web.linkedAt).getTime())}${web.lastSeenAt ? `, last used ${listTime(new Date(web.lastSeenAt).getTime())}` : ''}`} right={<Btn small kind="plain" title="Log out" onPress={() => ask({ title: 'Log out the browser?', text: 'The chats in that browser are deleted. Your phone keeps everything.', ok: 'Log out', danger: true, run: async () => {
            await authPost('/account/unlink-web');
            await client.syncAccount();
            toast('The browser is logged out');
          } })} />} />
          <Note>Only one browser can be linked at a time.</Note>
        </>
      ) : null}
      <Label>This phone</Label>
      <Row icon="phone-portrait-outline" label="This phone" hint="Active now" right={<View />} />
    </Screen>
  );
}
