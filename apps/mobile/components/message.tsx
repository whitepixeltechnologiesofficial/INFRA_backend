// One message in a conversation: text, picture, video, voice, file, call or notice.
import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, PanResponder, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { callText, systemText, type ChatWithMessages, type MediaInfo, type Message } from '@wpt/messaging';
import { useApp } from '@/lib/app';
import { F, StatusIcon, clock, fileSize, mmss, useColors, useTools } from './ui';

export function useFileUrl(media: Pick<MediaInfo, 'uri' | 'mime'> | undefined): string | null {
  const { files } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const uri = media?.uri;
  const mime = media?.mime ?? '';
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (uri) files.urlFor(uri, mime).then((u) => live && setUrl(u)).catch(() => undefined);
    return () => void (live = false);
  }, [uri, mime, files]);
  return url;
}

/** Addresses can be tapped, and the searched words are marked. */
function Rich({ text, q, color }: { text: string; q: string; color: string }) {
  const mark = (s: string, k: string): ReactNode => {
    const low = s.toLowerCase();
    if (!q || low.length !== s.length || !low.includes(q)) return s;
    const out: ReactNode[] = [];
    let i = 0;
    for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, i)) {
      out.push(s.slice(i, at), <Text key={`${k}${at}`} style={{ backgroundColor: '#F2C94C', color: '#111' }}>{s.slice(at, at + q.length)}</Text>);
      i = at + q.length;
    }
    return [...out, s.slice(i)];
  };
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const url = m[0].replace(/[).,!?;:'\]]+$/, '');
    parts.push(<Text key={`t${last}`}>{mark(text.slice(last, m.index), `t${last}`)}</Text>);
    parts.push(<Text key={`u${m.index}`} accessibilityRole="link" style={{ textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(url).catch(() => undefined)}>{mark(url, `u${m.index}`)}</Text>);
    last = m.index + url.length;
  }
  parts.push(<Text key={`t${last}`}>{mark(text.slice(last), `t${last}`)}</Text>);
  return <Text style={{ color, fontFamily: F.body, fontSize: 16, lineHeight: 22 }}>{parts}</Text>;
}

