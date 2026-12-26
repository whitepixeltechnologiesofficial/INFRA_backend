// Small pieces shared by all screens after login.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator, Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View,
  type StyleProp, type TextInputProps, type TextStyle, type ViewStyle,
} from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import type { ChatWithMessages, MessageStatus } from '@wpt/messaging';
import { problemText } from '@/lib/api';
import { useApp } from '@/lib/app';
import type { ThemeColors } from '@/lib/theme';
import { useThemeContext } from '@/providers/ThemeProvider';

export type IconName = keyof typeof Ionicons.glyphMap;
export const F = { heading: 'Lato-Black', body: 'Lato-Regular', bold: 'Lato-Bold' } as const;
export const useColors = (): ThemeColors => useThemeContext().colors;

export function T({ children, style, dim, bold, size = 15, lines, center }: { children: ReactNode; style?: StyleProp<TextStyle>; dim?: boolean; bold?: boolean; size?: number; lines?: number; center?: boolean }) {
  const c = useColors();
  return (
    <Text numberOfLines={lines} style={[{ color: dim ? c.textDim : c.text, fontFamily: bold ? F.bold : F.body, fontSize: size, lineHeight: Math.round(size * 1.42) }, center && { textAlign: 'center' }, style]}>
      {children}
    </Text>
  );
}

export function initials(name: string): string {
  const w = name.trim().split(/\s+/).filter(Boolean);
  if (w.length === 0) return '?';
  return (([...w[0]!][0] ?? '') + (w.length > 1 ? ([...w[w.length - 1]!][0] ?? '') : '')).toUpperCase();
}
const TINTS: [string, string][] = [['#0F9C90', '#3FC6B8'], ['#3B6FB6', '#6FA0DE'], ['#8A5A9E', '#B98CCB'], ['#A8643F', '#D59670'], ['#5B7B3A', '#8FB267'], ['#A14A63', '#D17F97'], ['#4B5A8C', '#7E8FC4'], ['#7A6A3A', '#B0A067']];
export function Avatar({ id, name, photo, size = 48, online }: { id: string; name: string; photo?: string | null | undefined; size?: number; online?: boolean }) {
  const c = useColors();
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 9973;
  const round = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View style={{ width: size, height: size }}>
      {photo && /^(data:image\/(jpeg|png|webp);base64,|file:|blob:)/.test(photo) ? (
        <Image source={{ uri: photo }} style={[round, { backgroundColor: c.bg3 }]} contentFit="cover" accessibilityIgnoresInvertColors />
      ) : (
        <LinearGradient colors={TINTS[h % TINTS.length]!} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[round, { alignItems: 'center', justifyContent: 'center' }]}>
          <Text style={{ color: '#fff', fontFamily: F.bold, fontSize: size * 0.34 }} allowFontScaling={false}>{initials(name)}</Text>
        </LinearGradient>
      )}
      {online ? <View style={{ position: 'absolute', right: 0, bottom: 0, width: size * 0.26, height: size * 0.26, borderRadius: size, backgroundColor: '#3FAE6B', borderWidth: 2, borderColor: c.bg }} /> : null}
    </View>
  );
}
/** A group's picture is encrypted and sits in this phone's own files. */
export function ChatAvatar({ chat, size, online }: { chat: ChatWithMessages; size: number; online?: boolean }) {
  const { files } = useApp();
  const [url, setUrl] = useState<string | null>(null);
  const icon = chat.group?.icon;
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (icon?.uri) files.urlFor(icon.uri, icon.mime).then((u) => live && setUrl(u)).catch(() => undefined);
    return () => void (live = false);
  }, [icon?.uri, icon?.mime, files]);
  return <Avatar id={chat.id} name={chat.name} photo={chat.kind === 'group' ? url : chat.photo} size={size} {...(online ? { online } : {})} />;
}

