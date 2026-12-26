// A new number for the same account: chats, groups and settings stay (PRD 5.16).
import { useState } from 'react';
import { authPost } from '@/lib/api';
import { useApp } from '@/lib/app';
import { ownNumberChanged } from '@/lib/contacts-sync';
import type { VerifyCheckResult } from '@/lib/verify-flow';
import { PhoneForm } from '@/components/phone-form';
import { goBack, useTools } from '@/components/ui';
import { VerifyNumber, type StartVerificationResult } from '@/components/verify-number';

type Success = { status: 'success'; phoneNumber: string };
export default function ChangeNumber() {
  const { account, client } = useApp();
  const { toast } = useTools();
  const [number, setNumber] = useState<{ e164: string; shown: string } | null>(null);
  if (!number) {
    return (
      <PhoneForm
        title="Your new number"
        text={`Put the SIM with the new number in this phone first. You'll send one SMS from it. Your account now uses ${account?.phoneNumber ?? 'another number'}.`}
        onBack={goBack}
        onNumber={async (e164, shown) => (e164 === account?.phoneNumber ? 'This is already your number.' : (setNumber({ e164, shown }), null))}
      />
    );
  }
  return (
    <VerifyNumber<Success>
      phoneNumber={number.e164}
      displayPhone={number.shown}
      onBack={() => setNumber(null)}
      calls={{
        start: () => authPost<StartVerificationResult>('/account/number/start', { phoneNumber: number.e164 }),
        check: (v) => authPost<Exclude<VerifyCheckResult, { status: 'success' }> | Success>('/account/number/check', v),
        done: async () => {
          ownNumberChanged();
          await client.syncAccount().catch(() => undefined);
          toast('Your number is changed');
          goBack();
        },
      }}
    />
  );
}
