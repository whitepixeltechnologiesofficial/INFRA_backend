// app/otp-verify.tsx
//
// OTPmethod — no typing, no SMS.
//
// 1. Confirm the SIM in this phone has the number the user typed.
// 2. POST /onboarding/otp/start -> { verificationId, challenge }.
// 3. The phone derives the 6-digit code from challenge + phone number.
// 4. POST /onboarding/otp/confirm -> backend derives the same code and logs in.
//
// The code is never displayed, typed, or sent by SMS.

import { onboardingApi, type ConfirmDeviceOtpResult } from '@/api/onboardingApi';
import { LOGIN_HERE_ALERT } from '@/lib/session-alerts';
import { deriveDeviceOtp } from '@/lib/device-otp';
import { checkSimMatches, simCheckMessage } from '@/lib/sim-check';
import { useSessionContext } from '@/providers/SessionProvider';
import { Ionicons } from '@expo/vector-icons';
import { parsePhoneNumberFromString } from 'libphonenumber-js/mobile';
import { router, useLocalSearchParams } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import * as SecureStore from 'expo-secure-store';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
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

type Stage =
  | { kind: 'sim' }
  | { kind: 'starting' }
  | { kind: 'confirming' }
  | { kind: 'success' }
  | { kind: 'error'; message: string; canRetry: boolean; smsFallback?: boolean };

type ApiLikeError = {
  status?: number;
  body?: { error?: string; secondsRemaining?: number; attemptsRemaining?: number };
};

type StartedOtp = { verificationId: string; challenge: string };

