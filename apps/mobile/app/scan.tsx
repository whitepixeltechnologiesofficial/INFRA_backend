// Scans the code of the web app and links that browser to this account.
import { useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { APP_NAME } from '@wpt/shared';
import { ApiError, authPost } from '@/lib/api';
import { parseLinkQr } from '@/lib/link-code';
import { Btn, F, IconBtn, Screen, T, goBack, useTools } from '@/components/ui';

export default function Scan() {
  const [permission, ask] = useCameraPermissions();
  const { ask: confirm, toast } = useTools();
  const [busy, setBusy] = useState(false);
  const last = useRef('');
  if (!permission) return <Screen title="Scan code">{null}</Screen>;
  if (!permission.granted) {
    return (
      <Screen title="Scan code">
        <View style={{ padding: 24, gap: 18 }}>
          <T>The camera is needed to scan the code on your computer.</T>
          <Btn title={permission.canAskAgain ? 'Allow camera' : 'Open settings'} onPress={() => void (permission.canAskAgain ? ask() : Linking.openSettings())} />
        </View>
      </Screen>
    );
  }
  const seen = (data: string) => {
    if (busy || data === last.current) return;
    last.current = data;
    const token = parseLinkQr(data);
    if (!token) return toast(`This is not a ${APP_NAME} code`);
    void Haptics.selectionAsync().catch(() => undefined);
    setBusy(true);
    // Scanning alone never links: somebody could show you THEIR code to get into your account.
    confirm({
      title: 'Link this browser?', ok: 'Link',
      text: 'It can then read and send your messages. Only do this for a computer in front of you. Nobody from our side will ever ask you to scan a code. A browser linked before is logged out.',
      run: async () => {
        try {
          await authPost('/linking/scan', { token });
          toast('The browser is linked');
          goBack();
        } catch (e) {
          const code = e instanceof ApiError ? e.status : 0;
          toast(code === 410 || code === 400 || code === 404 ? 'This code is too old. Scan the new one.' : code === 429 ? 'Too many tries. Please wait a minute.' : 'No connection. Please try again.');
        }
      },
    });
    setTimeout(() => setBusy(false), 1500);
  };
  return (
    <View style={{ flex: 1, backgroundColor: '#0A0B0D' }}>
      <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={(r) => seen(r.data.trim())} />
      <SafeAreaView style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 8 }}>
          <IconBtn name="close" label="Close" color="#fff" onPress={goBack} />
          <Text style={{ color: '#fff', fontFamily: F.heading, fontSize: 19 }}>Scan code</Text>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 26, padding: 30 }}>
          <View style={{ width: 240, height: 240, borderRadius: 26, borderWidth: 3, borderColor: '#3FC6B8' }} />
          <Text style={{ color: '#fff', fontFamily: F.body, fontSize: 16, textAlign: 'center', textShadowColor: '#000', textShadowRadius: 6 }}>Point the camera at the code on your computer</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}
