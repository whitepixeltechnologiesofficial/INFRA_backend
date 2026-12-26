import { useEffect } from 'react';
import { useBlocked } from '@/lib/blocked';
import { Btn, Empty, Note, Row, Screen, useTools } from '@/components/ui';

export default function Blocked() {
  const { list, unblock, reload } = useBlocked();
  const { toast, fail } = useTools();
  useEffect(() => void reload().catch(() => undefined), [reload]);
  return (
    <Screen title="Blocked people">
      {list.length === 0 ? <Empty icon="ban-outline" title="Nobody is blocked" text="People you block can't write to you or call you." /> : (
        <>
          {list.map((b) => <Row key={b.blockedPhoneHash} icon="person-outline" label={b.name ?? 'Unknown number'} right={<Btn small kind="plain" title="Unblock" onPress={() => void unblock(b).then(() => toast('Unblocked')).catch(fail)} />} />)}
          <Note>They can&apos;t write to you or call you, and you can&apos;t write to them. They are not told.</Note>
        </>
      )}
    </Screen>
  );
}
