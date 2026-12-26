import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useApp, useChat, useLive } from '@/lib/app';
import { useBlocked } from '@/lib/blocked';
import { useContacts } from '@/lib/contacts-sync';
import { Avatar, Btn, Row, Screen, T, Toggle, lastSeen, useTools } from '@/components/ui';

export default function ContactInfo() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const chat = useChat(userId);
  const { client, calls } = useApp();
  const live = useLive();
  const blocked = useBlocked();
  const { ask, toast, fail } = useTools();
  const number = useContacts().onSealine.find((p) => p.userId === userId)?.e164;
  if (!chat) return <Screen title="Contact info">{null}</Screen>;
  const p = live.presenceOf(userId);
  const isBlocked = blocked.has(userId);
  return (
    <Screen title="Contact info">
      <View style={{ alignItems: 'center', gap: 6, paddingVertical: 16, paddingHorizontal: 24 }}>
        <Avatar id={userId} name={chat.name} photo={chat.photo} size={112} />
        <T bold size={23} center style={{ marginTop: 10 }}>{chat.name}</T>
        {number ? <T dim>{number}</T> : null}
        <T dim size={14}>{chat.gone ? 'Account deleted' : p?.online ? 'Online' : p?.lastSeenAt ? lastSeen(p.lastSeenAt) : ''}</T>
        {chat.about ? <T center style={{ marginTop: 4 }}>{chat.about}</T> : null}
        {!chat.gone && !isBlocked ? (
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
            <Btn small kind="plain" icon="call-outline" title="Voice call" onPress={() => void calls.start(userId, false)} />
            <Btn small kind="plain" icon="videocam-outline" title="Video call" onPress={() => void calls.start(userId, true)} />
          </View>
        ) : null}
      </View>
      <Row icon="notifications-off-outline" label="Mute" hint="No notification for this chat" right={<Toggle label="Mute" on={!!chat.muted} onChange={(v) => void client.setMuted(userId, v).catch(fail)} />} />
      <Row icon="lock-closed-outline" label="End-to-end encrypted" hint={chat.verified ? 'Security code compared' : 'Only the two of you can read messages and hear calls. Tap to compare the security code.'} {...(chat.gone ? {} : { onPress: () => router.push({ pathname: '/security-code/[userId]', params: { userId } }) })} />
      {chat.gone ? null : (
        <>
          <Row icon="ban-outline" label={isBlocked ? 'Unblock' : 'Block'} danger={!isBlocked} onPress={() => isBlocked
            ? void blocked.unblock({ userId }).then(() => toast('Unblocked')).catch(fail)
            : ask({ title: `Block ${chat.name}?`, text: "You can't write to or call each other any more. They are not told.", ok: 'Block', danger: true, run: () => blocked.block(userId) })} />
          <Row icon="flag-outline" label="Report" danger onPress={() => router.push({ pathname: '/report/[chatId]', params: { chatId: userId } })} />
        </>
      )}
    </Screen>
  );
}
