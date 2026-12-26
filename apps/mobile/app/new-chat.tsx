// New chat: contacts on the app, a typed number, and invites by SMS (PRD 7).
import { useEffect, useMemo, useState } from 'react';
import { RefreshControl, SectionList, View } from 'react-native';
import { router } from 'expo-router';
import * as SMS from 'expo-sms';
import { APP_NAME } from '@wpt/shared';
import { useApp } from '@/lib/app';
import { lookupNumber, syncContacts, useContacts, type NumberLookup } from '@/lib/contacts-sync';
import { ContactsNotice, PersonRow, useReachable } from '@/components/people';
import { Btn, Label, Note, Row, Screen, SearchBox, T, useColors, useTools } from '@/components/ui';

const INVITE = `Hi! I use ${APP_NAME} for private messages and calls. Install it so we can talk there${process.env.EXPO_PUBLIC_INVITE_URL ? `: ${process.env.EXPO_PUBLIC_INVITE_URL}` : '.'}`;
type Line = { id: string; name: string; e164: string; on: boolean };

export default function NewChat() {
  const c = useColors();
  const { client } = useApp();
  const { toast } = useTools();
  const contacts = useContacts();
  const people = useReachable();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<NumberLookup | null>(null);
  useEffect(() => void syncContacts().then(() => client.refreshNames()), [client]);
  useEffect(() => setFound(null), [query]);

  const q = query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  const isNumber = digits.length >= 6 && /^[+\d\s()-]+$/.test(q);
  const sections = useMemo(() => {
    const hit = (x: { name: string; e164: string }) => !q || x.name.toLowerCase().includes(q) || (digits.length >= 3 && x.e164.replace(/\D/g, '').includes(digits));
    return [
      { title: `On ${APP_NAME}`, data: people.filter(hit).map((p): Line => ({ id: p.userId, name: p.name, e164: p.e164, on: true })) },
      { title: 'Invite', data: contacts.notOnSealine.filter(hit).map((p): Line => ({ id: p.e164, name: p.name, e164: p.e164, on: false })) },
    ].filter((x) => x.data.length > 0);
  }, [people, contacts.notOnSealine, q, digits]);

  const start = (userId: string, name: string) => {
    client.openDirect(userId, name);
    router.replace({ pathname: '/chat/[chatId]', params: { chatId: userId } });
  };
  /** Opens Messages with the text ready. The person sends it, never the app. */
  const invite = async (e164: string) => ((await SMS.isAvailableAsync()) ? void (await SMS.sendSMSAsync([e164], INVITE)) : toast('This phone cannot send SMS'));
  const check = async () => {
    setBusy(true);
    const r = await lookupNumber(query);
    setBusy(false);
    if (r.kind === 'found') start(r.contact.userId, r.contact.name);
    else setFound(r);
  };
  return (
    <Screen title="New chat" scroll={false}>
      <SearchBox placeholder="Name or phone number" value={query} onChangeText={setQuery} />
      <SectionList
        sections={sections}
        keyExtractor={(x) => x.id}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={contacts.syncing} onRefresh={() => void syncContacts().then(() => client.refreshNames())} tintColor={c.accent} />}
        renderSectionHeader={({ section }) => <Label>{section.title}</Label>}
        renderItem={({ item }) => <PersonRow person={{ userId: item.id, name: item.name }} {...(item.on ? {} : { hint: item.e164 })} onPress={() => (item.on ? start(item.id, item.name) : void invite(item.e164))} />}
        ListHeaderComponent={
          <>
            {isNumber ? (
              <View style={{ marginHorizontal: 16, marginBottom: 10, padding: 16, gap: 12, borderRadius: 16, backgroundColor: c.bg2 }}>
                {found?.kind === 'not_on_sealine' ? (
                  <><T bold>{found.e164} is not on {APP_NAME}</T><Btn small title="Invite by SMS" onPress={() => void invite(found.e164)} /></>
                ) : (
                  <>
                    <Btn small title="Chat with this number" busy={busy} onPress={() => void check()} />
                    {found ? <T dim size={14}>{found.kind === 'invalid' ? 'This is not a valid phone number.' : found.kind === 'self' ? 'This is your own number.' : "The number couldn't be checked. Please try again."}</T> : null}
                  </>
                )}
              </View>
            ) : null}
            {!q ? <Row icon="people-outline" label="New group" onPress={() => router.replace('/new-group')} /> : null}
            <ContactsNotice canType />
          </>
        }
        ListEmptyComponent={isNumber || contacts.permission !== 'granted' ? null : <Note>{q ? 'No contact with that name.' : contacts.syncing ? 'Looking for your contacts…' : `None of your contacts are on ${APP_NAME} yet.`}</Note>}
      />
    </Screen>
  );
}
