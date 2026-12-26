// New group: choose people, then a name (prototype "selectmembers" and "groupdetails").
import { useState } from 'react';
import { FlatList, View } from 'react-native';
import { router } from 'expo-router';
import { GROUP_CAP } from '@wpt/messaging';
import { useApp } from '@/lib/app';
import { squarePhoto } from '@/lib/pick';
import { ContactsNotice, PersonRow, useReachable } from '@/components/people';
import { Avatar, Btn, Field, Note, Screen, SearchBox, goBack, useTools } from '@/components/ui';

export default function NewGroup() {
  const { client } = useApp();
  const { toast, fail } = useTools();
  const people = useReachable();
  const [picked, setPicked] = useState<string[]>([]);
  const [step, setStep] = useState<'people' | 'name'>('people');
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [icon, setIcon] = useState<{ dataUri: string; bytes: Uint8Array } | null>(null);
  const [busy, setBusy] = useState(false);
  const q = query.trim().toLowerCase();
  const toggle = (id: string) => {
    if (picked.includes(id)) return setPicked(picked.filter((x) => x !== id));
    if (picked.length >= GROUP_CAP - 1) return toast(`A group can have up to ${GROUP_CAP} people.`);
    setPicked([...picked, id]);
  };
  const create = async () => {
    setBusy(true);
    try {
      const r = await client.createGroup(name, picked, about);
      if (icon) await client.editGroup(r.groupId, { icon: { bytes: icon.bytes, mime: 'image/jpeg' } }).catch(() => toast('The picture could not be saved'));
      if (r.skipped.length) toast(`${r.skipped.length === 1 ? 'One person' : `${r.skipped.length} people`} could not be added.`);
      router.replace({ pathname: '/chat/[chatId]', params: { chatId: r.groupId } });
    } catch (e) {
      fail(e);
      setBusy(false);
    }
  };
  if (step === 'people') {
    return (
      <Screen title="New group" scroll={false} right={<View style={{ paddingRight: 8 }}><Btn small title={picked.length ? `Next (${picked.length})` : 'Next'} disabled={!picked.length} onPress={() => setStep('name')} /></View>}>
        <SearchBox placeholder="Search your contacts" value={query} onChangeText={setQuery} />
        <FlatList data={people.filter((p) => p.name.toLowerCase().includes(q))} keyExtractor={(p) => p.userId} keyboardShouldPersistTaps="handled" ListHeaderComponent={<ContactsNotice />} renderItem={({ item }) => <PersonRow person={item} picked={picked.includes(item.userId)} onPress={() => toggle(item.userId)} />} ListEmptyComponent={<Note>No contacts to choose from.</Note>} />
      </Screen>
    );
  }
  return (
    <Screen title="Name the group" onBack={() => (step === 'name' ? setStep('people') : goBack())}>
      <View style={{ padding: 20, gap: 20 }}>
        <View style={{ alignItems: 'center', gap: 12 }}>
          <Avatar id="new" name={name || '?'} photo={icon?.dataUri} size={92} />
          <Btn small kind="plain" icon="camera-outline" title={icon ? 'Change picture' : 'Add picture'} onPress={() => void squarePhoto('library').then((p) => p && p !== 'denied' && setIcon(p)).catch(() => toast('That picture could not be opened'))} />
        </View>
        <Field label="Group name" value={name} onChangeText={setName} maxLength={100} autoFocus />
        <Field label="Description (optional)" value={about} onChangeText={setAbout} maxLength={500} multiline />
        <Btn title={`Create group with ${picked.length + 1} people`} busy={busy} disabled={!name.trim()} onPress={() => void create()} />
      </View>
      <Note>The name, picture and description are encrypted too.</Note>
    </Screen>
  );
}