export default function OtpVerifyScreen() {
  const { refreshSession } = useSessionContext();
  const params = useLocalSearchParams<{ phoneNumber?: string; displayPhone?: string }>();
  const phoneNumber = params.phoneNumber ?? '';
  const displayPhone = useMemo(() => {
    if (params.displayPhone) return params.displayPhone;
    const parsed = parsePhoneNumberFromString(phoneNumber);
    return parsed ? parsed.formatInternational() : phoneNumber;
  }, [params.displayPhone, phoneNumber]);

  const platform: 'ios' | 'android' = Platform.OS === 'ios' ? 'ios' : 'android';

  const [stage, setStage] = useState<Stage>({ kind: 'sim' });
  const [retryAfter, setRetryAfter] = useState(0);

  const started = useRef(false);
  const running = useRef(false);
  const finished = useRef(false);
  // Reuse the same challenge when only a confirm call failed, so a retry does
  // not trip the backend's 30 s start cooldown.
  const sessionRef = useRef<StartedOtp | null>(null);
  const refreshSessionRef = useRef(refreshSession);
  refreshSessionRef.current = refreshSession;

  // Count down a server-imposed wait (lockout / resend cooldown).
  useEffect(() => {
    if (retryAfter <= 0) return;
    const t = setTimeout(() => setRetryAfter((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [retryAfter]);

  const finishLogin = useCallback(
    async (result: ConfirmDeviceOtpResult) => {
      if (finished.current) return;
      finished.current = true;

      await Promise.all([
        SecureStore.setItemAsync('userId', result.userId),
        SecureStore.setItemAsync('deviceId', result.deviceId),
        SecureStore.setItemAsync('accessToken', result.accessToken),
        SecureStore.setItemAsync('refreshToken', result.refreshToken),
        SecureStore.setItemAsync('displayPhone', displayPhone),
      ]);

      // B3: always refresh the context BEFORE routing inside the app.
      await refreshSessionRef.current();

      const continueAfterLogin = () => {
        if (result.routing === 'chats') {
          router.replace('/(tabs)');
        } else {
          router.replace({ pathname: '/profile-setup', params: { phoneNumber, displayPhone } });
        }
      };

      Alert.alert(LOGIN_HERE_ALERT.title, LOGIN_HERE_ALERT.message, [
        { text: LOGIN_HERE_ALERT.button, onPress: continueAfterLogin },
      ]);
    },
    [displayPhone, phoneNumber],
  );

  const run = useCallback(async () => {
    if (running.current || finished.current) return;
    running.current = true;
    setRetryAfter(0);

    try {
      // 1. SIM check — fail closed.
      setStage({ kind: 'sim' });
      const sim = await checkSimMatches(phoneNumber);
      if (!sim.ok) {
        setStage({
          kind: 'error',
          message: simCheckMessage(sim, displayPhone),
          // Retry only helps when the user can grant permission or insert a SIM.
          canRetry: sim.reason === 'permission_denied' || sim.reason === 'no_sim',
          smsFallback:
            sim.reason === 'unverified_client' ||
            sim.reason === 'number_unreadable' ||
            sim.reason === 'permission_denied',
        });
        return;
      }

      // 2. Backend makes the challenge (reused on a confirm-only retry).
      let session = sessionRef.current;
      if (!session) {
        setStage({ kind: 'starting' });
        const start = await onboardingApi.startDeviceOtp({ phoneNumber, platform });
        session = { verificationId: start.verificationId, challenge: start.challenge };
        sessionRef.current = session;
      }

      // 3. The phone derives its own code.
      setStage({ kind: 'confirming' });
      const otp = deriveDeviceOtp(session.challenge, phoneNumber);

      // 4. Backend compares and logs in.
      const result = await onboardingApi.confirmDeviceOtp({
        verificationId: session.verificationId,
        otp,
      });

      setStage({ kind: 'success' });
      await finishLogin(result);
    } catch (err) {
      const e = err as ApiLikeError;
      const code = e?.body?.error;
      const wait = Number(e?.body?.secondsRemaining);

      if (code === 'LEGAL_ACCEPTANCE_REQUIRED') {
        router.replace('/legal-acceptance');
        return;
      }
      if (code === 'INVALID_PHONE') {
        router.replace('/phone-entry');
        return;
      }

      if (code === 'LOCKED_OUT' || code === 'RESEND_COOLDOWN_ACTIVE') {
        // A failed row cannot be reused: the next attempt must be a fresh start.
        if (code === 'LOCKED_OUT') sessionRef.current = null;
        if (Number.isFinite(wait) && wait > 0) setRetryAfter(Math.ceil(wait));
        setStage({
          kind: 'error',
          message:
            code === 'LOCKED_OUT'
              ? 'Too many attempts. Try again shortly.'
              : 'Please wait before trying again.',
          canRetry: true,
        });
        return;
      }

      if (code === 'VERIFICATION_EXPIRED' || (e?.status === 404 && code !== undefined)) {
        sessionRef.current = null;
        setStage({ kind: 'error', message: 'This verification expired. Try again.', canRetry: true });
        return;
      }

      if (code === 'OTP_UNAVAILABLE' || e?.status === 503) {
        setStage({
          kind: 'error',
          message: 'Verification is unavailable right now. Please try again later.',
          canRetry: true,
        });
        return;
      }

      if (code === 'INVALID_OTP') {
        sessionRef.current = null;
        const left = Number(e?.body?.attemptsRemaining);
        setStage({
          kind: 'error',
          message:
            Number.isFinite(left) && left > 0
              ? `Couldn't confirm this phone. ${left} attempt${left === 1 ? '' : 's'} left.`
              : "Couldn't confirm this phone. Try again.",
          canRetry: true,
        });
        return;
      }

      setStage({
        kind: 'error',
        message: "Couldn't reach the server. Check your connection and try again.",
        canRetry: true,
      });
    } finally {
      running.current = false;
    }
  }, [displayPhone, finishLogin, phoneNumber, platform]);

  useEffect(() => {
    if (!phoneNumber) {
      router.replace('/phone-entry');
      return;
    }
    if (started.current) return;
    started.current = true;
    void run();
  }, [phoneNumber, run]);

  const retry = useCallback(() => {
    if (retryAfter > 0 || running.current) return;
    void run();
  }, [retryAfter, run]);

  const busy = stage.kind === 'sim' || stage.kind === 'starting' || stage.kind === 'confirming';

  const title =
    stage.kind === 'success'
      ? "You're in"
      : stage.kind === 'error'
        ? "Couldn't verify this phone"
        : stage.kind === 'sim'
          ? 'Checking this phone'
          : 'Signing you in';

  const subtitle =
    stage.kind === 'success'
      ? 'Opening Sealine…'
      : stage.kind === 'error'
        ? stage.message
        : stage.kind === 'sim'
          ? `Confirming the SIM in this phone matches ${displayPhone}.`
          : 'Generating your one-time code on this phone and verifying it.';

  return (
    <SafeAreaView style={styles.safeRoot} edges={['top']}>
      <LinearGradient
        colors={[C.bg2, C.bg]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 0.45 }}
        style={styles.root}
      >
        <View style={styles.top}>
          <Pressable
            onPress={() => router.replace('/phone-entry')}
            style={styles.backBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Go back"
            disabled={busy || stage.kind === 'success'}
          >
            <Ionicons name="arrow-back" size={26} color={C.ink} />
          </Pressable>
        </View>

        <View style={styles.body}>
          <View style={styles.header}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.sub}>{subtitle}</Text>
            {stage.kind !== 'error' && (
              <View style={styles.subRow}>
                <Text style={styles.subNum}>{displayPhone}</Text>
              </View>
            )}
          </View>

          <View style={styles.middle}>
            {busy || stage.kind === 'success' ? (
              <View style={styles.waitingRow}>
                <ActivityIndicator color={C.accent} />
                <Text style={styles.waitingText}>
                  {stage.kind === 'sim'
                    ? 'Reading SIM…'
                    : stage.kind === 'starting'
                      ? 'Creating your code…'
                      : stage.kind === 'confirming'
                        ? 'Verifying…'
                        : 'Done…'}
                </Text>
              </View>
            ) : null}
          </View>

          {stage.kind === 'error' && (
            <View style={styles.actionSection}>
              <Pressable
                style={({ pressed }) => [
                  styles.btn,
                  (!stage.canRetry || retryAfter > 0) && styles.btnDisabled,
                  pressed && stage.canRetry && retryAfter <= 0 && styles.btnPressed,
                ]}
                disabled={!stage.canRetry || retryAfter > 0}
                onPress={retry}
                accessibilityRole="button"
              >
                <Text style={styles.btnText}>
                  {retryAfter > 0 ? `Try again in ${retryAfter}s` : 'Try again'}
                </Text>
              </Pressable>

              {stage.smsFallback && (
                <Pressable
                  style={({ pressed }) => [styles.btn, pressed && styles.btnPressed]}
                  onPress={() =>
                    router.replace({
                      pathname: '/verify-number',
                      params: { phoneNumber, displayPhone },
                    })
                  }
                  accessibilityRole="button"
                >
                  <Text style={styles.btnText}>Verify with SMS</Text>
                </Pressable>
              )}

              <Pressable onPress={() => router.replace('/phone-entry')} hitSlop={8}>
                <Text style={styles.changeNumber}>Use a different number</Text>
              </Pressable>
            </View>
          )}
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
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  subNum: { color: C.accent, fontSize: 15, fontWeight: '600', fontFamily: 'Lato-Bold' },
  middle: { marginTop: 28, gap: 14 },
  waitingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  waitingText: { color: C.inkDim, fontSize: 13.5, fontFamily: 'Lato-Regular' },
  actionSection: { flex: 1, justifyContent: 'flex-end', paddingBottom: 24, gap: 16 },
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
  changeNumber: {
    color: C.inkDim,
    fontSize: 13.5,
    textAlign: 'center',
    textDecorationLine: 'underline',
    fontFamily: 'Lato-Bold',
  },
});