let stopOther: (() => void) | null = null;
function VoicePlayer({ url, total, color, soft }: { url: string; total: number; color: string; soft: string }) {
  const player = useAudioPlayer(url);
  const st = useAudioPlayerStatus(player);
  const [width, setWidth] = useState(1);
  const length = total || st.duration || 0;
  useEffect(() => {
    if (st.didJustFinish) {
      player.pause();
      void player.seekTo(0);
    }
  }, [st.didJustFinish, player]);
  const press = async () => {
    if (st.playing) return player.pause();
    stopOther?.();
    stopOther = () => player.pause();
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => undefined);
    player.play();
  };
  // Another screen or the end of this one: the player may already be gone.
  useEffect(() => () => void (stopOther = null), []);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={st.playing ? 'Pause' : 'Play voice message'} hitSlop={8} onPress={() => void press()}>
        <Ionicons name={st.playing ? 'pause-circle' : 'play-circle'} size={38} color={color} />
      </Pressable>
      <Pressable accessibilityLabel="Position" style={{ flex: 1, height: 30, justifyContent: 'center' }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} onPress={(e) => length > 0 && void player.seekTo((e.nativeEvent.locationX / width) * length)}>
        <View style={{ height: 3, borderRadius: 2, backgroundColor: soft }}>
          <View style={{ height: 3, borderRadius: 2, backgroundColor: color, width: `${length ? Math.min(100, (st.currentTime / length) * 100) : 0}%` }} />
        </View>
      </Pressable>
      <Text style={{ color, fontFamily: F.body, fontSize: 13, fontVariant: ['tabular-nums'] }}>{mmss(st.playing || st.currentTime > 0 ? st.currentTime : length)}</Text>
    </>
  );
}
function Media({ m, color, onOpen }: { m: Message; color: string; onOpen: () => void }) {
  const { client } = useApp();
  const media = m.media!;
  const url = useFileUrl(media);
  const soft = m.mine ? 'rgba(255,255,255,0.35)' : 'rgba(128,136,148,0.4)';
  const busy = media.state === 'uploading' || media.state === 'downloading';
  const load = () => void client.download(m.id);
  const gone = m.mine ? 'On the device it was sent from' : 'No longer available';
  const act = busy || media.state === 'gone' ? undefined : media.state === 'failed' && m.mine ? () => client.retry(m.id) : media.state === 'remote' || media.state === 'failed' ? load : onOpen;
  if (m.kind === 'voice') {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, width: 226, minHeight: 40 }}>
        {url ? <VoicePlayer url={url} total={media.duration ?? 0} color={color} soft={soft} /> : (
          <Pressable accessibilityRole="button" accessibilityLabel="Load voice message" onPress={act} disabled={!act} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {busy ? <ActivityIndicator color={color} /> : <Ionicons name={media.state === 'gone' ? 'mic-off' : 'arrow-down-circle'} size={34} color={color} />}
            <Text style={{ color, fontFamily: F.body, fontSize: 14 }}>{media.state === 'gone' ? gone : `Voice message, ${mmss(media.duration ?? 0)}`}</Text>
          </Pressable>
        )}
      </View>
    );
  }
  if (m.kind === 'file') {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={`File ${media.name ?? ''}`} onPress={act} disabled={!act} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, maxWidth: 250 }}>
        <View style={{ width: 42, height: 42, borderRadius: 11, backgroundColor: soft, alignItems: 'center', justifyContent: 'center' }}>
          {busy ? <ActivityIndicator color={color} /> : <Ionicons name={media.state === 'remote' ? 'arrow-down' : 'document-outline'} size={21} color={color} />}
        </View>
        <View style={{ flexShrink: 1 }}>
          <Text numberOfLines={2} style={{ color, fontFamily: F.bold, fontSize: 15 }}>{media.name ?? 'File'}</Text>
          <Text style={{ color, opacity: 0.75, fontFamily: F.body, fontSize: 13 }}>{media.state === 'gone' ? gone : media.state === 'failed' ? 'Tap to try again' : fileSize(media.size)}</Text>
        </View>
      </Pressable>
    );
  }
  const w = media.width || 4;
  const h = media.height || 3;
  const ratio = Math.max(0.6, Math.min(2.2, w / h));
  const shown = !!url && m.kind === 'image' && !busy;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={m.kind === 'video' ? 'Video' : 'Photo'} onPress={act} disabled={!act} style={{ width: ratio >= 1 ? 246 : 200, aspectRatio: ratio, borderRadius: 13, overflow: 'hidden', backgroundColor: '#1B2028' }}>
      {url && m.kind === 'image' ? <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="cover" /> : media.thumb ? <Image source={{ uri: media.thumb }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={6} /> : null}
      {shown ? null : (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(5,8,12,0.4)', alignItems: 'center', justifyContent: 'center', padding: 10, gap: 6 }]}>
          {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name={media.state === 'gone' ? 'cloud-offline-outline' : media.state === 'remote' ? 'arrow-down-circle' : media.state === 'failed' ? 'refresh-circle' : 'play-circle'} size={44} color="#fff" />}
          <Text style={{ color: '#fff', fontFamily: F.bold, fontSize: 13, textAlign: 'center' }}>{busy ? `${Math.round((media.progress ?? 0) * 100)}%` : media.state === 'gone' ? gone : media.state === 'failed' ? 'Tap to try again' : media.state === 'remote' ? fileSize(media.size) : media.duration ? mmss(media.duration) : ''}</Text>
        </View>
      )}
    </Pressable>
  );
}

export type MessageActions = { menu: (m: Message) => void; reply: (m: Message) => void; open: (m: Message) => void; jump: (id: string) => void; callBack: (video: boolean) => void };
/** Swipe a message to the right to answer it (PRD 5.7). */
function SwipeToReply({ children, onReply, off }: { children: ReactNode; onReply: () => void; off: boolean }) {
  const c = useColors();
  const x = useRef(new Animated.Value(0)).current;
  const cb = useRef(onReply);
  cb.current = onReply;
  const pan = useRef(PanResponder.create({
    onMoveShouldSetPanResponder: (_e, g) => g.dx > 14 && Math.abs(g.dy) < g.dx / 2,
    onPanResponderMove: (_e, g) => x.setValue(Math.max(0, Math.min(72, g.dx))),
    onPanResponderRelease: (_e, g) => {
      if (g.dx > 54) cb.current();
      Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 4 }).start();
    },
    onPanResponderTerminate: () => Animated.spring(x, { toValue: 0, useNativeDriver: true }).start(),
  })).current;
  if (off) return <>{children}</>;
  return (
    <View {...pan.panHandlers}>
      <Animated.View style={{ position: 'absolute', left: 4, top: 0, bottom: 0, justifyContent: 'center', opacity: x.interpolate({ inputRange: [0, 54], outputRange: [0, 1] }) }}>
        <Ionicons name="arrow-undo" size={20} color={c.accent} />
      </Animated.View>
      <Animated.View style={{ transform: [{ translateX: x }] }}>{children}</Animated.View>
    </View>
  );
}

