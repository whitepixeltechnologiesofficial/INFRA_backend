// All chats (prototype screen "chatlist").
import { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Redirect, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { sortedChats, type ChatWithMessages } from '@wpt/messaging';
import { shortPreview, useApp, useChats, useLive } from '@/lib/app';
import { askNotifications, notificationState } from '@/lib/push';
import { Avatar, Btn, ChatAvatar, Empty, F, IconBtn, SearchBox, StatusIcon, T, listTime, useColors, useTools } from '@/components/ui';

function ChatRow({ chat }: { chat: ChatWithMessages }) {
  const c = useColors();
  const live = useLive();
  const { client } = useApp();
  const { sheet, ask, fail } = useTools();
  const last = chat.messages[chat.messages.length - 1];
  const typing = live.typingIn(chat.id);
  const who = chat.kind === 'group' && last && last.kind !== 'system' && last.senderUserId ? `${live.nameOf(last.senderUserId)}: ` : '';
  const inGroup = chat.kind === 'group' && !chat.group?.left;
  const menu = () => sheet(chat.name, [
    { icon: chat.muted ? 'notifications-outline' : 'notifications-off-outline', label: chat.muted ? 'Unmute' : 'Mute notifications', run: () => void client.setMuted(chat.id, !chat.muted).catch(fail) },
    { icon: 'trash-outline', label: inGroup ? 'Clear messages' : 'Delete chat', danger: true, run: () => ask({ title: inGroup ? 'Clear this chat?' : 'Delete this chat?', text: `All messages in it are removed from this phone and can't be brought back.`, ok: inGroup ? 'Clear' : 'Delete', danger: true, run: () => (inGroup ? client.clearChat(chat.id) : client.deleteChat(chat.id)) }) },
  ]);
  return (
    <Pressable
      testID="chat-row"
      accessibilityRole="button"
      accessibilityLabel={`${chat.name}${chat.unread ? `, ${chat.unread} unread` : ''}`}
      onPress={() => router.push({ pathname: '/chat/[chatId]', params: { chatId: chat.id } })}
      onLongPress={menu}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingVertical: 11, backgroundColor: pressed ? c.bg2 : 'transparent' })}
    >
      <ChatAvatar chat={chat} size={52} online={!!live.presenceOf(chat.id)?.online} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text numberOfLines={1} style={{ flex: 1, color: c.text, fontFamily: F.bold, fontSize: 17 }}>{chat.name}</Text>
          <Text style={{ color: chat.unread ? c.accent : c.textMuted, fontFamily: F.body, fontSize: 13 }}>{listTime(last ? last.at : chat.updatedAt)}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {!typing.length && last?.mine && last.status && !last.deleted && last.kind !== 'call' ? <StatusIcon status={last.status} /> : null}
          <Text numberOfLines={1} style={{ flex: 1, color: typing.length ? c.accent : c.textDim, fontFamily: chat.unread ? F.bold : F.body, fontSize: 15 }}>
            {typing.length ? (chat.kind === 'group' ? `${live.nameOf(typing[0]!)} is typing…` : 'typing…') : last ? who + shortPreview(last, live.nameOf) : 'No messages yet'}
          </Text>
          {chat.muted ? <Ionicons name="notifications-off" size={14} color={c.textMuted} /> : null}
          {chat.unread ? <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: chat.muted ? c.textMuted : '#0C8378', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontFamily: F.bold, fontSize: 12 }}>{chat.unread > 99 ? '99+' : chat.unread}</Text></View> : null}
        </View>
      </View>
    </Pressable>
  );
}
function Notice({ warn, text, action, onAction, onClose }: { warn?: boolean; text: string; action?: string; onAction?: () => void; onClose?: () => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 16, marginBottom: 8, paddingLeft: 14, paddingVertical: 8, paddingRight: onClose ? 2 : 14, borderRadius: 14, backgroundColor: warn ? 'rgba(217,143,43,0.16)' : c.accentDim }}>
      <T size={14} style={{ flex: 1 }}>{text}</T>
      {action && onAction ? <Btn small title={action} onPress={onAction} /> : null}
      {onClose ? <IconBtn name="close" label="Not now" size={18} onPress={onClose} /> : null}
    </View>
  );
}
let noteClosed = false;

export default function Chats() {
  const c = useColors();
  const { account, session } = useApp();
  const state = useChats();
  const live = useLive();
  const { bottom } = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [askNote, setAskNote] = useState(false);
  useEffect(() => {
    if (!noteClosed) void notificationState().then((s) => setAskNote(s === 'ask')).catch(() => undefined);
  }, []);
  // A chat that was only opened, not written in, is not listed.
  const chats = useMemo(() => sortedChats(state).filter((x) => x.messages.length > 0 || x.kind === 'group'), [state]);
  const q = query.trim().toLowerCase();
  const shown = q ? chats.filter((x) => x.name.toLowerCase().includes(q)) : chats;
  // The app was closed between verifying the number and choosing a name.
  if (account && !account.name) return <Redirect href="/profile-setup" />;
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 8, paddingTop: 8, paddingBottom: 10, gap: 12 }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push('/settings')}>
          <Avatar id={session.userId} name={account?.name ?? ''} photo={account?.photo} size={38} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ color: c.text, fontFamily: F.heading, fontSize: 27 }}>Chats</Text>
        </View>
        {!live.connected ? <T dim size={13}>Connecting…</T> : null}
        <IconBtn name="people-outline" label="New group" color={c.text} onPress={() => router.push('/new-group')} />
      </View>
      {chats.length > 0 ? <SearchBox placeholder="Search chats" value={query} onChangeText={setQuery} /> : null}
      {account?.accountStatus === 'restricted' ? <Notice warn text="Your account is restricted after a report. You can't start new chats or groups for now." /> : null}
      {account?.accountStatus === 'warned' ? <Notice warn text="Your account got a warning after a report. Please follow the Terms of Service." /> : null}
      {askNote ? <Notice text="Get told about new messages and calls." action="Turn on" onAction={() => void askNotifications().finally(() => setAskNote(false))} onClose={() => (setAskNote(false), (noteClosed = true))} /> : null}
      <FlatList
        data={shown}
        keyExtractor={(x) => x.id}
        renderItem={({ item }) => <ChatRow chat={item} />}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: bottom + 96 }}
        ListEmptyComponent={q ? <Empty icon="search" title="Nothing found" text={`No chats match "${query.trim()}".`} /> : <Empty icon="chatbubbles-outline" title="No chats yet" text="Write to someone from your contacts." action={<Btn title="Start a chat" onPress={() => router.push('/new-chat')} />} />}
      />
      <Pressable accessibilityRole="button" accessibilityLabel="New chat" onPress={() => router.push('/new-chat')} style={({ pressed }) => ({ position: 'absolute', right: 20, bottom: bottom + 22, width: 58, height: 58, borderRadius: 19, backgroundColor: '#0C8378', alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.8 : 1, elevation: 6, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } })}>
        <Ionicons name="create-outline" size={25} color="#fff" />
      </Pressable>
    </SafeAreaView>
  );
}
