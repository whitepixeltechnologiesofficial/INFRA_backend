// The conversation, 1:1 or group (prototype screens "chat" and "groupchat").
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsFocused } from '@react-navigation/native';
import { router, useLocalSearchParams } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { VideoView, useVideoPlayer } from 'expo-video';
import { Ionicons } from '@expo/vector-icons';
import { MAX_TEXT_LENGTH } from '@wpt/shared';
import type { ChatWithMessages, Message } from '@wpt/messaging';
import { shortPreview, useApp, useChat, useLive } from '@/lib/app';
import { useBlocked } from '@/lib/blocked';
import { shareFile } from '@/lib/files';
import { pickFiles, pickMedia, takeMedia, tooBig, type Picked } from '@/lib/pick';
import { MessageRow, useFileUrl, type MessageActions } from '@/components/message';
import { Btn, ChatAvatar, F, IconBtn, Row, StatusIcon, T, clock, dayLabel, fileSize, goBack, lastSeen, listTime, useColors, useTools } from '@/components/ui';
import { VoiceRecorder, askMicrophone } from '@/components/voice-recorder';

/** What was being typed, per chat, until the app closes. */
const drafts = new Map<string, string>();

function Subtitle({ chat }: { chat: ChatWithMessages }) {
  const c = useColors();
  const live = useLive();
  const typing = live.typingIn(chat.id);
  const p = live.presenceOf(chat.id);
  const text = typing.length
    ? chat.kind === 'group' ? `${typing.map(live.nameOf).slice(0, 2).join(', ')} typing…` : 'typing…'
    : !live.connected ? 'Connecting…'
    : chat.kind === 'group' ? (chat.group?.left ? 'You are no longer in this group' : `${chat.group?.members.length ?? 0} members`)
    : chat.gone ? 'Account deleted' : p?.online ? 'Online' : p?.lastSeenAt ? lastSeen(p.lastSeenAt) : 'End-to-end encrypted';
  return <Text numberOfLines={1} style={{ color: typing.length || p?.online ? c.accent : c.textMuted, fontFamily: F.body, fontSize: 13 }}>{text}</Text>;
}

function Movie({ url }: { url: string }) {
  const player = useVideoPlayer(url, (p) => p.play());
  return <VideoView player={player} style={{ flex: 1 }} contentFit="contain" nativeControls />;
}
function Viewer({ m, onClose }: { m: Message; onClose: () => void }) {
  const url = useFileUrl(m.media);
  const { top } = useSafeAreaInsets();
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: '#05080B', paddingTop: top }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', padding: 8 }}>
          <IconBtn name="close" label="Close" color="#fff" onPress={onClose} />
          <IconBtn name="share-outline" label="Save or share" color="#fff" onPress={() => m.media?.uri && void shareFile(m.media.uri, m.media.mime, m.media.name).catch(() => undefined)} />
        </View>
        {url ? m.kind === 'video' ? <Movie url={url} /> : <Image source={{ uri: url }} style={{ flex: 1 }} contentFit="contain" accessibilityLabel="Photo" /> : null}
      </View>
    </Modal>
  );
}
function SendPreview({ items, name, onSend, onClose }: { items: Picked[]; name: string; onSend: () => void; onClose: () => void }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const big = items.find(tooBig);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top, paddingBottom: insets.bottom + 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 8, gap: 4 }}>
          <IconBtn name="close" label="Cancel" color={c.text} onPress={onClose} />
          <Text numberOfLines={1} style={{ flex: 1, color: c.text, fontFamily: F.heading, fontSize: 19 }}>Send to {name}</Text>
        </View>
        <FlatList
          data={items}
          keyExtractor={(i) => i.uri}
          contentContainerStyle={{ padding: 16, gap: 14 }}
          renderItem={({ item }) => item.kind === 'image' ? (
            <Image source={{ uri: item.uri }} accessibilityLabel="Photo to send" style={{ width: '100%', aspectRatio: Math.max(0.7, (item.width ?? 4) / (item.height ?? 3)), borderRadius: 16, backgroundColor: c.bg3 }} contentFit="contain" />
          ) : (
            <View style={{ borderRadius: 16, backgroundColor: c.bg2 }}><Row icon={item.kind === 'video' ? 'videocam-outline' : 'document-outline'} label={item.name ?? (item.kind === 'video' ? 'Video' : 'File')} hint={item.size ? fileSize(item.size) : undefined} /></View>
          )}
        />
        <View style={{ paddingHorizontal: 16, gap: 10 }}>
          {big ? <T style={{ color: c.danger }}>{big.name ?? 'This video'} is too big. The limit is {big.kind === 'video' ? '50' : big.kind === 'image' ? '10' : '20'} MB.</T> : null}
          <Btn title={items.length > 1 ? `Send ${items.length}` : 'Send'} icon="send" disabled={!!big} onPress={onSend} />
        </View>
      </View>
    </Modal>
  );
}
function MessageInfo({ m, chat, onClose }: { m: Message; chat: ChatWithMessages; onClose: () => void }) {
  const c = useColors();
  const { client } = useApp();
  const { bottom } = useSafeAreaInsets();
  const when = (at?: number) => (at ? (listTime(at) === clock(at) ? clock(at) : `${listTime(at)}, ${clock(at)}`) : 'Not yet');
  const line = (st: 'sent' | 'delivered' | 'read', label: string, at?: number) => <Row key={st} label={label} right={<View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><T dim>{when(at)}</T><StatusIcon status={st} /></View>} />;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable accessibilityLabel="Close" style={{ flex: 1, backgroundColor: c.overlay }} onPress={onClose} />
      <View style={{ backgroundColor: c.bg2, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 18, paddingBottom: bottom + 16, maxHeight: '70%' }}>
        <Text style={{ color: c.text, fontFamily: F.heading, fontSize: 18, paddingHorizontal: 20, paddingBottom: 6 }}>Message info</Text>
        {line('sent', 'Sent', m.at)}
        {chat.kind === 'direct' ? [line('delivered', 'Delivered', m.deliveredAt ?? m.readAt), line('read', 'Read', m.readAt)] : (
          <FlatList data={(chat.group?.members ?? []).filter((x) => x.userId !== client.selfId)} keyExtractor={(x) => x.userId} renderItem={({ item }) => <Row label={client.nameOf(item.userId)} right={<StatusIcon status={m.receipts?.[item.userId] ?? 'sent'} />} />} />
        )}
      </View>
    </Modal>
  );
}