export const MessageRow = memo(function MessageRow({ m, chat, first, day, search, flash, canReply, act }: { m: Message; chat: ChatWithMessages; first: boolean; day: string | null; search: string; flash: boolean; canReply: boolean; act: MessageActions }) {
  const c = useColors();
  const { client } = useApp();
  const { toast } = useTools();
  const nameOf = client.nameOf;
  const divider = day ? <View style={s.day}><Text style={{ color: c.textMuted, fontFamily: F.bold, fontSize: 12 }}>{day}</Text></View> : null;
  if (m.kind === 'system' && m.system) return <View>{divider}<View style={[s.notice, { backgroundColor: c.bg2 }]}><Text style={{ color: c.textDim, fontFamily: F.body, fontSize: 13, textAlign: 'center' }}>{systemText(m.system, nameOf)}</Text></View></View>;
  const color = m.mine ? '#fff' : c.text;
  const quiet = m.mine ? 'rgba(255,255,255,0.78)' : c.textMuted;
  const call = m.kind === 'call' && m.call;
  const missed = call && !m.mine && !['answered', 'elsewhere', 'declined'].includes(call.outcome);
  const pic = !m.deleted && (m.kind === 'image' || m.kind === 'video');
  const status = m.mine && !call ? m.status ?? 'sent' : null;
  // One element per row: an upside-down list turns the order of loose ones around.
  return (
    <View>
      {divider}
      <SwipeToReply off={!canReply || !!m.deleted || !!m.waiting || !!call} onReply={() => act.reply(m)}>
        <View testID="message" style={{ paddingHorizontal: 12, marginTop: first ? 10 : 3, alignItems: m.mine ? 'flex-end' : 'flex-start', backgroundColor: flash ? c.accentDim : 'transparent' }}>
          <Pressable
            onLongPress={() => act.menu(m)}
            delayLongPress={320}
            onPress={call ? () => act.callBack(call.video) : status === 'failed' ? () => (client.retry(m.id), toast('Trying again')) : undefined}
            accessibilityHint={call ? 'Calls again' : 'Hold for options'}
            style={[s.bubble, { backgroundColor: m.mine ? c.outgoingBubble : c.incomingBubble }, m.mine ? { borderBottomRightRadius: 5 } : { borderBottomLeftRadius: 5 }, pic && { padding: 4 }]}
          >
            {chat.kind === 'group' && !m.mine && first ? <Text style={{ color: c.accent, fontFamily: F.bold, fontSize: 13, marginBottom: 3, ...(pic ? { marginHorizontal: 6, marginTop: 3 } : {}) }}>{nameOf(m.senderUserId ?? '')}</Text> : null}
            {m.replyTo && !m.deleted ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Go to the answered message" onPress={() => act.jump(m.replyTo!.id)} style={[s.quote, { borderLeftColor: m.mine ? '#fff' : c.accent, backgroundColor: m.mine ? 'rgba(0,0,0,0.16)' : c.accentDim }]}>
                <Text numberOfLines={1} style={{ color, fontFamily: F.bold, fontSize: 13 }}>{nameOf(m.replyTo.senderUserId)}</Text>
                <Text numberOfLines={2} style={{ color: quiet, fontFamily: F.body, fontSize: 14 }}>{m.replyTo.preview}</Text>
              </Pressable>
            ) : null}
            {call ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name={call.video ? 'videocam' : 'call'} size={20} color={missed ? c.danger : color} />
                <Text style={{ color, fontFamily: F.body, fontSize: 16 }}>{callText(m)}</Text>
              </View>
            ) : m.deleted || m.waiting ? (
              <Text style={{ color: quiet, fontFamily: F.body, fontStyle: 'italic', fontSize: 15 }}>{m.waiting ? 'Waiting for this message. This may take a while.' : m.mine ? 'You deleted this message' : 'This message was deleted'}</Text>
            ) : m.media ? <Media m={m} color={color} onOpen={() => act.open(m)} /> : <Rich text={m.text} q={search} color={color} />}
            <View style={[s.meta, pic && { marginRight: 6, marginBottom: 3 }]}>
              <Text style={{ color: quiet, fontFamily: F.body, fontSize: 11 }}>{clock(m.at)}</Text>
              {status && !m.deleted ? <StatusIcon status={status} size={11} onColor /> : null}
            </View>
          </Pressable>
          {status === 'failed' ? <Text style={{ color: c.danger, fontFamily: F.body, fontSize: 12, marginTop: 3 }}>{m.problem ?? 'Not sent'}. Tap to try again.</Text> : null}
        </View>
      </SwipeToReply>
    </View>
  );
});
const s = StyleSheet.create({
  bubble: { maxWidth: '82%', borderRadius: 18, paddingHorizontal: 13, paddingTop: 8, paddingBottom: 6 },
  meta: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 5, marginTop: 3 },
  quote: { borderLeftWidth: 3, borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5, marginBottom: 6 },
  day: { alignSelf: 'center', marginTop: 18, marginBottom: 4 },
  notice: { alignSelf: 'center', maxWidth: '86%', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 6, marginTop: 10 },
});
