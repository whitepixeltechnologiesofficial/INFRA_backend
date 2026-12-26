// Chats in one file, locked with a password only the person knows (PRD 5.17).
import { useState } from 'react';
import { View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { MIN_BACKUP_PASSWORD, exportBackup, importBackup } from '@wpt/messaging';
import { APP_NAME } from '@wpt/shared';
import { useApp } from '@/lib/app';
import { readText, writeShared } from '@/lib/files';
import { Btn, Field, Label, Note, Screen, T, useTools } from '@/components/ui';

export default function Backup() {
  const { client } = useApp();
  const { toast } = useTools();
  const [make, setMake] = useState('');
  const [again, setAgain] = useState('');
  const [open, setOpen] = useState('');
  const [busy, setBusy] = useState<'make' | 'open' | null>(null);
  const [part, setPart] = useState(0);
  const tick = (p: number) => setPart(Math.round(p * 100));
  const save = async () => {
    setBusy('make');
    try {
      const text = await exportBackup(client.store, make, tick);
      await writeShared(`${APP_NAME}-backup-${new Date().toISOString().slice(0, 10)}.backup`, text);
      setMake('');
      setAgain('');
    } catch {
      toast('The backup could not be made');
    }
    setBusy(null);
  };
  const restore = async () => {
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
    if (r.canceled || !r.assets[0]) return;
    setBusy('open');
    try {
      const n = await importBackup(client.store, await readText(r.assets[0].uri), open, tick);
      toast(n ? `${n} messages are back` : 'Everything in this backup is already here');
      setOpen('');
      void client.syncPeople().catch(() => undefined);
    } catch (e) {
      toast((e as Error).message === 'WRONG_PASSWORD' ? 'Wrong password, or the file is damaged' : 'This is not a backup file');
    }
    setBusy(null);
  };
  return (
    <Screen title="Backup">
      <Note>Your chats are only on this phone. A backup is a file you keep yourself, for example on your computer or in your cloud storage. Photos and files are not in it.</Note>
      <Label>Make a backup</Label>
      <View style={{ paddingHorizontal: 20, gap: 14 }}>
        <Field label={`Password (${MIN_BACKUP_PASSWORD} characters or more)`} value={make} onChangeText={setMake} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
        <Field label="Password again" value={again} onChangeText={setAgain} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
        <T dim size={13}>We can&apos;t help if you forget it. Without the password nobody can open the file.</T>
        <Btn title={busy === 'make' ? `Locking the file ${part}%` : 'Save backup'} busy={busy === 'make'} disabled={!!busy || make.length < MIN_BACKUP_PASSWORD || make !== again} onPress={() => void save()} />
      </View>
      <Label>Bring chats back</Label>
      <View style={{ paddingHorizontal: 20, gap: 14 }}>
        <Field label="Password of the backup" value={open} onChangeText={setOpen} secureTextEntry autoCapitalize="none" />
        <Btn kind="plain" title={busy === 'open' ? `Opening ${part}%` : 'Choose the file'} busy={busy === 'open'} disabled={!!busy || open.length < MIN_BACKUP_PASSWORD} onPress={() => void restore()} />
      </View>
    </Screen>
  );
}
