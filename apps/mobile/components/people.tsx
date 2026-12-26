// People from the address book who are on the app, with the permission question.
import { Linking, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { APP_NAME } from '@wpt/shared';
import { useApp } from '@/lib/app';
import { requestContactsPermission, syncContacts, useContacts, type SealineContact } from '@/lib/contacts-sync';
import { Avatar, Btn, T, useColors } from './ui';

export function PersonRow({ person, onPress, picked, hint }: { person: { userId: string; name: string }; onPress: () => void; picked?: boolean; hint?: string }) {
  const c = useColors();
  const { client } = useApp();
  return (
    <Pressable testID="person" accessibilityRole={picked === undefined ? 'button' : 'checkbox'} accessibilityState={picked === undefined ? {} : { checked: picked }} accessibilityLabel={person.name} onPress={onPress} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 9, backgroundColor: pressed ? c.bg2 : 'transparent' })}>
      <Avatar id={person.userId} name={person.name} photo={client.store.chat(person.userId)?.photo} size={44} />
      <View style={{ flex: 1 }}>
        <T size={16} lines={1}>{person.name}</T>
        {hint ? <T dim size={13} lines={1}>{hint}</T> : null}
      </View>
      {picked === undefined ? null : <Ionicons name={picked ? 'checkmark-circle' : 'ellipse-outline'} size={25} color={picked ? c.accent : c.textMuted} />}
    </Pressable>
  );
}
/** Everybody I can reach: address book, plus people I already talk to. */
export function useReachable(): SealineContact[] {
  const { onSealine } = useContacts();
  const { client } = useApp();
  const all = new Map(onSealine.map((p) => [p.userId, p]));
  for (const x of Object.values(client.store.get().chats)) if (x.kind === 'direct' && !x.gone && !all.has(x.id)) all.set(x.id, { userId: x.id, name: x.name, e164: '' });
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export function ContactsNotice({ canType }: { canType?: boolean }) {
  const c = useColors();
  const { client } = useApp();
  const s = useContacts();
  if (s.permission !== 'undetermined' && s.permission !== 'denied' && !s.error) return null;
  const allow = async () => {
    if (await requestContactsPermission()) {
      await syncContacts();
      client.refreshNames();
    }
  };
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 10, padding: 16, gap: 12, borderRadius: 16, backgroundColor: c.bg2 }}>
      {s.permission === 'undetermined' ? (
        <>
          <T bold>Find your contacts on {APP_NAME}</T>
          <T dim size={14}>Only scrambled numbers are checked. Names stay on your phone.</T>
          <Btn small title="Allow contacts" onPress={() => void allow()} />
        </>
      ) : s.permission === 'denied' ? (
        <>
          <T dim size={14}>Contacts are off. {canType ? 'You can type a phone number above, or turn contacts on' : 'To see more people, turn them on'} in your phone&apos;s settings.</T>
          <Btn small kind="plain" title="Open settings" onPress={() => void Linking.openSettings()} />
        </>
      ) : <T dim size={14}>{s.error}</T>}
    </View>
  );
}
