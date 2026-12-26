import { useEffect } from 'react';
import { router } from 'expo-router';
import { publicPost } from '@/lib/api';
import { requireLegalAccepted } from '@/lib/legal-acceptance';
import { PhoneForm } from '@/components/phone-form';

export default function PhoneEntry() {
  // PRD 1.2, 1.12: nobody gets here without accepting the terms first.
  useEffect(() => void requireLegalAccepted().then((ok) => !ok && router.replace('/legal-acceptance')), []);
  return (
    <PhoneForm
      title="What's your number?"
      text="Next, you'll send one SMS from this phone. That shows the number is yours."
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      onNumber={async (e164, shown) => {
        if (!(await requireLegalAccepted())) return router.replace('/legal-acceptance'), null;
        // On the server BEFORE the verification starts.
        await publicPost('/onboarding/accept-legal', { phoneNumber: e164 });
        router.push({ pathname: '/verify-number', params: { phoneNumber: e164, displayPhone: shown } });
        return null;
      }}
    />
  );
}