const STATUS: Record<MessageStatus, { color: string; label: string }> = {
  failed: { color: '#E4574C', label: 'Not sent' }, sent: { color: '#3FAE6B', label: 'Sent' }, delivered: { color: '#9AA0AC', label: 'Delivered' }, read: { color: '#3E7CD6', label: 'Read' },
};
/** PRD 5.5: red clock, green clock, grey circle, blue circle. `onColor` = on the teal bubble. */
export function StatusIcon({ status, size = 12, onColor }: { status: MessageStatus; size?: number; onColor?: boolean }) {
  const color = onColor ? { failed: '#FFB4AC', sent: '#8FF0B4', delivered: '#C9D3D8', read: '#8CC4FF' }[status] : STATUS[status].color;
  return (
    <View accessible accessibilityLabel={STATUS[status].label} testID={`status-${status}`}>
      <Svg width={size} height={size} viewBox="0 0 16 16">
        {status === 'failed' || status === 'sent' ? (
          <>
            <Circle cx="8" cy="8" r="6.5" fill="none" stroke={color} strokeWidth={1.8} />
            <Path d="M8 4.5V8L10.5 9.5" stroke={color} strokeWidth={1.8} fill="none" strokeLinecap="round" />
          </>
        ) : (
          <Circle cx="8" cy="8" r="6.5" fill={color} />
        )}
      </Svg>
    </View>
  );
}

