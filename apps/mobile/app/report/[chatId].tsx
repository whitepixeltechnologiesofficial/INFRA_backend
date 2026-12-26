// Report a person or a group (PRD 19.5).
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { reportEvidence } from '@wpt/messaging';
import { authPost } from '@/lib/api';
import { useApp, useChat } from '@/lib/app';
import { useBlocked } from '@/lib/blocked';
import { Btn, Field, Row, Screen, T, Toggle, goBack, useColors, useTools } from '@/components/ui';

const REASONS = [['spam', 'Spam'], ['harassment', 'Harassment or bullying'], ['inappropriate_content', 'Inappropriate content'], ['other', 'Something else']] as const;
export default function Report() {
  const { chatId } = useLocalSearchParams<{ chatId: string }>();
  const chat = useChat(chatId);
  const c = useColors();
  const { client } = useApp();
  const blocked = useBlocked();
  const { toast, fail } = useTools();
  const [category, setCategory] = useState('');
  const [reason, setReason] = useState('');
  const [block, setBlock] = useState(true);
  const [busy, setBusy] = useState(false);
  const evidence = useMemo(() => (chat ? reportEvidence(chat, client.nameOf) : []), [chat, client]);
  if (!chat) return <Screen title="Report">{null}</Screen>;
  const canBlock = chat.kind === 'direct' && !blocked.has(chatId);
  const send = async () => {
    setBusy(true);
    try {
      await authPost('/reports/file', { ...(chat.kind === 'group' ? { reportedGroupId: chatId } : { reportedUserId: chatId }), category, ...(reason.trim() ? { reason: reason.trim() } : {}), messages: evidence });
      if (canBlock && block) await blocked.block(chatId);
      toast('Report sent. Thank you, we will look at it.');
      goBack();
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  return (
    <Screen title={`Report ${chat.name}`}>
      {REASONS.map(([id, label]) => (
        <Pressable key={id} accessibilityRole="radio" accessibilityState={{ checked: category === id }} accessibilityLabel={label} onPress={() => setCategory(id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, minHeight: 52 }}>
          <Ionicons name={category === id ? 'radio-button-on' : 'radio-button-off'} size={23} color={category === id ? c.accent : c.textMuted} />
          <T size={16}>{label}</T>
        </Pressable>
      ))}
      <View style={{ paddingHorizontal: 20, paddingVertical: 12 }}><Field label="Details (optional)" value={reason} onChangeText={setReason} maxLength={500} multiline /></View>
      {canBlock ? <Row icon="ban-outline" label="Also block this person" right={<Toggle label="Also block this person" on={block} onChange={setBlock} />} /> : null}
      <View style={{ padding: 20, gap: 18 }}>
        <T dim size={14}>{evidence.length ? `The last ${evidence.length} ${evidence.length === 1 ? 'message' : 'messages'} of this chat (7 days at most) will be sent to our team so they can judge it. They are deleted after 30 days.` : 'There are no recent messages to send along.'} The other side is not told.</T>
        <Btn title="Send report" kind="danger" busy={busy} disabled={!category} onPress={() => void send()} />
      </View>
    </Screen>
  );
}