export default function ChatScreen() {
  const { chatId } = useLocalSearchParams<{ chatId: string }>();
  const chat = useChat(chatId);
  useEffect(() => {
    if (!chat) goBack();
  }, [chat]);
  return chat ? <Conversation key={chat.id} chat={chat} /> : null;
}

function Conversation({ chat }: { chat: ChatWithMessages }) {
  const c = useColors();
  const { client, calls, files } = useApp();
  const { toast, ask, sheet, fail } = useTools();
  const { bottom } = useSafeAreaInsets();
  const focused = useIsFocused();
  const blocked = useBlocked();
  const isBlocked = chat.kind === 'direct' && blocked.has(chat.id);
  const canSend = client.canSend(chat) && !isBlocked;
  const [draft, setDraft] = useState(drafts.get(chat.id) ?? '');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [picked, setPicked] = useState<Picked[] | null>(null);
  const [recording, setRecording] = useState(false);
  const [open, setOpen] = useState<Message | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [search, setSearch] = useState<string | null>(null);
  const [hit, setHit] = useState(0);
  const [flash, setFlash] = useState('');
  const list = useRef<FlatList<Message>>(null);
  const input = useRef<TextInput>(null);

  useEffect(() => {
    client.setOpenChat(focused ? chat.id : null);
    return () => client.setOpenChat(null);
  }, [focused, chat.id, client]);
  useEffect(() => void drafts.set(chat.id, draft), [draft, chat.id]);

  // The newest first: the list is drawn upside down, so it always starts at the end.
  const rows = useMemo(() => [...chat.messages].reverse(), [chat.messages]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const jump = useCallback((id: string) => {
    const index = rowsRef.current.findIndex((m) => m.id === id);
    if (index < 0) return toast('That message is not on this phone');
    list.current?.scrollToIndex({ index, viewPosition: 0.5, animated: false });
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? '' : f)), 1600);
  }, [toast]);

  const remove = useCallback((m: Message) => sheet('Delete message?', [
    m.mine && !m.deleted && !m.queued && m.status !== 'failed' && client.canSend(chat) && { icon: 'trash-outline', label: 'Delete for everyone', danger: true, run: () => void client.deleteForEveryone(m.id).catch(fail) },
    { icon: 'phone-portrait-outline', label: 'Delete for me', danger: true, run: () => void client.deleteForMe(m.id) },
  ]), [chat, client, fail, sheet]);
  const answer = useCallback((m: Message) => {
    setReplyTo(m);
    setTimeout(() => input.current?.focus(), 80);
  }, []);
  const act = useMemo<MessageActions>(() => ({
    jump,
    open: (m) => (m.kind === 'file' ? m.media?.uri && void shareFile(m.media.uri, m.media.mime, m.media.name).catch(() => toast('This file could not be opened')) : setOpen(m)),
    callBack: (video) => void (chat.kind === 'direct' && !chat.gone && !isBlocked && calls.start(chat.id, video)),
    reply: answer,
    menu: (m) => sheet(shortPreview(m, client.nameOf), [
      canSend && !m.deleted && !m.waiting && m.kind !== 'call' && { icon: 'arrow-undo-outline', label: 'Reply', run: () => answer(m) },
      m.kind === 'text' && !m.deleted && !m.waiting && { icon: 'copy-outline', label: 'Copy', run: () => void Clipboard.setStringAsync(m.text).then(() => toast('Copied')) },
      !!m.media?.uri && !m.deleted && { icon: 'share-outline', label: 'Save or share', run: () => void shareFile(m.media!.uri!, m.media!.mime, m.media!.name).catch(() => toast('This file could not be opened')) },
      m.mine && !m.deleted && m.kind !== 'call' && { icon: 'information-circle-outline', label: 'Info', run: () => setInfo(m.id) },
      { icon: 'trash-outline', label: 'Delete', danger: true, run: () => remove(m) },
    ]),
  }), [answer, calls, canSend, chat.gone, chat.id, chat.kind, client, isBlocked, jump, remove, sheet, toast]);

  // ── Search in this chat (PRD 5.18): newest result first ──
  const q = (search ?? '').trim().toLowerCase();
  const hits = useMemo(() => (q ? rows.filter((m) => m.kind === 'text' && !m.deleted && m.text.toLowerCase().includes(q)).map((m) => m.id) : []), [q, rows]);
  const firstHit = hits[0];
  useEffect(() => {
    setHit(0);
    if (firstHit) jump(firstHit);
  }, [q, firstHit, jump]);
  const step = (d: number) => {
    if (!hits.length) return;
    const n = (hit + d + hits.length) % hits.length;
    setHit(n);
    jump(hits[n]!);
  };

  const over = draft.length > MAX_TEXT_LENGTH;
  const send = () => {
    const r = client.sendText(chat.id, draft, replyTo?.id);
    if (r === 'too_long') return toast(`Messages can be up to ${MAX_TEXT_LENGTH.toLocaleString()} characters.`);
    if (r !== 'ok') return;
    setDraft('');
    setReplyTo(null);
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };
  const sendFiles = async (items: Picked[]) => {
    setPicked(null);
    for (const { uri, size, ...i } of items) {
      try {
        const own = await files.keep(uri, i.mime, i.name);
        const bytes = size ?? (await files.read(own)).length;
        if (client.sendMedia(chat.id, i.kind, { ...i, uri: own, size: bytes }) === 'too_big') {
          await files.remove(own);
          toast('That file is too big');
        }
      } catch {
        toast('That file could not be opened');
      }
    }
    list.current?.scrollToOffset({ offset: 0, animated: true });
  };
  const settings = (what: string) => ask({ title: `${what} is off for this app`, text: `Turn it on in your phone's settings to use this.`, ok: 'Open settings', run: () => Linking.openSettings() });
  const choose = async (get: () => Promise<Picked[] | 'denied'>) => {
    try {
      const r = await get();
      if (r === 'denied') settings('The camera');
      else if (r.length) setPicked(r);
    } catch {
      toast('That file could not be opened');
    }
  };
  const attach = () => sheet('Send', [
    { icon: 'images-outline', label: 'Photo or video', run: () => void choose(pickMedia) },
    { icon: 'camera-outline', label: 'Camera', run: () => void choose(takeMedia) },
    { icon: 'document-outline', label: 'Document', run: () => void choose(pickFiles) },
  ]);
  const startRecording = async () => ((await askMicrophone()) ? setRecording(true) : settings('The microphone'));
  const showInfo = () => (chat.kind === 'group' ? router.push({ pathname: '/group/[groupId]', params: { groupId: chat.id } }) : router.push({ pathname: '/contact/[userId]', params: { userId: chat.id } }));
  const inGroup = chat.kind === 'group' && !chat.group?.left;
  const more = () => sheet(chat.name, [
    { icon: 'information-circle-outline', label: chat.kind === 'group' ? 'Group info' : 'View contact', run: showInfo },
    { icon: 'search', label: 'Search in chat', run: () => setSearch('') },
    { icon: chat.muted ? 'notifications-outline' : 'notifications-off-outline', label: chat.muted ? 'Unmute' : 'Mute notifications', run: () => void client.setMuted(chat.id, !chat.muted).catch(fail) },
    !chat.gone && { icon: 'flag-outline', label: 'Report', run: () => router.push({ pathname: '/report/[chatId]', params: { chatId: chat.id } }) },
    { icon: 'trash-outline', label: inGroup ? 'Clear messages' : 'Delete chat', danger: true, run: () => ask({
      title: inGroup ? 'Clear this chat?' : 'Delete this chat?', danger: true, ok: inGroup ? 'Clear' : 'Delete',
      text: `All messages in it are removed from this phone and can't be brought back.${inGroup ? ' You stay in the group.' : ''}`,
      run: async () => {
        if (inGroup) return client.clearChat(chat.id);
        goBack();
        await client.deleteChat(chat.id);
      },
    }) },
  ]);

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={[s.head, { borderBottomColor: c.border }]}>
        <IconBtn name="arrow-back" label="Back" onPress={goBack} color={c.text} />
        <Pressable accessibilityRole="button" accessibilityLabel={`About ${chat.name}`} onPress={showInfo} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 11 }}>
          <ChatAvatar chat={chat} size={40} />
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Text numberOfLines={1} style={{ flexShrink: 1, color: c.text, fontFamily: F.bold, fontSize: 17 }}>{chat.name}</Text>
              {chat.muted ? <Ionicons name="notifications-off" size={13} color={c.textMuted} /> : null}
            </View>
            <Subtitle chat={chat} />
          </View>
        </Pressable>
        {chat.kind === 'direct' && !chat.gone && !isBlocked ? (
          <>
            <IconBtn name="videocam-outline" label="Video call" onPress={() => void calls.start(chat.id, true)} color={c.text} />
            <IconBtn name="call-outline" label="Voice call" onPress={() => void calls.start(chat.id, false)} color={c.text} size={21} />
          </>
        ) : null}
        <IconBtn name="ellipsis-vertical" label="More" onPress={more} size={20} />
      </View>
      {search !== null ? (
        <View style={[s.search, { borderBottomColor: c.border }]}>
          <TextInput autoFocus value={search} onChangeText={setSearch} placeholder="Search in this chat" placeholderTextColor={c.textMuted} accessibilityLabel="Search in this chat" style={{ flex: 1, color: c.text, fontFamily: F.body, fontSize: 16, minHeight: 44 }} />
          <T dim size={13}>{hits.length ? `${hit + 1} of ${hits.length}` : q ? 'No results' : ''}</T>
          <IconBtn name="chevron-up" label="Older result" size={20} onPress={() => step(1)} />
          <IconBtn name="chevron-down" label="Newer result" size={20} onPress={() => step(-1)} />
          <IconBtn name="close" label="Close search" size={20} onPress={() => setSearch(null)} />
        </View>
      ) : null}
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.chatBg }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <FlatList
          ref={list}
          data={rows}
          inverted
          keyExtractor={(m) => m.id}
          initialNumToRender={20}
          maxToRenderPerBatch={16}
          windowSize={11}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          maintainVisibleContentPosition={{ minIndexForVisible: 1, autoscrollToTopThreshold: 80 }}
          contentContainerStyle={{ paddingTop: 12, paddingBottom: 16 }}
          onScrollToIndexFailed={(e) => {
            list.current?.scrollToOffset({ offset: e.averageItemLength * e.index, animated: false });
            setTimeout(() => list.current?.scrollToIndex({ index: e.index, viewPosition: 0.5, animated: false }), 120);
          }}
          renderItem={({ item: m, index }) => {
            const older = rows[index + 1];
            const day = !older || dayLabel(older.at) !== dayLabel(m.at) ? dayLabel(m.at) : null;
            const first = !!day || !older || older.kind === 'system' || older.kind === 'call' || older.senderUserId !== m.senderUserId || older.mine !== m.mine || m.at - older.at > 300_000;
            return <MessageRow m={m} chat={chat} first={first} day={day} search={q} flash={flash === m.id} canReply={canSend} act={act} />;
          }}
          ListFooterComponent={
            <View style={[s.lock, { backgroundColor: c.bg2 }]}>
              <Text style={{ color: c.textMuted, fontFamily: F.body, fontSize: 13, lineHeight: 19, textAlign: 'center' }}><Ionicons name="lock-closed" size={12} /> Messages and calls are end-to-end encrypted. Nobody outside this chat, not even we, can read or listen to them.</Text>
            </View>
          }
        />
        <View style={{ backgroundColor: c.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingBottom: Math.max(bottom, 8) }}>
          {replyTo && canSend ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 6, paddingTop: 8 }}>
              <View style={{ flex: 1, borderLeftWidth: 3, borderLeftColor: c.accent, paddingLeft: 10 }}>
                <T bold size={13} style={{ color: c.accent }}>{replyTo.mine ? 'You' : client.nameOf(replyTo.senderUserId ?? chat.id)}</T>
                <T dim size={14} lines={1}>{shortPreview(replyTo, client.nameOf)}</T>
              </View>
              <IconBtn name="close" label="Cancel reply" size={20} onPress={() => setReplyTo(null)} />
            </View>
          ) : null}
          {!canSend ? (
            <View style={{ padding: 16, alignItems: 'center', gap: 10 }}>
              <T dim center>{isBlocked ? `You blocked ${chat.name}.` : chat.kind === 'group' ? (chat.group?.left ? 'You can no longer send messages to this group.' : 'Only admins can send messages here.') : 'This person deleted their account.'}</T>
              {isBlocked ? <Btn small kind="plain" title="Unblock" onPress={() => void blocked.unblock({ userId: chat.id }).then(() => toast('Unblocked')).catch(fail)} /> : null}
            </View>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 6, paddingTop: 8, gap: 2 }}>
              {recording ? <VoiceRecorder onDone={(parts) => (setRecording(false), parts.length > 0 && void sendFiles(parts))} /> : (
                <>
                  <IconBtn name="add" label="Attach" size={27} onPress={attach} />
                  <TextInput
                    ref={input}
                    multiline
                    value={draft}
                    onChangeText={(t) => (setDraft(t), client.sendTyping(chat.id, t.trim() !== ''))}
                    placeholder="Message"
                    placeholderTextColor={c.textMuted}
                    accessibilityLabel={`Message ${chat.name}`}
                    style={{ flex: 1, maxHeight: 132, minHeight: 42, color: c.text, backgroundColor: c.bg3, borderRadius: 21, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10, fontFamily: F.body, fontSize: 16 }}
                  />
                  {draft.trim() ? <IconBtn name="send" label="Send" color="#fff" size={19} disabled={over} style={{ backgroundColor: '#0C8378', marginLeft: 6 }} onPress={send} /> : <IconBtn name="mic-outline" label="Record a voice message" onPress={() => void startRecording()} style={{ marginLeft: 4 }} />}
                </>
              )}
            </View>
          )}
          {draft.length > MAX_TEXT_LENGTH - 2000 ? <T dim size={12} style={{ textAlign: 'right', paddingRight: 16, ...(over ? { color: c.danger } : {}) }}>{draft.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}</T> : null}
        </View>
      </KeyboardAvoidingView>
      {picked ? <SendPreview items={picked} name={chat.name} onSend={() => void sendFiles(picked)} onClose={() => setPicked(null)} /> : null}
      {open ? <Viewer m={open} onClose={() => setOpen(null)} /> : null}
      {info && client.store.message(info) ? <MessageInfo m={client.store.message(info)!.message} chat={chat} onClose={() => setInfo(null)} /> : null}
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, minHeight: 60, borderBottomWidth: StyleSheet.hairlineWidth },
  search: { flexDirection: 'row', alignItems: 'center', paddingLeft: 18, paddingRight: 4, borderBottomWidth: StyleSheet.hairlineWidth },
  lock: { alignSelf: 'center', maxWidth: '86%', borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10, marginTop: 10 },
});
