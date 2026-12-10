// app/chat/[chatId].tsx
//
// S4-C3 — Placeholder for the conversation screen, so tapping a chat (or a
// contact in New chat) already opens the right route with the right header.
// S4-C5 replaces the body of this screen with real sending and receiving.

import React from 'react';
import { Platform, StatusBar, StatusBarStyle, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useThemeContext } from '@/providers/ThemeProvider';
import { useChatList } from '@/hooks/useChatList';
import { ChatAvatar } from '@/components/chat-avatar';

const FONTS = {
  heading: 'Lato-Black',
  body: 'Lato-Regular',
  bodyMedium: 'Lato-Bold',
};

export default function ConversationScreen() {
  const { colors } = useThemeContext();
  const { chatId, name } = useLocalSearchParams<{ chatId: string; name?: string }>();
  const chats = useChatList();
  const chat = chats.find((c) => c.id === chatId);
  const title = chat?.name ?? name ?? 'Chat';

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bg2 }]} edges={['top', 'bottom']}>
      <StatusBar barStyle={colors.statusBar as StatusBarStyle} backgroundColor={colors.bg} />
      <View style={[styles.header, { backgroundColor: colors.bg, borderBottomColor: colors.border }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={8} accessibilityLabel="Back">
          <Ionicons name="chevron-back" size={24} color={colors.text} />
        </TouchableOpacity>
        <ChatAvatar name={title} size={36} />
        <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>
          {title}
        </Text>
      </View>
      <View style={styles.body}>
        <Text style={[styles.note, { color: colors.textDim }]}>Messages will appear here.</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 8 : 18,
    paddingBottom: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  name: { flex: 1, fontSize: 15, fontFamily: FONTS.bodyMedium },
  body: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 },
  note: { fontSize: 13, fontFamily: FONTS.body, textAlign: 'center' },
});
