// app/new-chat.tsx
//
// S4-C4 — New chat (Phase 4 prototype, screen "newchat"), now with real data:
//   ← New chat
//   "Search name or number" box
//   "New group" row
//   ON SEALINE        — your address-book contacts who use Sealine (PRD 7.1, 7.3)
//   INVITE TO SEALINE — address-book contacts who don't (PRD 7.4)
//
// - Contacts permission not given yet: an "Allow contacts" card (PRD 7.2).
//   Refused: manual number entry still works, with an inline prompt to
//   turn Contacts on in Settings. Never a hard block (PRD 5.3).
// - A typed number: "Check this number" -> on Sealine: open the chat;
//   not on Sealine: "Invite via SMS". The app never sends the SMS itself:
//   it opens the phone's Messages app with the text filled in (PRD 7.4).
// - Pull down to sync again.

import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  RefreshControl,
  SectionList,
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
import * as SMS from 'expo-sms';
import { useThemeContext } from '@/providers/ThemeProvider';
import { ChatAvatar } from '@/components/chat-avatar';
import {
  lookupNumber,
  requestContactsPermission,
  syncContacts,
  useContacts,
  type NumberLookup,
  type SealineContact,
} from '@/lib/contacts-sync';
import type { NormalizedContact } from '@/lib/contact-hash';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

const INVITE_TEXT = "Hi! I'm using Sealine for private messaging. Install it so we can chat.";

type Row =
  | { kind: 'sealine'; contact: SealineContact }
  | { kind: 'invite'; contact: NormalizedContact };

function looksLikeNumber(q: string): boolean {
  return (q.match(/\d/g) ?? []).length >= 6 && /^[+\d\s()-]+$/.test(q);
}

async function invite(e164: string): Promise<void> {
  if (!(await SMS.isAvailableAsync())) {
    Alert.alert('Messages not available', 'This device cannot send SMS.');
    return;
  }
  await SMS.sendSMSAsync([e164], INVITE_TEXT);
}

function openChat(contact: SealineContact) {
  // Replace, so Back from the conversation returns to the Chats list.
  router.replace({ pathname: '/chat/[chatId]', params: { chatId: contact.userId, name: contact.name } });
}