// ── Times ──
const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
const daysAgo = (d: Date) => Math.round((midnight(new Date()) - midnight(d)) / 86_400_000);
export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
export function listTime(at: number): string {
  const d = new Date(at);
  const n = daysAgo(d);
  if (n <= 0) return clock(at);
  if (n === 1) return 'Yesterday';
  if (n < 7) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(n > 330 ? { year: '2-digit' as const } : {}) });
}
export function dayLabel(at: number): string {
  const d = new Date(at);
  const n = daysAgo(d);
  if (n <= 0) return 'Today';
  if (n === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', ...(n > 330 ? { year: 'numeric' as const } : {}) });
}
export function lastSeen(at: number): string {
  const n = daysAgo(new Date(at));
  return n <= 0 ? `Last seen today at ${clock(at)}` : n === 1 ? `Last seen yesterday at ${clock(at)}` : `Last seen ${listTime(at)}`;
}
export const mmss = (s: number): string => {
  const t = Math.max(0, Math.round(s));
  const m = Math.floor((t % 3600) / 60);
  const sec = `${t % 60}`.padStart(2, '0');
  return t >= 3600 ? `${Math.floor(t / 3600)}:${`${m}`.padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
export const fileSize = (n: number): string => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// ── Screens ──
export const goBack = (): void => (router.canGoBack() ? router.back() : router.replace('/chats'));
export function IconBtn({ name, label, onPress, color, size = 23, disabled, style }: { name: IconName; label: string; onPress: () => void; color?: string; size?: number; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} hitSlop={4} style={({ pressed }) => [{ width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1, backgroundColor: pressed ? c.bg3 : 'transparent' }, style]}>
      <Ionicons name={name} size={size} color={color ?? c.textDim} />
    </Pressable>
  );
}
export function Screen({ title, right, children, scroll = true, onBack = goBack }: { title: string; right?: ReactNode; children: ReactNode; scroll?: boolean; onBack?: () => void }) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.bg }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 56, gap: 4 }}>
        <IconBtn name="arrow-back" label="Back" onPress={onBack} color={c.text} />
        <Text accessibilityRole="header" numberOfLines={1} style={{ flex: 1, color: c.text, fontFamily: F.heading, fontSize: 20 }}>{title}</Text>
        {right}
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        {scroll ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: bottom + 24 }}>{children}</ScrollView> : children}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
export function Label({ children }: { children: ReactNode }) {
  const c = useColors();
  return <Text style={{ color: c.textMuted, fontFamily: F.bold, fontSize: 13, paddingHorizontal: 20, paddingTop: 22, paddingBottom: 8 }}>{children}</Text>;
}
export function Row({ icon, label, hint, onPress, danger, right, disabled }: { icon?: IconName; label: string; hint?: string | undefined; onPress?: (() => void) | undefined; danger?: boolean; right?: ReactNode; disabled?: boolean }) {
  const c = useColors();
  const box: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, paddingVertical: 12, minHeight: 54, opacity: disabled ? 0.5 : 1 };
  const inner = (
    <>
      {icon ? <Ionicons name={icon} size={22} color={danger ? c.danger : c.textDim} /> : null}
      <View style={{ flex: 1 }}>
        <Text style={{ color: danger ? c.danger : c.text, fontFamily: F.body, fontSize: 16 }}>{label}</Text>
        {hint ? <Text style={{ color: c.textMuted, fontFamily: F.body, fontSize: 13, marginTop: 2, lineHeight: 18 }}>{hint}</Text> : null}
      </View>
      {right ?? (onPress && !danger ? <Ionicons name="chevron-forward" size={17} color={c.textMuted} /> : null)}
    </>
  );
  // A plain row must not be a button: a screen reader could not reach the switch inside it.
  if (!onPress) return <View style={box}>{inner}</View>;
  return (
    <Pressable onPress={onPress} disabled={!!disabled} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [box, pressed && { backgroundColor: c.bg3 }]}>
      {inner}
    </Pressable>
  );
}
export function Toggle({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const c = useColors();
  return <Switch accessibilityLabel={label} value={on} onValueChange={onChange} disabled={!!disabled} trackColor={{ false: c.toggleBg, true: c.toggleActive }} thumbColor="#fff" ios_backgroundColor={c.toggleBg} />;
}
export function Btn({ title, onPress, kind = 'main', disabled, busy, icon, small }: { title: string; onPress: () => void; kind?: 'main' | 'plain' | 'danger'; disabled?: boolean; busy?: boolean; icon?: IconName; small?: boolean }) {
  const c = useColors();
  const bg = kind === 'main' ? '#0C8378' : kind === 'danger' ? c.danger : c.bg3;
  const fg = kind === 'plain' ? c.text : '#fff';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: small ? 40 : 50, paddingHorizontal: small ? 14 : 20, borderRadius: small ? 11 : 14, backgroundColor: bg, opacity: disabled ? 0.4 : pressed || busy ? 0.75 : 1 })}
    >
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={small ? 17 : 20} color={fg} /> : null}
      <Text style={{ color: fg, fontFamily: F.bold, fontSize: small ? 14 : 16 }}>{title}</Text>
    </Pressable>
  );
}
export function Field({ label, style, ...p }: TextInputProps & { label?: string }) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={{ color: c.textDim, fontFamily: F.bold, fontSize: 13 }}>{label}</Text> : null}
      <TextInput accessibilityLabel={label ?? p.placeholder} placeholderTextColor={c.textMuted} {...p} style={[{ color: c.text, fontFamily: F.body, fontSize: 16, backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.border, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 48 }, p.multiline && { minHeight: 84, textAlignVertical: 'top' }, style]} />
    </View>
  );
}
export function SearchBox(p: TextInputProps) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 14, borderRadius: 14, backgroundColor: c.searchBg }}>
      <Ionicons name="search" size={18} color={c.textMuted} />
      <TextInput accessibilityLabel={p.placeholder} placeholderTextColor={c.textMuted} autoCorrect={false} clearButtonMode="while-editing" {...p} style={{ flex: 1, minHeight: 44, color: c.text, fontFamily: F.body, fontSize: 16 }} />
    </View>
  );
}
export function Note({ children }: { children: ReactNode }) {
  return <T dim size={13} style={{ paddingHorizontal: 20, paddingVertical: 12 }}>{children}</T>;
}
export function Empty({ icon, title, text, action }: { icon: IconName; title: string; text: string; action?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 36, paddingTop: 72, gap: 10 }}>
      <Ionicons name={icon} size={40} color={c.accent} />
      <Text style={{ color: c.text, fontFamily: F.heading, fontSize: 19 }}>{title}</Text>
      <T dim center>{text}</T>
      {action ? <View style={{ marginTop: 10 }}>{action}</View> : null}
    </View>
  );
}

// ── Sheets, questions, short messages ──
type Item = { icon: IconName; label: string; danger?: boolean; run: () => void };
export type SheetItem = Item | null | false | undefined;
type Ask = { title: string; text?: string; ok: string; danger?: boolean; must?: string; run: () => Promise<unknown> | unknown };
type Tools = { toast: (t: string) => void; ask: (a: Ask) => void; sheet: (title: string, items: SheetItem[]) => void; fail: (e: unknown) => void };
const Ctx = createContext<Tools | null>(null);
export const useTools = (): Tools => useContext(Ctx)!;

export function ToolsProvider({ children }: { children: ReactNode }) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const [text, setText] = useState('');
  const fade = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [q, setQ] = useState<Ask | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<{ title: string; items: Item[] } | null>(null);
  const toast = useCallback((t: string) => {
    setText(t);
    Animated.timing(fade, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => Animated.timing(fade, { toValue: 0, duration: 200, useNativeDriver: true }).start(), 3200);
  }, [fade]);
  const tools = useMemo<Tools>(() => ({
    toast,
    ask: (a) => (setTyped(''), setQ(a)),
    sheet: (title, items) => setMenu({ title, items: items.filter((i): i is Item => !!i) }),
    fail: (e) => toast(problemText(e)),
  }), [toast]);
  const run = async () => {
    if (!q || busy) return;
    setBusy(true);
    try {
      await q.run();
    } catch (e) {
      toast(problemText(e));
    }
    setBusy(false);
    setQ((now) => (now === q ? null : now));
  };
  const blocked = !!q?.must && typed.trim().toUpperCase() !== q.must;
  return (
    <Ctx.Provider value={tools}>
      {children}
      <Modal visible={!!menu} transparent animationType="slide" onRequestClose={() => setMenu(null)} statusBarTranslucent>
        <Pressable accessibilityLabel="Close menu" style={{ flex: 1 }} onPress={() => setMenu(null)} />
        <View style={[s.sheet, { backgroundColor: c.bg2, paddingBottom: bottom + 12 }]}>
          <View style={[s.handle, { backgroundColor: c.border }]} />
          {menu?.title ? <T dim size={13} lines={1} style={{ paddingHorizontal: 20, paddingBottom: 6 }}>{menu.title}</T> : null}
          {menu?.items.map((i) => (
            <Row key={i.label} icon={i.icon} label={i.label} danger={!!i.danger} right={<View />} onPress={() => {
              setMenu(null);
              // iPhones cannot open a picker while this sheet is still closing.
              setTimeout(i.run, Platform.OS === 'ios' ? 450 : 60);
            }} />
          ))}
        </View>
      </Modal>
      <Modal visible={!!q} transparent animationType="fade" onRequestClose={() => !busy && setQ(null)} statusBarTranslucent>
        <KeyboardAvoidingView behavior="padding" style={[s.center, { backgroundColor: c.overlay }]}>
          <View accessibilityViewIsModal style={[s.dialog, { backgroundColor: c.bg2 }]}>
            <Text style={{ color: c.text, fontFamily: F.heading, fontSize: 18 }}>{q?.title}</Text>
            {q?.text ? <T dim>{q.text}</T> : null}
            {q?.must ? <Field placeholder={`Type ${q.must}`} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} autoFocus /> : null}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <View style={{ flex: 1 }}><Btn small kind="plain" title="Cancel" onPress={() => setQ(null)} disabled={busy} /></View>
              <View style={{ flex: 1 }}><Btn small kind={q?.danger ? 'danger' : 'main'} title={q?.ok ?? ''} onPress={() => void run()} busy={busy} disabled={blocked} /></View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <Animated.View pointerEvents="none" accessibilityLiveRegion="polite" style={[s.toast, { bottom: bottom + 92, opacity: fade }]}>
        <Text style={{ color: '#fff', fontFamily: F.body, fontSize: 14, textAlign: 'center' }}>{text}</Text>
      </Animated.View>
    </Ctx.Provider>
  );
}
const s = StyleSheet.create({
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8, shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 20, elevation: 24 },
  handle: { width: 38, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 12 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 26 },
  dialog: { width: '100%', maxWidth: 400, borderRadius: 20, padding: 20, gap: 12 },
  toast: { position: 'absolute', alignSelf: 'center', maxWidth: '86%', backgroundColor: '#2B313B', paddingHorizontal: 18, paddingVertical: 11, borderRadius: 22 },
});
