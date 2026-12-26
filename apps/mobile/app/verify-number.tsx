import { Platform } from 'react-native';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { publicPost } from '@/lib/api';
import { signIn } from '@/lib/app';
import type { VerifyCheckResult } from '@/lib/verify-flow';
import { VerifyNumber, type StartVerificationResult } from '@/components/verify-number';

type Success = Extract<VerifyCheckResult, { status: 'success' }>;
export default function Verify() {
  const { phoneNumber = '', displayPhone = '' } = useLocalSearchParams<{ phoneNumber: string; displayPhone?: string }>();
  if (!phoneNumber) return <Redirect href="/phone-entry" />;
  return (
    <VerifyNumber<Success>
      phoneNumber={phoneNumber}
      displayPhone={displayPhone}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/phone-entry'))}
      calls={{
        start: () => publicPost<StartVerificationResult>('/onboarding/verify/start', { phoneNumber, platform: Platform.OS === 'ios' ? 'ios' : 'android' }),
        check: (v) => publicPost<VerifyCheckResult>('/onboarding/verify/check', v),
        // Then the welcome screen sends the person to the chats, or to the profile if it is a new account.
        done: (r) => signIn({ userId: r.userId, deviceId: r.deviceId, accessToken: r.accessToken, refreshToken: r.refreshToken }),
      }}
    />
  );
}
