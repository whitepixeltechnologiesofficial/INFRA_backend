// app/new-chat.tsx
//
// S4-C3 — The New chat screen from the Phase 4 prototype (screen "newchat"):
//   ← New chat
//   "Search name or number" box
//   "New group" row
//   ON SEALINE — your contacts who use Sealine
//
// S4-C3 builds the screen only. S4-C4 fills `contacts` with the people the
// server matched from the phone's contacts (hashed, TAD §14.1), adds the
// manual-number search and the "Invite via SMS" option (PRD §5.4).
// Until then the list is empty and the screen says so.

import React, { useMemo, useState } from 'react';
import {
  Alert,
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
import { ChatAvatar } from '@/components/chat-avatar';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

/** A contact who is on Sealine (S4-C4 provides these). */
export type NewChatContact = {
  userId: string;
  name: string;
  phone: string;
};

export default function NewChatScreen() {
  const { colors } = useThemeContext();
  const [query, setQuery] = useState('');

  // S4-C4: replace with the matched contacts from the server.
  const contacts: NewChatContact[] = useMemo(() => [], []);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return contacts;
    const digits = q.replace(/\D/g, '');
    return contacts.filter(
      (c) => c.name.toLowerCase().includes(q) || (digits.length > 0 && c.phone.replace(/\D/g, '').includes(digits)),
    );
  }, [contacts, query]);

  const searching = query.trim().length > 0;

  const openContact = (contact: NewChatContact) => {
    // S4-C5: the conversation screen. Replace so Back returns to the Chats list.
    router.replace({ pathname: '/chat/[chatId]', params: { chatId: contact.userId, name: contact.name } });
  };

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />

      <View style={styles.backRow}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="arrow-back" size={22} color={colors.text} />
        </TouchableOpacity>
        <Text style={[styles.backTitle, { color: colors.text }]}>New chat</Text>
      </View>

      <View style={[styles.search, { backgroundColor: colors.searchBg }]}>
        <Ionicons name="search" size={16} color={colors.textDim} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          placeholder="Search name or number"
          placeholderTextColor={colors.textDim}
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoCapitalize="none"
          autoFocus={false}
        />
        {searching ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={16} color={colors.textDim} />
          </TouchableOpacity>
        ) : null}
      </View>

      <FlatList
        data={visible}
        keyExtractor={(item) => item.userId}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        ListHeaderComponent={
          <>
            {!searching ? (
              <TouchableOpacity
                style={styles.row}
                activeOpacity={0.6}
                onPress={() => Alert.alert('New group', 'Groups are coming in a later update.')}
              >
                <View style={[styles.actionIcon, { backgroundColor: colors.accentDim }]}>
                  <Ionicons name="people-outline" size={20} color={colors.accent} />
                </View>
                <Text style={[styles.name, { color: colors.text }]}>New group</Text>
              </TouchableOpacity>
            ) : null}
            {visible.length > 0 ? (
              <Text style={[styles.sectionLabel, { color: colors.textDim }]}>ON SEALINE</Text>
            ) : null}
          </>
        }
        renderItem={({ item }) => (
          <TouchableOpacity style={styles.row} activeOpacity={0.6} onPress={() => openContact(item)}>
            <ChatAvatar name={item.name} size={38} />
            <View style={styles.meta}>
              <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={[styles.sub, { color: colors.textDim }]}>On Sealine</Text>
            </View>
          </TouchableOpacity>
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={[styles.emptyText, { color: colors.textDim }]}>
              {searching
                ? 'No one on Sealine matches that.'
                : 'Your contacts who use Sealine will appear here.'}
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  backRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 12,
  },
  backTitle: { fontSize: 19, fontFamily: FONTS.heading },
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
  listContent: { paddingHorizontal: 8, paddingBottom: 24 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 16,
  },
  actionIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  meta: { flex: 1, minWidth: 0 },
  name: { fontSize: 15, fontFamily: FONTS.bodyMedium },
  sub: { fontSize: 12.5, fontFamily: FONTS.body, marginTop: 2 },
  sectionLabel: {
    fontSize: 10.5,
    letterSpacing: 0.5,
    fontFamily: FONTS.bodyMedium,
    paddingHorizontal: 12,
    paddingTop: 16,
    paddingBottom: 8,
  },
  empty: { paddingTop: 40, paddingHorizontal: 30 },
  emptyText: { fontSize: 13, fontFamily: FONTS.body, textAlign: 'center', lineHeight: 19 },
});
