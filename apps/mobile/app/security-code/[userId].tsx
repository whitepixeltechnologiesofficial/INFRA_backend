import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useApp, useChat } from '@/lib/app';
import { Btn, Screen, T, useTools } from '@/components/ui';

export default function SecurityCode() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const chat = useChat(userId);
  const { client } = useApp();
  const { fail } = useTools();
  const [code, setCode] = useState<string | null>(null);
  const [away, setAway] = useState(false);
  useEffect(() => {
    let on = true;
    client.securityCode(userId).then(
      (r) => on && setCode(r.code),
      (e: unknown) => {
        if (!on) return;
        if ((e as { code?: string }).code === 'NO_DEVICE') setAway(true);
        else fail(e);
      },
    );
    return () => {
      on = false;
    };
  }, [client, userId, fail]);
  if (!chat) return <Screen title="Security code">{null}</Screen>;
  return (
    <Screen title="Security code">
      <View style={{ alignItems: 'center', padding: 24, gap: 20 }}>
        {away ? (
          <T center>{chat.name} is logged out everywhere right now. Try again when they are back.</T>
        ) : (
          <>
            <T center>Compare these numbers with the ones on {chat.name}&apos;s screen, in person or in a call. If they are the same, nobody else can read this chat.</T>
            <View testID="security-code" style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', maxWidth: 300, rowGap: 14 }}>
              {(code?.match(/\d{5}/g) ?? []).map((g, i) => (
                <View key={i} style={{ width: 75, alignItems: 'center' }}><T bold size={19}>{g}</T></View>
              ))}
            </View>
            <T dim center size={14}>{chat.verified ? 'You compared this code. You will be told if it changes.' : 'The code changes when either of you uses a new phone or browser.'}</T>
            {code ? <Btn kind={chat.verified ? 'plain' : 'main'} title={chat.verified ? 'Remove the mark' : 'The numbers are the same'} onPress={() => void client.setVerified(userId, !chat.verified).catch(fail)} /> : null}
          </>
        )}
      </View>
    </Screen>
  );
}
