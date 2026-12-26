// "Verify your number" by SMS from this phone (reverse SMS): for signing up and
// for changing the number.
//
// 1. The server gives a text and our gateway's number.
// 2. "Send SMS" opens the phone's Messages app with the text filled in. The
//    person taps Send there. The app cannot and does not send it itself.
// 3. The app asks the server every 2 seconds until our gateway got the SMS
//    from exactly this number.

import {
  VERIFY_MAX_POLL_FAILURES,
  VERIFY_POLL_MS,
  formatClock,
  shouldPoll,
  stateAfterComposer,
  stateFromCheck,
  stateFromStartError,
  type VerifyCheckResult,
  type VerifyScreenState,
} from '@/lib/verify-flow';
import { Ionicons } from '@expo/vector-icons';
import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile';
import { LinearGradient } from 'expo-linear-gradient';
import * as SMS from 'expo-sms';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const C = {
  bg: '#0B0F14',
  bg2: '#15171C',
  ink: '#3FC6B8',
  inkDim: '#9AA0AC',
  accent: '#3FC6B8',
  borderSoft: '#2E323C',
  text: '#F3F3F4',
  fail: '#E5484D',
};

export type StartVerificationResult = {
  verificationId: string;
  pollToken: string;
  /** The exact SMS text to send. */
  smsText: string;
  /** Our gateway phone's number. */
  gatewayNumber: string;
  expiresInSeconds: number;
};
export type VerifyCalls<S> = {
  start: () => Promise<StartVerificationResult>;
  check: (v: { verificationId: string; pollToken: string }) => Promise<Exclude<VerifyCheckResult, { status: 'success' }> | S>;
  done: (result: S) => Promise<void>;
};

