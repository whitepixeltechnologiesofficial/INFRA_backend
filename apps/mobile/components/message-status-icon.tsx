// components/message-status-icon.tsx
//
// S4-C3 — PRD §5.5 message status, drawn like the prototype:
//   failed    -> red clock
//   sent      -> green clock (sent, not delivered yet)
//   delivered -> grey circle
//   read      -> blue circle
// The Chats list uses it for the last message. S4-C6 reuses it in the conversation.

import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import type { MessageStatus } from '@/lib/chat-list';

export const STATUS_COLORS: Record<MessageStatus, string> = {
  failed: '#E4574C',
  sent: '#3FAE6B',
  delivered: '#9AA0AC',
  read: '#3E7CD6',
};

const LABELS: Record<MessageStatus, string> = {
  failed: 'Not sent',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
};

export function MessageStatusIcon({ status, size = 13 }: { status: MessageStatus; size?: number }) {
  const color = STATUS_COLORS[status];
  const isClock = status === 'failed' || status === 'sent';
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" accessibilityLabel={LABELS[status]}>
      {isClock ? (
        <>
          <Circle cx={8} cy={8} r={6.5} fill="none" stroke={color} strokeWidth={1.6} />
          <Path d="M8 4.5V8L10.5 9.5" stroke={color} strokeWidth={1.6} fill="none" strokeLinecap="round" />
        </>
      ) : (
        <Circle cx={8} cy={8} r={6.5} fill={color} />
      )}
    </Svg>
  );
}
