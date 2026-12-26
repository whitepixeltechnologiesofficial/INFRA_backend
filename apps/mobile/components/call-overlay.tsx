// Voice and video call, over every screen: ringing, talking, ended.
import { useEffect, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { LinearGradient } from 'expo-linear-gradient';
import { useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp, useCall } from '@/lib/app';
import { notifyLocal } from '@/lib/push';
import { VideoOf, callSound, keepCallAlive, letCallGo } from '@/lib/rtc';
import { Avatar, F, mmss, useTools, type IconName } from './ui';
import { askMicrophone } from './voice-recorder';

function Round({ icon, label, on, tone, onPress, turn }: { icon: IconName; label: string; on?: boolean; tone?: string; onPress: () => void; turn?: boolean }) {
  return (
    // The word under the circle belongs to the button too.
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={6} style={({ pressed }) => ({ alignItems: 'center', gap: 8, width: 76, opacity: pressed ? 0.75 : 1 })}>
      <View style={{ width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center', backgroundColor: tone ?? (on ? '#fff' : 'rgba(255,255,255,0.18)') }}>
        <Ionicons name={icon} size={27} color={on && !tone ? '#10161B' : '#fff'} style={turn ? { transform: [{ rotate: '135deg' }] } : undefined} />
      </View>
      <Text style={{ color: '#D3DBE0', fontFamily: F.body, fontSize: 13, textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}

export function CallOverlay() {
  const { calls, client } = useApp();
  const c = useCall();
  const { ask } = useTools();
  const { top, bottom } = useSafeAreaInsets();
  const [, askCamera] = useCameraPermissions();
  const [now, setNow] = useState(Date.now());
  const [speaker, setSpeaker] = useState(false);
  const live = c.phase === 'active' || c.phase === 'reconnecting';
  const inCall = !['idle', 'ended', 'incoming'].includes(c.phase);

  // Ringing for the person who is called.
  useEffect(() => {
    if (c.phase !== 'incoming') return;
    if (AppState.currentState === 'active') callSound.ringIncoming();
    void notifyLocal('call', c.userId, `Incoming call from ${c.name}`);
    return () => callSound.stopIncoming();
  }, [c.phase, c.userId, c.name]);
  // Sound path and staying alive in the background, from dialling to hanging up.
  useEffect(() => {
    if (!inCall) return;
    setSpeaker(c.video);
    callSound.begin(c.video, c.outgoing);
    void activateKeepAwakeAsync('call').catch(() => undefined);
    return () => {
      callSound.end();
      letCallGo();
      void deactivateKeepAwake('call').catch(() => undefined);
    };
  }, [inCall, c.video, c.outgoing]);
  // The microphone must be on before Android lets the service start.
  const hasMic = !!c.local;
  useEffect(() => {
    if (inCall && hasMic) keepCallAlive(c.name, c.video);
  }, [inCall, hasMic, c.name, c.video]);
  useEffect(() => {
    if (!live) return;
    callSound.connected();
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  if (c.phase === 'idle') return null;
  const answer = async () => {
    const ok = (await askMicrophone()) && (!c.video || (await askCamera()).granted);
    if (ok) return void calls.accept();
    calls.decline();
    ask({ title: 'The call could not be answered', text: `Turn on the microphone${c.video ? ' and camera' : ''} for this app in your phone's settings.`, ok: 'Open settings', run: () => Linking.openSettings() });
  };
  const text =
    c.phase === 'calling' ? 'Calling…' : c.phase === 'ringing' ? 'Ringing…' : c.phase === 'incoming' ? `${c.video ? 'Video' : 'Voice'} call` :
    c.phase === 'connecting' ? 'Connecting…' : c.phase === 'reconnecting' ? 'Reconnecting…' : c.phase === 'ended' ? c.note ?? 'Call ended' : mmss((now - (c.since ?? now)) / 1000);
  const video = c.video && live && !!c.remote;
  return (
    <View accessibilityViewIsModal testID={`call-${c.phase}`} style={[StyleSheet.absoluteFill, { zIndex: 50, elevation: 50, backgroundColor: '#0B1116' }]}>
      {video ? <VideoOf stream={c.remote!} style={StyleSheet.absoluteFill} cover /> : <LinearGradient colors={['#17323A', '#0B1116']} style={StyleSheet.absoluteFill} />}
      {/* In a browser test the sound comes from the element; on the phone the system plays it. */}
      {!video && c.remote ? <VideoOf stream={c.remote} style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} /> : null}
      <View style={{ flex: 1, paddingTop: top + 14, paddingBottom: bottom + 34, alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Ionicons name="lock-closed" size={12} color="#B9C4CB" />
          <Text style={{ color: '#B9C4CB', fontFamily: F.body, fontSize: 13 }}>End-to-end encrypted</Text>
        </View>
        <View style={[{ alignItems: 'center', gap: 8, paddingHorizontal: 24 }, video && { position: 'absolute', top: top + 42 }]}>
          {!video ? <Avatar id={c.userId} name={c.name} photo={client.store.chat(c.userId)?.photo} size={124} /> : null}
          <Text numberOfLines={2} style={{ color: '#fff', fontFamily: F.heading, fontSize: video ? 19 : 28, marginTop: video ? 0 : 14, textAlign: 'center' }}>{c.name}</Text>
          <Text accessibilityLiveRegion="polite" style={{ color: '#D3DBE0', fontFamily: F.body, fontSize: 16, textAlign: 'center' }}>{text}</Text>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: c.phase === 'incoming' ? 70 : 8, minHeight: 94 }}>
          {c.phase === 'incoming' ? (
            <>
              <Round icon="call" label="Decline" tone="#E0454A" turn onPress={() => calls.decline()} />
              <Round icon={c.video ? 'videocam' : 'call'} label="Answer" tone="#1F9D63" onPress={() => void answer()} />
            </>
          ) : c.phase === 'ended' ? null : (
            <>
              <Round icon="volume-high" label="Speaker" on={speaker} onPress={() => (callSound.speaker(!speaker), setSpeaker(!speaker))} />
              <Round icon={c.muted ? 'mic-off' : 'mic'} label={c.muted ? 'Unmute' : 'Mute'} on={c.muted} onPress={() => calls.toggleMute()} />
              {c.video ? <Round icon={c.cameraOff ? 'videocam-off' : 'videocam'} label={c.cameraOff ? 'Camera on' : 'Camera off'} on={c.cameraOff} onPress={() => calls.toggleCamera()} /> : null}
              <Round icon="call" label="Hang up" tone="#E0454A" turn onPress={() => calls.hangup()} />
            </>
          )}
        </View>
      </View>
      {c.video && c.local && !c.cameraOff && c.phase !== 'ended' ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Switch camera" onPress={() => calls.switchCamera()} style={{ position: 'absolute', right: 16, bottom: bottom + 150, width: 112, height: 160, borderRadius: 16, overflow: 'hidden', backgroundColor: '#05080B' }}>
          <VideoOf stream={c.local} style={{ width: 112, height: 160 }} mirror front cover />
          <View style={{ position: 'absolute', right: 6, bottom: 6, padding: 5, borderRadius: 14, backgroundColor: 'rgba(5,8,12,0.6)' }}><Ionicons name="camera-reverse" size={16} color="#fff" /></View>
        </Pressable>
      ) : null}
    </View>
  );
}