export function VerifyNumber<S extends { status: 'success' }>({ phoneNumber, displayPhone, calls, onBack }: { phoneNumber: string; displayPhone: string; calls: VerifyCalls<S>; onBack: () => void }) {
  const api = useRef(calls);
  api.current = calls;

  const [state, setState] = useState<VerifyScreenState>({ kind: 'starting' });
  const [session, setSession] = useState<StartVerificationResult | null>(null);
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [now, setNow] = useState<number>(Date.now());
  const [isOpeningSms, setIsOpeningSms] = useState(false);
  const [smsAppMissing, setSmsAppMissing] = useState(false);

  const pollFailures = useRef(0);
  const finished = useRef(false); // success handled once only

  const displayNumber = useMemo(() => {
    if (displayPhone) return displayPhone;
    const parsed = parsePhoneNumberFromString(phoneNumber);
    return parsed ? parsed.formatInternational() : phoneNumber;
  }, [phoneNumber, displayPhone]);

  // ── 1. Start (also used by "Start again") ──
  const start = useCallback(async () => {
    setState({ kind: 'starting' });
    setSession(null);
    pollFailures.current = 0;
    try {
      const result = await api.current.start();
      setSession(result);
      setExpiresAt(Date.now() + result.expiresInSeconds * 1000);
      setState({ kind: 'ready' });
    } catch (err) {
      setState(stateFromStartError(err));
    }
  }, []);

  useEffect(() => void start(), [start]);

  // ── One-second clock (expiry and wait countdowns) ──
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Count down "too many attempts" / "cooldown" seconds.
  useEffect(() => {
    if (state.kind !== 'too_many_attempts' && state.kind !== 'cooldown') return;
    if (state.secondsRemaining <= 0) return;
    const t = setTimeout(
      () => setState((s) => (s.kind === state.kind ? { ...s, secondsRemaining: Math.max(0, state.secondsRemaining - 1) } : s)),
      1000,
    );
    return () => clearTimeout(t);
  }, [state]);

  const secondsLeft = session ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : 0;

  // ── 3. Poll every 2 s while waiting ──
  useEffect(() => {
    if (!session || !shouldPoll(state)) return;
    let cancelled = false;

    const t = setTimeout(async () => {
      try {
        const result = await api.current.check({
          verificationId: session.verificationId,
          pollToken: session.pollToken,
        });
        if (cancelled) return;
        pollFailures.current = 0;
        if (result.status === 'success') {
          if (finished.current) return;
          finished.current = true;
          setState({ kind: 'success' });
          await api.current.done(result);
          return;
        }
        setState(stateFromCheck(result as VerifyCheckResult));
      } catch (err) {
        if (cancelled) return;
        const status = (err as { status?: number } | null)?.status;
        if (status === 403 || status === 409) {
          setSession(null);
          setState(stateFromStartError(err));
          return;
        }
        if (status === 404) {
          // Already used or replaced by a newer attempt: start again.
          setState({ kind: 'expired' });
          return;
        }
        pollFailures.current += 1;
        if (pollFailures.current >= VERIFY_MAX_POLL_FAILURES) {
          setState({ kind: 'error', message: 'Lost connection while checking. Tap "Check again".' });
        } else {
          // Same state again -> the effect runs again after VERIFY_POLL_MS.
          setState((s) => ({ ...s }));
        }
      }
    }, VERIFY_POLL_MS);

    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [session, state]);

  // ── 2. Open Messages with the text filled in ──
  const openSms = useCallback(async () => {
    if (!session || isOpeningSms) return;
    setIsOpeningSms(true);
    try {
      const available = await SMS.isAvailableAsync();
      if (!available) {
        // No SMS app (e.g. some tablets): show the text to send by hand and keep checking.
        setSmsAppMissing(true);
        setState({ kind: 'waiting' });
        return;
      }
      const { result } = await SMS.sendSMSAsync([session.gatewayNumber], session.smsText);
      setState(stateAfterComposer(result));
    } catch {
      setSmsAppMissing(true);
      setState({ kind: 'waiting' });
    } finally {
      setIsOpeningSms(false);
    }
  }, [session, isOpeningSms]);

  // ── Text for each state ──
  const busy = state.kind === 'starting' || state.kind === 'success';
  const canSend =
    !!session &&
    secondsLeft > 0 &&
    (state.kind === 'ready' || state.kind === 'not_sent' || state.kind === 'waiting' || state.kind === 'wrong_number');
  const needsRestart =
    state.kind === 'expired' ||
    state.kind === 'unavailable' ||
    (state.kind === 'too_many_attempts' && state.secondsRemaining <= 0) ||
    (state.kind === 'cooldown' && state.secondsRemaining <= 0) ||
    (state.kind === 'error' && !session) ||
    (!!session && secondsLeft <= 0 && state.kind !== 'success');

  let message: { text: string; tone: 'info' | 'warn' | 'fail' } | null = null;
  switch (state.kind) {
    case 'ready':
      message = { text: 'Tap "Send SMS". Your Messages app opens with the text ready. Then tap Send there.', tone: 'info' };
      break;
    case 'not_sent':
      message = { text: 'The SMS was not sent. Tap "Send SMS" and then tap Send in Messages.', tone: 'warn' };
      break;
    case 'waiting':
      message = { text: 'Waiting for your SMS to arrive… this usually takes a few seconds.', tone: 'info' };
      break;
    case 'wrong_number':
      message = {
        text: `That SMS came from a different number, not ${displayNumber}. If your phone has two SIMs, send it from the SIM with ${displayNumber}. ${state.attemptsRemaining} attempt${state.attemptsRemaining === 1 ? '' : 's'} left.`,
        tone: 'fail',
      };
      break;
    case 'too_many_attempts':
      message = {
        text:
          state.secondsRemaining > 0
            ? `Too many attempts. Try again in ${state.secondsRemaining}s.`
            : 'Too many attempts. You can start again now.',
        tone: 'fail',
      };
      break;
    case 'cooldown':
      message = {
        text: state.secondsRemaining > 0 ? `Please wait ${state.secondsRemaining}s before trying again.` : 'You can start again now.',
        tone: 'warn',
      };
      break;
    case 'expired':
      message = { text: 'This verification expired. Tap "Start again".', tone: 'fail' };
      break;
    case 'banned':
      message = { text: 'This number is banned from the service after a report. Write to us if you think this is a mistake.', tone: 'fail' };
      break;
    case 'number_cooldown':
      message = { text: `The account with this number was deleted a short time ago. You can sign up again in about ${Math.max(1, Math.ceil(state.secondsRemaining / 3600))} hours.`, tone: 'fail' };
      break;
    case 'unavailable':
      message = { text: 'Number verification is not available right now. Please try again later.', tone: 'fail' };
      break;
    case 'error':
      message = { text: state.message, tone: 'fail' };
      break;
    default:
      message = null;
  }

  return (
    <SafeAreaView style={styles.safeRoot} edges={['top']}>
      <LinearGradient colors={[C.bg2, C.bg]} start={{ x: 0.5, y: 0 }} end={{ x: 0.5, y: 0.45 }} style={styles.root}>
        <View style={styles.top}>
          <Pressable
            onPress={() => onBack()}
            style={styles.backBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Ionicons name="arrow-back" size={26} color={C.ink} />
          </Pressable>
        </View>

        <View style={styles.body}>
          <View style={styles.header}>
            <Text style={styles.title}>Verify your number</Text>
            <Text style={styles.sub}>We check your number with one SMS sent from your phone</Text>
            <View style={styles.subRow}>
              <Text style={styles.subNum}>{displayNumber}</Text>
              <Pressable onPress={() => onBack()} disabled={busy} hitSlop={8}>
                <Text style={styles.editText}>Wrong number?</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.middle}>
            {busy ? (
              <ActivityIndicator color={C.accent} />
            ) : (
              message && (
                <Text style={[styles.msg, message.tone === 'warn' && styles.msgWarn, message.tone === 'fail' && styles.msgFail]}>
                  {message.text}
                </Text>
              )
            )}

            {(state.kind === 'waiting' || state.kind === 'wrong_number') && (
              <View style={styles.waitingRow}>
                <ActivityIndicator size="small" color={C.inkDim} />
                <Text style={styles.waitingText}>Checking…</Text>
              </View>
            )}

            {session && smsAppMissing && (
              <View style={styles.manualBox}>
                <Text style={styles.manualLabel}>Send this text by SMS:</Text>
                <Text selectable style={styles.manualValue}>
                  {session.smsText}
                </Text>
                <Text style={styles.manualLabel}>To this number:</Text>
                <Text selectable style={styles.manualValue}>
                  {session.gatewayNumber}
                </Text>
              </View>
            )}

            {session && secondsLeft > 0 && state.kind !== 'success' && (
              <Text style={styles.expiry}>
                Expires in <Text style={styles.expiryTime}>{formatClock(secondsLeft)}</Text>
              </Text>
            )}
          </View>

          <View style={styles.actionSection}>
            {needsRestart ? (
              <Pressable
                style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
                onPress={() => void start()}
                accessibilityRole="button"
              >
                <Text style={styles.btnText}>Start again</Text>
              </Pressable>
            ) : state.kind === 'error' && session ? (
              <Pressable
                style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
                onPress={() => {
                  pollFailures.current = 0;
                  setState({ kind: 'waiting' });
                }}
                accessibilityRole="button"
              >
                <Text style={styles.btnText}>Check again</Text>
              </Pressable>
            ) : (
              <Pressable
                style={({ pressed }) => [
                  styles.btn,
                  (!canSend || isOpeningSms) && styles.btnDisabled,
                  pressed && canSend && styles.btnPressed,
                ]}
                disabled={!canSend || isOpeningSms}
                onPress={() => void openSms()}
                accessibilityRole="button"
              >
                <Text style={styles.btnText}>
                  {state.kind === 'waiting' || state.kind === 'wrong_number' ? 'Send SMS again' : 'Send SMS'}
                </Text>
              </Pressable>
            )}

            <Text style={styles.charges}>Standard SMS charges from your mobile operator may apply.</Text>
          </View>
        </View>
      </LinearGradient>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeRoot: { flex: 1, backgroundColor: C.bg },
  root: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingTop: 8 },
  backBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, paddingHorizontal: 24 },
  header: { marginTop: 20 },
  title: {
    color: C.text,
    fontSize: 30,
    lineHeight: 36,
    marginBottom: 12,
    fontFamily: 'Lato-Bold',
    fontWeight: '700',
  },
  sub: { color: C.inkDim, fontSize: 15, lineHeight: 21, fontFamily: 'Lato-Regular' },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  subNum: { color: C.accent, fontSize: 15, fontWeight: '600', fontFamily: 'Lato-Bold' },
  editText: { color: C.text, fontSize: 13, textDecorationLine: 'underline', fontFamily: 'Lato-Bold' },
  middle: { marginTop: 28, gap: 14 },
  msg: { color: C.text, fontSize: 14.5, lineHeight: 21, fontFamily: 'Lato-Regular' },
  msgWarn: { color: C.accent },
  msgFail: { color: C.fail },
  waitingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  waitingText: { color: C.inkDim, fontSize: 13, fontFamily: 'Lato-Regular' },
  manualBox: {
    borderWidth: 1,
    borderColor: C.borderSoft,
    borderRadius: 12,
    padding: 14,
    backgroundColor: C.bg2,
    gap: 4,
  },
  manualLabel: { color: C.inkDim, fontSize: 12.5, fontFamily: 'Lato-Regular' },
  manualValue: { color: C.text, fontSize: 16, fontWeight: '600', fontFamily: 'Lato-Bold', marginBottom: 6 },
  expiry: { color: C.inkDim, fontSize: 13.5, fontFamily: 'Lato-Regular' },
  expiryTime: { color: C.accent, fontWeight: '600', fontFamily: 'Lato-Bold' },
  actionSection: { flex: 1, justifyContent: 'flex-end', paddingBottom: 20, gap: 12 },
  btn: { backgroundColor: C.ink, borderRadius: 28, paddingVertical: 16, alignItems: 'center' },
  btnDisabled: { opacity: 0.35 },
  btnPressed: { transform: [{ scale: 0.98 }] },
  btnText: {
    color: C.bg,
    fontWeight: '700',
    fontSize: 14,
    letterSpacing: 2,
    textTransform: 'uppercase',
    fontFamily: 'Lato-Bold',
  },
  charges: { color: C.inkDim, fontSize: 12, textAlign: 'center', fontFamily: 'Lato-Regular' },
});