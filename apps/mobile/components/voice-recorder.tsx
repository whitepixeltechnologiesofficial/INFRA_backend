// Records a voice message. About 1 MB each; a longer one goes on in the next message (TAD 11.3).
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { AudioQuality, IOSOutputFormat, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, type RecordingOptions } from 'expo-audio';
import type { Picked } from '@/lib/pick';
import { F, IconBtn, mmss, useColors } from './ui';

const BITS = 32_000;
const PART_MS = 240_000;
const OPTIONS: RecordingOptions = {
  extension: '.m4a', sampleRate: 44_100, numberOfChannels: 1, bitRate: BITS,
  android: { outputFormat: 'mpeg4', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM, linearPCMBitDepth: 16, linearPCMIsBigEndian: false, linearPCMIsFloat: false },
  web: { mimeType: 'audio/webm', bitsPerSecond: BITS },
};
export const askMicrophone = async (): Promise<boolean> => (await requestRecordingPermissionsAsync()).granted;

export function VoiceRecorder({ onDone }: { onDone: (parts: Picked[]) => void }) {
  const c = useColors();
  const rec = useAudioRecorder(OPTIONS);
  const [time, setTime] = useState(0);
  const parts = useRef<Picked[]>([]);
  const from = useRef(0);
  const total = useRef(0);
  const over = useRef(false);

  const cut = async () => {
    const duration = (Date.now() - from.current) / 1000;
    await rec.stop();
    if (rec.uri && duration > 0.7) parts.current.push({ kind: 'voice', uri: rec.uri, mime: rec.uri.startsWith('blob:') ? 'audio/webm' : 'audio/mp4', duration });
    total.current += duration;
  };
  const next = async () => {
    await rec.prepareToRecordAsync();
    rec.record();
    from.current = Date.now();
  };
  const finish = async (send: boolean) => {
    if (over.current) return;
    over.current = true;
    await cut().catch(() => undefined);
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => undefined);
    onDone(send ? parts.current : []);
  };
  const last = useRef(finish);
  last.current = finish;
  useEffect(() => {
    let live = true;
    void (async () => {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (live) await next();
    })().catch(() => last.current(false));
    const t = setInterval(() => {
      if (over.current || !from.current) return;
      const now = Date.now() - from.current;
      setTime(total.current + now / 1000);
      if (now > PART_MS) {
        from.current = Date.now(); // no second cut while this one runs
        void cut().then(next).catch(() => last.current(true));
      }
    }, 250);
    return () => {
      live = false;
      clearInterval(t);
      if (!over.current) void last.current(false);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <IconBtn name="trash-outline" label="Discard recording" color={c.danger} onPress={() => void finish(false)} />
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.danger, marginLeft: 4 }} />
      <Text style={{ flex: 1, color: c.text, fontFamily: F.bold, fontSize: 16, marginLeft: 4, fontVariant: ['tabular-nums'] }}>{mmss(time)}  <Text style={{ color: c.textMuted, fontFamily: F.body }}>Recording</Text></Text>
      <IconBtn name="send" label="Send voice message" color="#fff" size={19} style={{ backgroundColor: '#0C8378' }} onPress={() => void finish(true)} />
    </View>
  );
}
