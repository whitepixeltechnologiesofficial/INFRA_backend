// Only for running the phone app in a browser during tests.
import { createElement, useEffect, useRef } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { browserRtc } from '@wpt/messaging/rtc-browser';
import type { Stream } from '@wpt/messaging';

export const rtc = browserRtc;
export function VideoOf({ stream, style, front, cover }: { stream: Stream; style: StyleProp<ViewStyle>; mirror?: boolean; front?: boolean; cover?: boolean }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    if (ref.current) ref.current.srcObject = stream as unknown as MediaStream;
  }, [stream]);
  return createElement('video', { ref, autoPlay: true, playsInline: true, muted: !!front, style: { width: '100%', height: '100%', ...(StyleSheet.flatten(style) as object), objectFit: cover ? 'cover' : 'contain' } });
}
const none = () => undefined;
export const callSound = { ringIncoming: none, stopIncoming: none, begin: none as (v: boolean, w: boolean) => void, connected: none, end: none, speaker: none as (on: boolean) => void };
export const keepCallAlive: (name: string, video: boolean) => void = none;
export const letCallGo: () => void = none;
