// app/(tabs)/index.tsx
//
// S4-C3 — The Chats tab, built from the Phase 4 prototype (screen "chatlist"):
//   header: your avatar (-> Settings) · "Chats" · new-chat button
//   "Search chats" box
//   list of chats (newest first) or the "No chats yet" empty state
//   round + button (-> New chat)
//
// The rows come from lib/chat-store.ts (S4-C5 fills it with real chats).
// Nothing here is fake: there is no simulated chat, reply or contact list.

import React, { useMemo, useState } from 'react';
import {
  FlatList,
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
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeContext } from '@/providers/ThemeProvider';
import { useChatList } from '@/hooks/useChatList';
import { ChatAvatar } from '@/components/chat-avatar';
import { MessageStatusIcon } from '@/components/message-status-icon';
import { filterChats, formatChatTime, unreadBadgeText, type ChatSummary } from '@/lib/chat-list';
import { clearChats, getChats, setChats } from '@/lib/chat-store';
import { previewChats } from '@/lib/chat-preview-data';
import type { ThemeColors } from '@/lib/theme';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

function openNewChat() {
  router.push('/new-chat');
}

function openChat(chat: ChatSummary) {
  router.push({ pathname: '/chat/[chatId]', params: { chatId: chat.id } });
}

/** Development builds only: long-press "Chats" to show / hide sample rows (for the PR video). */
function togglePreviewRows() {
  if (getChats().length > 0) clearChats();
  else setChats(previewChats());
}

function ChatRow({ chat, colors }: { chat: ChatSummary; colors: ThemeColors }) {
  const badge = unreadBadgeText(chat.unreadCount);
  return (
    <TouchableOpacity
      style={styles.row}
      activeOpacity={0.6}
      onPress={() => openChat(chat)}
      accessibilityRole="button"
      accessibilityLabel={`Chat with ${chat.name}`}
    >
      <ChatAvatar name={chat.name} size={50} />
      <View style={styles.rowMeta}>
        <View style={styles.rowTop}>
          <Text style={[styles.rowName, { color: colors.text }]} numberOfLines={1}>
            {chat.name}
          </Text>
          <Text style={[styles.rowTime, { color: badge ? colors.accent : colors.textDim }]}>
            {formatChatTime(chat.lastMessageAt)}
          </Text>
        </View>
        <View style={styles.rowBottom}>
          {chat.lastMessageFromMe && chat.lastMessageStatus ? (
            <MessageStatusIcon status={chat.lastMessageStatus} size={12} />
          ) : null}
          <Text style={[styles.rowPreview, { color: colors.textDim }]} numberOfLines={1}>
            {chat.lastMessagePreview || 'No messages yet'}
          </Text>
          {badge ? (
            <View style={[styles.badge, { backgroundColor: colors.accent }]}>
              <Text style={[styles.badgeText, { color: colors.bg }]}>{badge}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </TouchableOpacity>
  );
}

function EmptyState({ colors }: { colors: ThemeColors }) {
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: colors.accentDim }]}>
        <Ionicons name="chatbubbles-outline" size={34} color={colors.accent} />
      </View>
      <Text style={[styles.emptyTitle, { color: colors.text }]}>No chats yet</Text>
      <Text style={[styles.emptySub, { color: colors.textDim }]}>
        Start a conversation with someone in your contacts.
      </Text>
      <TouchableOpacity
        style={[styles.emptyButton, { backgroundColor: colors.accent }]}
        onPress={openNewChat}
        activeOpacity={0.8}
      >
        <Text style={[styles.emptyButtonText, { color: colors.bg }]}>Start a chat</Text>
      </TouchableOpacity>
    </View>
  );
}

function NoResults({ colors, query }: { colors: ThemeColors; query: string }) {
  return (
    <View style={styles.noResults}>
      <Text style={[styles.emptySub, { color: colors.textDim }]}>No chats match “{query.trim()}”.</Text>
    </View>
  );
}

export default function ChatsScreen() {
  const { colors } = useThemeContext();
  const chats = useChatList();
  const [query, setQuery] = useState('');

  const visible = useMemo(() => filterChats(chats, query), [chats, query]);
  const searching = query.trim().length > 0;

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]} edges={['top']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.push('/settings')}
          accessibilityRole="button"
          accessibilityLabel="Settings"
          hitSlop={6}
        >
          <ChatAvatar icon="person" size={34} />
        </TouchableOpacity>
        <Text
          style={[styles.title, { color: colors.text }]}
          onLongPress={__DEV__ ? togglePreviewRows : undefined}
          suppressHighlighting
        >
          Chats
        </Text>
        <TouchableOpacity
          style={[styles.iconButton, { backgroundColor: colors.bg2 }]}
          onPress={openNewChat}
          accessibilityRole="button"
          accessibilityLabel="New chat"
          hitSlop={6}
        >
          <Ionicons name="create-outline" size={18} color={colors.textDim} />
        </TouchableOpacity>
      </View>

      {/* Search */}
      <View style={[styles.search, { backgroundColor: colors.searchBg }]}>
        <Ionicons name="search" size={16} color={colors.textDim} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          placeholder="Search chats"
          placeholderTextColor={colors.textDim}
          value={query}
          onChangeText={setQuery}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
        />
        {searching ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={16} color={colors.textDim} />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* List */}
      {chats.length === 0 ? (
        <EmptyState colors={colors} />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <ChatRow chat={item} colors={colors} />}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={searching ? <NoResults colors={colors} query={query} /> : null}
        />
      )}

      {/* New chat button */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: colors.accent }]}
        onPress={openNewChat}
        activeOpacity={0.85}
        accessibilityRole="button"
        accessibilityLabel="Start a new chat"
      >
        <Ionicons name="add" size={26} color="#FFFFFF" />
      </TouchableOpacity>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'ios' ? 8 : 16,
    paddingBottom: 14,
  },
  title: { flex: 1, marginLeft: 12, fontSize: 24, fontFamily: FONTS.heading },
  iconButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 20,
    marginBottom: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: FONTS.body,
    paddingVertical: Platform.OS === 'ios' ? 11 : 8,
  },

  listContent: { paddingHorizontal: 8, paddingTop: 4, paddingBottom: 96 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 16,
    gap: 12,
  },
  rowMeta: { flex: 1, minWidth: 0 },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: 3,
    gap: 8,
  },
  rowName: { flex: 1, fontSize: 15, fontFamily: FONTS.bodyMedium },
  rowTime: { fontSize: 11, fontFamily: FONTS.body, fontVariant: ['tabular-nums'] },
  rowBottom: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rowPreview: { flex: 1, fontSize: 13, fontFamily: FONTS.body },
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10, fontFamily: FONTS.bodyMedium },

  empty: { flex: 1, alignItems: 'center', paddingTop: 70, paddingHorizontal: 30 },
  emptyIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: { fontSize: 17, fontFamily: FONTS.heading, marginBottom: 6 },
  emptySub: { fontSize: 13, fontFamily: FONTS.body, lineHeight: 19, textAlign: 'center', marginBottom: 20 },
  emptyButton: { paddingHorizontal: 28, paddingVertical: 14, borderRadius: 14 },
  emptyButtonText: { fontSize: 15, fontFamily: FONTS.bodyMedium },
  noResults: { paddingTop: 40, paddingHorizontal: 30 },

  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#0F9C90',
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
  },
});
