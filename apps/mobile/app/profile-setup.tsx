// After the first login: name, photo, about (PRD 5.1).
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { authPost } from '@/lib/api';
import { useApp } from '@/lib/app';
import { ProfileForm } from '@/components/profile-form';
import { F, T, useColors } from '@/components/ui';

export default function ProfileSetup() {
  const c = useColors();
  const { client, session } = useApp();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <View style={{ paddingHorizontal: 20, paddingTop: 36, gap: 6 }}>
            <Text accessibilityRole="header" style={{ color: c.text, fontFamily: F.heading, fontSize: 29 }}>Set up your profile</Text>
            <T dim>You can change this at any time.</T>
          </View>
          <ProfileForm id={session.userId} start={{ name: '', about: 'Available', photo: null }} button="Continue" onSave={async (p) => {
            await authPost('/profile/create', { name: p.name, about: p.about, ...(p.photo ? { photo: p.photo } : {}) });
            await client.syncAccount();
            router.replace('/permissions');
          }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
