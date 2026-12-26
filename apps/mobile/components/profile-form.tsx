// Picture, name and about: for the first setup and for editing.
import { useState } from 'react';
import { View } from 'react-native';
import { squarePhoto } from '@/lib/pick';
import { Avatar, Btn, Field, IconBtn, T, useTools } from './ui';

export type Profile = { name: string; about: string; photo: string | null };
export function ProfileForm({ id, start, button, onSave }: { id: string; start: Profile; button: string; onSave: (p: Profile) => Promise<void> }) {
  const { sheet, toast, fail } = useTools();
  const [name, setName] = useState(start.name);
  const [about, setAbout] = useState(start.about);
  const [photo, setPhoto] = useState(start.photo);
  const [busy, setBusy] = useState(false);
  const get = async (from: 'library' | 'camera') => {
    const p = await squarePhoto(from).catch(() => null);
    if (p === 'denied') toast("The camera is off for this app in your phone's settings");
    else if (p) setPhoto(p.dataUri);
  };
  const pick = () => sheet('Profile photo', [
    { icon: 'images-outline', label: 'Choose a photo', run: () => void get('library') },
    { icon: 'camera-outline', label: 'Take a photo', run: () => void get('camera') },
    !!photo && { icon: 'trash-outline', label: 'Remove photo', danger: true, run: () => setPhoto(null) },
  ]);
  const save = async () => {
    setBusy(true);
    try {
      await onSave({ name: name.trim(), about: about.trim() || start.about || 'Available', photo });
    } catch (e) {
      fail(e);
    }
    setBusy(false);
  };
  return (
    <View style={{ padding: 20, gap: 20 }}>
      <View style={{ alignSelf: 'center' }}>
        <Avatar id={id} name={name || '?'} photo={photo} size={116} />
        <IconBtn name="camera" label="Change photo" color="#fff" size={19} onPress={pick} style={{ position: 'absolute', right: -4, bottom: -4, backgroundColor: '#0C8378' }} />
      </View>
      <Field label="Name" value={name} onChangeText={setName} maxLength={50} autoCapitalize="words" autoComplete="name" placeholder="Your name" />
      <Field label="About" value={about} onChangeText={setAbout} maxLength={140} placeholder="Available" />
      <T dim size={13}>People you talk to can see your name, photo and about.</T>
      <Btn title={button} busy={busy} disabled={!name.trim()} onPress={() => void save()} />
    </View>
  );
}
