// app/chat/[chatId].tsx
//
// S4-C5 — 1:1 conversation (Phase 4 prototype, screen "chat"):
//   header: back · avatar · name · encryption line
//   messages, newest at the bottom, with day separators
//   composer: text box + send button
//
// Sending: the message shows at once with a green clock (TAD §9.2) and is
// sent through the relay; it waits (still green) while the phone is offline.
// Receiving: messages arrive on the live connection, also the ones queued
// while the phone was offline.
// S4-C6: grey circle (delivered) and blue circle (read) come from the
// server; a red clock is a button that sends the message again; an orange
// "Reconnecting…" strip shows while the live connection is down (TAD §9.5).
// S4-C7: "⋮" menu -> Block / Unblock, Report. Long-press their message ->
// Report (or Report and block). Blocking is two-way (TAD §15.1); a blocked
// chat shows "You blocked …" instead of the composer.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  StatusBar,
  StatusBarStyle,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeContext } from '@/providers/ThemeProvider';
import { ChatAvatar } from '@/components/chat-avatar';
import { MessageStatusIcon } from '@/components/message-status-icon';
import { getMessageCrypto } from '@/lib/message-crypto';
import {
  MAX_TEXT_LENGTH,
  closeChat,
  openChat,
  retryMessage,
  sendText,
  useConnected,
  useConversation,
} from '@/lib/messaging';
import type { ChatMessage } from '@/lib/conversation-store';
import { contactFor } from '@/lib/contacts-sync';
import { block, isBlocked, report, unblock } from '@/lib/moderation';
import { buildEvidence } from '@/lib/report-evidence';
import type { ThemeColors } from '@/lib/theme';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

const COUNTER_FROM = MAX_TEXT_LENGTH - 2000;

function clock(at: number): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function dayLabel(at: number): string {
  const d = new Date(at);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(new Date()) - start(d)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
}

type Row = { kind: 'day'; key: string; label: string } | { kind: 'msg'; key: string; m: ChatMessage };

function Bubble({
  m,
  colors,
  partnerUserId,
  onLongPress,
}: {
  m: ChatMessage;
  colors: ThemeColors;
  partnerUserId: string;
  onLongPress: (m: ChatMessage) => void;
}) {
  const failed = m.mine && m.status === 'failed';
  return (
    <View style={[styles.bubbleRow, m.mine ? styles.mineRow : styles.theirsRow]} testID="message">
      <TouchableOpacity
        activeOpacity={0.8}
        onLongPress={() => onLongPress(m)}
        delayLongPress={350}
        style={styles.bubbleTouch}
      >
        <View
          style={[
            styles.bubble,
            m.mine
              ? [styles.mine, { backgroundColor: colors.outgoingBubble }]
              : [styles.theirs, { backgroundColor: colors.incomingBubble }],
          ]}
        >
          <Text style={[styles.text, { color: colors.text }]}>{m.text}</Text>
          <View style={styles.meta}>
            <Text style={[styles.time, { color: colors.textDim }]}>{clock(m.at)}</Text>
            {failed ? (
              <TouchableOpacity
                onPress={() => retryMessage(partnerUserId, m.id)}
                hitSlop={10}
                accessibilityLabel="Not sent. Tap to try again"
              >
                <MessageStatusIcon status="failed" size={12} />
              </TouchableOpacity>
            ) : m.mine ? (
              <MessageStatusIcon status={m.status ?? 'sent'} size={12} />
            ) : null}
          </View>
          {failed ? (
            <Text style={[styles.failed, { color: colors.error }]}>Not sent. Tap the clock to try again.</Text>
          ) : null}
        </View>
      </TouchableOpacity>
    </View>
  );
}

