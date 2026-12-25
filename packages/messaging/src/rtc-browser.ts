/** WebRTC in the browser (Web, and the phone app when it runs in a browser for tests). */
import type { Peer, RtcDevice, Stream } from "./calls.js";

export const browserRtc: RtcDevice = {
  peer: (config) => new RTCPeerConnection(config as RTCConfiguration) as unknown as Peer,
  media: (want) =>
    navigator.mediaDevices.getUserMedia({
      audio: want.audio ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : false,
      video: want.video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" } : false,
    }) as Promise<Stream>,
};