export default function NewChatScreen() {
  const { colors } = useThemeContext();
  const contacts = useContacts();
  const [query, setQuery] = useState('');
  const [checking, setChecking] = useState(false);
  const [lookup, setLookup] = useState<NumberLookup | null>(null);

  useEffect(() => {
    void syncContacts();
  }, []);

  // A new query clears the last number check.
  useEffect(() => setLookup(null), [query]);

  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const numberMode = looksLikeNumber(query.trim());

  const sections = useMemo(() => {
    const match = (name: string, e164: string) =>
      !q || name.toLowerCase().includes(q) || (digits.length >= 3 && e164.replace(/\D/g, '').includes(digits));
    const on: Row[] = contacts.onSealine.filter((c) => match(c.name, c.e164)).map((c) => ({ kind: 'sealine', contact: c }));
    const inv: Row[] = contacts.notOnSealine
      .filter((c) => match(c.name, c.e164))
      .map((c) => ({ kind: 'invite', contact: c }));
    const out: { title: string; data: Row[] }[] = [];
    if (on.length) out.push({ title: 'ON SEALINE', data: on });
    if (inv.length) out.push({ title: 'INVITE TO SEALINE', data: inv });
    return out;
  }, [contacts.onSealine, contacts.notOnSealine, q, digits]);

  const checkNumber = async () => {
    if (checking) return;
    setChecking(true);
    const r = await lookupNumber(query);
    setChecking(false);
    if (r.kind === 'found') {
      openChat(r.contact);
      return;
    }
    setLookup(r);
  };

  const allowContacts = async () => {
    if (await requestContactsPermission()) await syncContacts();
  };

  const header = (
    <>
      {!q ? (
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

      {contacts.permission === 'undetermined' ? (
        <View style={[styles.card, { backgroundColor: colors.searchBg }]}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>Find your contacts on Sealine</Text>
          <Text style={[styles.cardText, { color: colors.textDim }]}>
            Only scrambled (hashed) numbers are checked. Names and numbers stay on your phone.
          </Text>
          <TouchableOpacity style={[styles.btn, { backgroundColor: colors.accent }]} onPress={allowContacts}>
            <Text style={styles.btnText}>Allow contacts</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {contacts.permission === 'denied' ? (
        <View style={[styles.card, { backgroundColor: colors.searchBg }]}>
          <Text style={[styles.cardText, { color: colors.textDim }]}>
            Contacts access is off. Type a phone number above to start a chat, or turn Contacts on in Settings.
          </Text>
          <TouchableOpacity onPress={() => void Linking.openSettings()}>
            <Text style={[styles.link, { color: colors.accent }]}>Open Settings</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {contacts.error ? <Text style={[styles.error, { color: colors.textDim }]}>{contacts.error}</Text> : null}

      {numberMode ? (
        <View style={[styles.card, { backgroundColor: colors.searchBg }]}>
          {lookup?.kind === 'not_on_sealine' ? (
            <>
              <Text style={[styles.cardTitle, { color: colors.text }]}>{lookup.e164} isn&apos;t on Sealine</Text>
              <TouchableOpacity style={[styles.btn, { backgroundColor: colors.accent }]} onPress={() => void invite(lookup.e164)}>
                <Text style={styles.btnText}>Invite via SMS</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: colors.accent }]}
                onPress={checkNumber}
                disabled={checking}
                accessibilityLabel="Check this number"
              >
                {checking ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Check this number</Text>}
              </TouchableOpacity>
              {lookup?.kind === 'invalid' ? (
                <Text style={[styles.cardText, { color: colors.textDim }]}>That doesn&apos;t look like a valid phone number.</Text>
              ) : null}
              {lookup?.kind === 'self' ? (
                <Text style={[styles.cardText, { color: colors.textDim }]}>That&apos;s your own number.</Text>
              ) : null}
              {lookup?.kind === 'error' ? (
                <Text style={[styles.cardText, { color: colors.textDim }]}>Couldn&apos;t check the number. Try again.</Text>
              ) : null}
            </>
          )}
        </View>
      ) : null}
    </>
  );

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
          returnKeyType="search"
          onSubmitEditing={() => {
            if (numberMode) void checkNumber();
          }}
        />
        {q ? (
          <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={16} color={colors.textDim} />
          </TouchableOpacity>
        ) : null}
      </View>

      <SectionList
        sections={sections}
        keyExtractor={(item) => (item.kind === 'sealine' ? `s-${item.contact.userId}` : `i-${item.contact.e164}`)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.listContent}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl refreshing={contacts.syncing} onRefresh={() => void syncContacts()} tintColor={colors.accent} />
        }
        ListHeaderComponent={header}
        renderSectionHeader={({ section }) => (
          <Text style={[styles.sectionLabel, { color: colors.textDim }]}>{section.title}</Text>
        )}
        renderItem={({ item }) =>
          item.kind === 'sealine' ? (
            <TouchableOpacity style={styles.row} activeOpacity={0.6} onPress={() => openChat(item.contact)}>
              <ChatAvatar name={item.contact.name} size={38} />
              <View style={styles.meta}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                  {item.contact.name}
                </Text>
                <Text style={[styles.sub, { color: colors.textDim }]}>On Sealine</Text>
              </View>
            </TouchableOpacity>
          ) : (
            <View style={styles.row}>
              <ChatAvatar name={item.contact.name} size={38} />
              <View style={styles.meta}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
                  {item.contact.name}
                </Text>
                <Text style={[styles.sub, { color: colors.textDim }]}>{item.contact.e164}</Text>
              </View>
              <TouchableOpacity onPress={() => void invite(item.contact.e164)} hitSlop={8}>
                <Text style={[styles.link, { color: colors.accent }]}>Invite</Text>
              </TouchableOpacity>
            </View>
          )
        }
        ListEmptyComponent={
          contacts.syncing ? (
            <View style={styles.empty}>
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : contacts.permission === 'granted' ? (
            <View style={styles.empty}>
              <Text style={[styles.emptyText, { color: colors.textDim }]}>
                {q ? 'No contact matches that.' : 'None of your contacts are on Sealine yet.'}
              </Text>
            </View>
          ) : null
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
  card: { marginHorizontal: 12, marginTop: 8, padding: 14, borderRadius: 14, gap: 10 },
  cardTitle: { fontSize: 14.5, fontFamily: FONTS.bodyMedium },
  cardText: { fontSize: 13, fontFamily: FONTS.body, lineHeight: 19 },
  btn: { borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  btnText: { color: '#fff', fontSize: 14, fontFamily: FONTS.bodyMedium },
  link: { fontSize: 14, fontFamily: FONTS.bodyMedium },
  error: { fontSize: 12.5, fontFamily: FONTS.body, paddingHorizontal: 12, paddingTop: 8 },
  empty: { paddingTop: 40, paddingHorizontal: 30, alignItems: 'center' },
  emptyText: { fontSize: 13, fontFamily: FONTS.body, textAlign: 'center', lineHeight: 19 },
});