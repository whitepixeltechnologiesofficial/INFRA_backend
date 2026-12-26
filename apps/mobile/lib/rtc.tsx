// Calls on the phone: camera, microphone, speaker and the video view.
import InCallManager from 'react-native-incall-manager';
import { RTCPeerConnection, RTCView, mediaDevices, type MediaStream } from 'react-native-webrtc';
import type { StyleProp, ViewStyle } from 'react-native';
import type { Peer, RtcDevice, Stream } from '@wpt/messaging';
import { startCallService, stopCallService } from '@/modules/call-service';

export const rtc: RtcDevice = {
  peer: (config) => new RTCPeerConnection(config as ConstructorParameters<typeof RTCPeerConnection>[0]) as unknown as Peer,
  media: async (want) =>
    (await mediaDevices.getUserMedia({
      audio: want.audio,
      video: want.video ? { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' } : false,
    })) as unknown as Stream,
};

export function VideoOf({ stream, style, mirror, front, cover }: { stream: Stream; style: StyleProp<ViewStyle>; mirror?: boolean; front?: boolean; cover?: boolean }) {
  return <RTCView streamURL={(stream as unknown as MediaStream).toURL()} style={style as object} mirror={!!mirror} zOrder={front ? 1 : 0} objectFit={cover ? 'cover' : 'contain'} />;
}

/** Sound path, ringing, and keeping the call alive when the app is not in front. */
export const callSound = {
  ringIncoming: () => InCallManager.startRingtone('_DEFAULT_', [0, 700, 1000, 700], 'playback', 45),
  stopIncoming: () => InCallManager.stopRingtone(),
  begin: (video: boolean, waiting: boolean) => InCallManager.start({ media: video ? 'video' : 'audio', ...(waiting ? { ringback: '_DTMF_' } : {}) }),
  connected: () => InCallManager.stopRingback(),
  end: () => InCallManager.stop(),
  speaker: (on: boolean) => InCallManager.setForceSpeakerphoneOn(on),
};
/** Android stops the microphone of an app in the background unless a call notification is showing. */
export const keepCallAlive = (name: string, video: boolean): void => startCallService(name, video);
export const letCallGo = (): void => stopCallService();
