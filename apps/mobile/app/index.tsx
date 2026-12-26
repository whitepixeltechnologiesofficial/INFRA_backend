// The first screen: straight to the chats when logged in, otherwise the welcome.
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Redirect, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { APP_NAME } from '@wpt/shared';
import { useMaybeApp } from '@/lib/app';
import { hasAcceptedLegal } from '@/lib/legal-acceptance';

export default function Welcome() {
  if (useMaybeApp()) return <Redirect href="/chats" />;
  return (
    <SafeAreaView style={s.root}>
      <View style={s.mid}>
        <View style={s.seal}><View style={s.dot} /></View>
        <Text accessibilityRole="header" style={s.name}>{APP_NAME}</Text>
        <Text style={s.line}>Private messages and calls. Only you and the people you talk to can read or hear them.</Text>
      </View>
      <View style={s.bottom}>
        <Pressable accessibilityRole="button" onPress={() => void hasAcceptedLegal().then((ok) => router.push(ok ? '/phone-entry' : '/legal-acceptance'))} style={({ pressed }) => [s.btn, pressed && { opacity: 0.8 }]}>
          <Text style={s.btnText}>Get started</Text>
        </Pressable>
        <View style={s.lock}>
          <Ionicons name="lock-closed-outline" size={14} color="#9AA0AC" />
          <Text style={s.small}>End-to-end encrypted</Text>
        </View>
      </View>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#15171C', paddingHorizontal: 28 },
  mid: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  seal: { width: 92, height: 92, borderRadius: 46, borderWidth: 2, borderColor: '#3FC6B8', alignItems: 'center', justifyContent: 'center', marginBottom: 26 },
  dot: { width: 15, height: 15, borderRadius: 8, backgroundColor: '#3FC6B8' },
  name: { color: '#F3F3F4', fontFamily: 'Lato-Black', fontSize: 38 },
  line: { color: '#9AA0AC', fontFamily: 'Lato-Regular', fontSize: 16, lineHeight: 24, textAlign: 'center', marginTop: 12, maxWidth: 310 },
  bottom: { paddingBottom: 24, gap: 18 },
  btn: { minHeight: 54, borderRadius: 16, backgroundColor: '#0C8378', alignItems: 'center', justifyContent: 'center' },
  btnText: { color: '#fff', fontFamily: 'Lato-Bold', fontSize: 17 },
  lock: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  small: { color: '#9AA0AC', fontFamily: 'Lato-Regular', fontSize: 13 },
});