export default function ConversationScreen() {
  const { colors } = useThemeContext();
  const { chatId, name } = useLocalSearchParams<{ chatId: string; name?: string }>();
  const chat = useConversation(chatId);
  const online = useConnected();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const title = chat?.name || name || 'Chat';
  const stub = getMessageCrypto().mode === 'stub';
  // S4-C7: block / report need the other person's number, known from the contacts sync.
  const phone = contactFor(chatId)?.e164 ?? null;
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    if (!phone) return;
    let alive = true;
    isBlocked(phone)
      .then((b) => {
        if (alive) setBlocked(b);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [phone]);

  const needPhone = () =>
    Alert.alert(
      'Not available',
      'Block and report work for people in your contacts. Add this number to your contacts first.',
    );

  const doBlock = useCallback(() => {
    if (!phone) return needPhone();
    Alert.alert(`Block ${title}?`, "Blocked contacts can't message you, and you can't message them.", [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Block',
        style: 'destructive',
        onPress: () => {
          block(phone)
            .then(() => setBlocked(true))
            .catch(() => Alert.alert('Not blocked', 'Something went wrong. Try again.'));
        },
      },
    ]);
  }, [phone, title]);

  const doUnblock = useCallback(() => {
    if (!phone) return needPhone();
    unblock(phone)
      .then(() => setBlocked(false))
      .catch(() => Alert.alert('Not unblocked', 'Something went wrong. Try again.'));
  }, [phone]);

  const doReport = useCallback(
    (m: ChatMessage | undefined, alsoBlock: boolean) => {
      if (!phone) return needPhone();
      const evidence = m ? buildEvidence(chat?.messages ?? [], m.id, title, Date.now()) : [];
      report(phone, evidence)
        .then(() => (alsoBlock ? block(phone).then(() => setBlocked(true)) : undefined))
        .then(() =>
          Alert.alert(
            'Report sent',
            alsoBlock
              ? `Thanks. Sealine's team will review it. ${title} is blocked.`
              : "Thanks. Sealine's team will review it.",
          ),
        )
        .catch(() => Alert.alert('Report not sent', 'Something went wrong. Try again.'));
    },
    [phone, title, chat?.messages],
  );

  const confirmReport = useCallback(
    (m: ChatMessage | undefined) => {
      Alert.alert(
        `Report ${title}?`,
        "The last messages of this chat (up to 20, from the last 7 days) are sent to Sealine's team. They are kept for 30 days.",
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Report', onPress: () => doReport(m, false) },
          { text: 'Report and block', style: 'destructive', onPress: () => doReport(m, true) },
        ],
      );
    },
    [title, doReport],
  );

  const openMenu = () => {
    const lastTheirs = [...(chat?.messages ?? [])].reverse().find((x) => !x.mine);
    Alert.alert(title, undefined, [
      blocked ? { text: 'Unblock', onPress: doUnblock } : { text: 'Block', style: 'destructive', onPress: doBlock },
      { text: 'Report', onPress: () => confirmReport(lastTheirs ?? chat?.messages.at(-1)) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const onLongPress = (m: ChatMessage) => {
    if (m.mine) return;
    confirmReport(m);
  };

  // On screen: create the chat if it is new, clear its unread badge.
  useEffect(() => {
    openChat(chatId, name);
    return () => closeChat();
  }, [chatId, name]);

  // Newest first, because the list is drawn upside down (inverted).
  const rows = useMemo(() => {
    const out: Row[] = [];
    const msgs = chat?.messages ?? [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]!;
      out.push({ kind: 'msg', key: m.id, m });
      const prev = msgs[i - 1];
      if (!prev || dayLabel(prev.at) !== dayLabel(m.at)) {
        out.push({ kind: 'day', key: `day-${m.id}`, label: dayLabel(m.at) });
      }
    }
    return out;
  }, [chat?.messages]);

  const over = draft.length > MAX_TEXT_LENGTH;

  const send = () => {
    const r = sendText(chatId, draft);
    if (r === 'too_long') {
      setError(`Messages can be up to ${MAX_TEXT_LENGTH.toLocaleString()} characters.`);
      return;
    }
    setError(null);
    if (r === 'ok') setDraft('');
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg2 }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />
      <View style={[styles.header, { backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <ChatAvatar name={title} size={36} />
        <View style={styles.headerText}>
          <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[styles.sub, { color: colors.textDim }]} numberOfLines={1}>
            {stub ? 'Test mode: not encrypted yet' : 'End-to-end encrypted'}
          </Text>
        </View>
        <TouchableOpacity onPress={openMenu} hitSlop={8} accessibilityLabel="More options">
          <Ionicons name="ellipsis-vertical" size={20} color={colors.text} />
        </TouchableOpacity>
      </View>

      {!online ? (
        <View style={styles.recon} accessibilityRole="alert">
          <Text style={styles.reconText}>Reconnecting… messages you write will send when you&apos;re back online.</Text>
        </View>
      ) : null}

      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <FlatList
          inverted
          data={rows}
          keyExtractor={(r) => r.key}
          contentContainerStyle={styles.list}
          renderItem={({ item }) =>
            item.kind === 'day' ? (
              <Text style={[styles.day, { color: colors.textDim }]}>{item.label}</Text>
            ) : (
              <Bubble m={item.m} colors={colors} partnerUserId={chatId} onLongPress={onLongPress} />
            )
          }
          ListEmptyComponent={
            <Text style={[styles.empty, { color: colors.textDim }]}>No messages yet. Say hello!</Text>
          }
        />

        {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}
        {draft.length >= COUNTER_FROM ? (
          <Text style={[styles.counter, { color: over ? colors.error : colors.textDim }]}>
            {draft.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
          </Text>
        ) : null}

        {blocked ? (
          <TouchableOpacity
            style={[styles.composer, styles.blockedBar, { backgroundColor: colors.bg, borderTopColor: colors.border }]}
            onPress={doUnblock}
            accessibilityRole="button"
          >
            <Text style={[styles.blockedText, { color: colors.textDim }]}>You blocked {title}. Tap to unblock.</Text>
          </TouchableOpacity>
        ) : (
          <View style={[styles.composer, { backgroundColor: colors.bg, borderTopColor: colors.border }]}>
            <TextInput
              style={[styles.input, { color: colors.text, backgroundColor: colors.inputBg }]}
              placeholder="Message"
              placeholderTextColor={colors.textDim}
              value={draft}
              onChangeText={setDraft}
              multiline
              accessibilityLabel={`Message ${title}`}
            />
            <TouchableOpacity
              style={[styles.send, { backgroundColor: colors.accent, opacity: !draft.trim() || over ? 0.4 : 1 }]}
              onPress={send}
              disabled={!draft.trim() || over}
              accessibilityLabel="Send"
            >
              <Ionicons name="send" size={18} color="#fff" />
            </TouchableOpacity>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerText: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: FONTS.bodyMedium },
  sub: { fontSize: 11.5, fontFamily: FONTS.body, marginTop: 1 },
  list: { paddingHorizontal: 12, paddingVertical: 10 },
  day: { alignSelf: 'center', fontSize: 11, fontFamily: FONTS.bodyMedium, marginVertical: 10 },
  bubbleRow: { flexDirection: 'row', marginVertical: 2 },
  mineRow: { justifyContent: 'flex-end' },
  theirsRow: { justifyContent: 'flex-start' },
  bubbleTouch: { maxWidth: '80%' },
  blockedBar: { justifyContent: 'center', paddingVertical: 14 },
  blockedText: { fontSize: 13, fontFamily: FONTS.body, textAlign: 'center' },
  bubble: { maxWidth: '100%', paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, borderRadius: 16 },
  mine: { borderBottomRightRadius: 4 },
  theirs: { borderBottomLeftRadius: 4 },
  text: { fontSize: 15, fontFamily: FONTS.body, lineHeight: 20 },
  meta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 2 },
  time: { fontSize: 10.5, fontFamily: FONTS.body },
  failed: { fontSize: 11, fontFamily: FONTS.body, marginTop: 2 },
  recon: { backgroundColor: '#E0A93B', paddingVertical: 6, paddingHorizontal: 16 },
  reconText: { color: '#111', fontSize: 12, fontFamily: FONTS.bodyMedium },
  empty: { textAlign: 'center', fontSize: 13, fontFamily: FONTS.body, marginTop: 30, transform: [{ scaleY: -1 }] },
  error: { fontSize: 12.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4 },
  counter: { fontSize: 11.5, fontFamily: FONTS.body, paddingHorizontal: 16, paddingBottom: 4, textAlign: 'right' },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    maxHeight: 120,
    minHeight: 40,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 15,
    fontFamily: FONTS.body,
  },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
