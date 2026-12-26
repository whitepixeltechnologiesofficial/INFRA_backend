// Group info: picture, name, who may write, members and their roles (PRD 6).
import { useState } from 'react';
import { FlatList, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { GROUP_CAP } from '@wpt/messaging';
import { useApp, useChat } from '@/lib/app';
import { squarePhoto } from '@/lib/pick';
import { ContactsNotice, PersonRow, useReachable } from '@/components/people';
import { Avatar, Btn, ChatAvatar, Field, IconBtn, Label, Note, Row, Screen, SearchBox, T, Toggle, goBack, useColors, useTools } from '@/components/ui';

export default function GroupInfo() {
  const { groupId } = useLocalSearchParams<{ groupId: string }>();
  const chat = useChat(groupId);
  const c = useColors();
  const { client } = useApp();
  const { ask, toast, sheet, fail } = useTools();
  const people = useReachable();
  const [view, setView] = useState<'info' | 'edit' | 'add'>('info');
  const [name, setName] = useState('');
  const [about, setAbout] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const g = chat?.group;
  if (!chat || !g) return <Screen title="Group info">{null}</Screen>;
  const me = g.members.find((m) => m.userId === client.selfId);
  const admin = !g.left && client.isAdmin(groupId);
  const run = async (fn: () => Promise<unknown>, ok?: string): Promise<void> => {
    setBusy(true);
    try {
      await fn();
      if (ok) toast(ok);
      setView('info');
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  if (view === 'add') {
    const free = people.filter((p) => !g.members.some((m) => m.userId === p.userId) && p.name.toLowerCase().includes(query.trim().toLowerCase()));
    return (
      <Screen title="Add people" scroll={false} onBack={() => setView('info')} right={<View style={{ paddingRight: 8 }}><Btn small title={picked.length ? `Add (${picked.length})` : 'Add'} disabled={!picked.length} busy={busy} onPress={() => void run(async () => {
        const r = await client.addMembers(groupId, picked);
        if (r.skipped.length) toast(`${r.skipped.length === 1 ? 'One person' : `${r.skipped.length} people`} could not be added.`);
      })} /></View>}>
        <SearchBox placeholder="Search your contacts" value={query} onChangeText={setQuery} />
        <FlatList data={free} keyExtractor={(p) => p.userId} ListHeaderComponent={<ContactsNotice />} renderItem={({ item }) => <PersonRow person={item} picked={picked.includes(item.userId)} onPress={() => {
          if (picked.includes(item.userId)) return setPicked(picked.filter((x) => x !== item.userId));
          if (g.members.length + picked.length >= GROUP_CAP) return toast(`A group can have up to ${GROUP_CAP} people.`);
          setPicked([...picked, item.userId]);
        }} />} ListFooterComponent={<Note>New members see messages from now on, not older ones.</Note>} />
      </Screen>
    );
  }
  if (view === 'edit') {
    return (
      <Screen title="Edit group" onBack={() => setView('info')}>
        <View style={{ padding: 20, gap: 20 }}>
          <Field label="Group name" value={name} onChangeText={setName} maxLength={100} />
          <Field label="Description" value={about} onChangeText={setAbout} maxLength={500} multiline />
          <Btn title="Save" busy={busy} disabled={!name.trim()} onPress={() => void run(() => client.editGroup(groupId, { name, description: about }), 'Saved')} />
        </View>
      </Screen>
    );
  }
  const changePicture = async (from: 'library' | 'camera') => {
    const p = await squarePhoto(from).catch(() => null);
    if (p === 'denied') toast("The camera is off for this app in your phone's settings");
    else if (p) await run(() => client.editGroup(groupId, { icon: { bytes: p.bytes, mime: 'image/jpeg' } }), 'Picture changed');
  };
  const leave = () => ask({
    title: `Leave ${chat.name}?`, ok: 'Leave', danger: true,
    text: me?.role === 'owner' && g.members.length > 1 ? 'You are the owner. The longest-serving admin (or member) takes over.' : 'You will not get new messages from this group. The others see that you left.',
    run: async () => {
      try {
        await client.leaveGroup(groupId);
        goBack();
      } catch (e) {
        if ((e as { code?: string }).code !== 'LAST_MEMBER') throw e;
        setTimeout(() => ask({ title: 'You are the last one here', text: 'Leaving closes this group for good.', ok: 'Close group', danger: true, run: async () => (await client.leaveGroup(groupId, true), goBack()) }), 350);
      }
    },
  });
  const memberMenu = (id: string, role: string, n: string) => sheet(n, [
    { icon: 'chatbubble-outline', label: 'Message', run: () => (client.openDirect(id), router.push({ pathname: '/chat/[chatId]', params: { chatId: id } })) },
    admin && role === 'member' && { icon: 'shield-checkmark-outline', label: 'Make admin', run: () => void run(() => client.setRole(groupId, id, 'admin')) },
    admin && role === 'admin' && { icon: 'person-outline', label: 'Remove as admin', run: () => void run(() => client.setRole(groupId, id, 'member')) },
    admin && role !== 'owner' && { icon: 'person-remove-outline', label: 'Remove from group', danger: true, run: () => ask({ title: `Remove ${n}?`, text: 'They will not see new messages. The group gets new keys.', ok: 'Remove', danger: true, run: () => client.removeMember(groupId, id) }) },
  ]);
  const rank = { owner: 0, admin: 1, member: 2 };
  const members = [...g.members].sort((a, b) => rank[a.role] - rank[b.role] || client.nameOf(a.userId).localeCompare(client.nameOf(b.userId)));
  return (
    <Screen title="Group info" right={admin ? <IconBtn name="create-outline" label="Edit group" color={c.text} onPress={() => (setName(chat.name), setAbout(g.description), setView('edit'))} /> : null}>
      <View style={{ alignItems: 'center', gap: 6, paddingVertical: 16, paddingHorizontal: 24 }}>
        <View>
          <ChatAvatar chat={chat} size={112} />
          {admin ? <IconBtn name="camera" label="Change the group picture" color="#fff" size={18} disabled={busy} style={{ position: 'absolute', right: -6, bottom: -6, width: 38, height: 38, backgroundColor: '#0C8378' }} onPress={() => sheet('Group picture', [{ icon: 'images-outline', label: 'Choose a photo', run: () => void changePicture('library') }, { icon: 'camera-outline', label: 'Take a photo', run: () => void changePicture('camera') }])} /> : null}
        </View>
        <T bold size={23} center style={{ marginTop: 10 }}>{chat.name}</T>
        <T dim size={14}>{g.left ? 'You are no longer in this group' : `${g.members.length} of ${GROUP_CAP} members`}</T>
        {g.description ? <T center style={{ marginTop: 4 }}>{g.description}</T> : null}
      </View>
      {g.left ? null : (
        <>
          <Row icon="notifications-off-outline" label="Mute" right={<Toggle label="Mute" on={!!chat.muted} onChange={(v) => void client.setMuted(groupId, v).catch(fail)} />} />
          <Row icon="megaphone-outline" label="Only admins can send" hint={admin ? 'Everyone else can read' : 'Admins can change this'} right={<Toggle label="Only admins can send" disabled={!admin || busy} on={g.whoCanSend === 'admins_only'} onChange={(v) => void run(() => client.setWhoCanSend(groupId, v ? 'admins_only' : 'everyone'))} />} />
          <Label>Members</Label>
          {admin && g.members.length < GROUP_CAP ? <Row icon="person-add-outline" label="Add people" onPress={() => (setPicked([]), setQuery(''), setView('add'))} /> : null}
          {members.map((m) => {
            const self = m.userId === client.selfId;
            const n = client.nameOf(m.userId);
            return (
              <View key={m.userId} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 20, paddingRight: 10, minHeight: 58 }}>
                <Avatar id={m.userId} name={self ? m.name || n : n} photo={client.store.chat(m.userId)?.photo} size={42} />
                <View style={{ flex: 1 }}><T size={16} lines={1}>{n}</T>{m.role !== 'member' ? <T size={13} style={{ color: c.accent }}>{m.role === 'owner' ? 'Owner' : 'Admin'}</T> : null}</View>
                {self ? null : <IconBtn name="ellipsis-vertical" size={18} label={`Options for ${n}`} onPress={() => memberMenu(m.userId, m.role, n)} />}
              </View>
            );
          })}
          <View style={{ height: 14 }} />
          <Row icon="flag-outline" label="Report group" danger onPress={() => router.push({ pathname: '/report/[chatId]', params: { chatId: groupId } })} />
          <Row icon="exit-outline" label="Leave group" danger onPress={leave} />
        </>
      )}
    </Screen>
  );
}
