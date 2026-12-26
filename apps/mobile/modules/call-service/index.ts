import { requireOptionalNativeModule } from 'expo-modules-core';

// Android only (modules/call-service/android). On iPhone the "audio" background mode does this.
const native = requireOptionalNativeModule<{ start(name: string, video: boolean): void; stop(): void }>('CallService');

export function startCallService(name: string, video: boolean): void {
  try {
    native?.start(name, video);
  } catch (e) {
    console.warn('[call] no background service', e);
  }
}
export function stopCallService(): void {
  try {
    native?.stop();
  } catch {
    /* already gone */
  }
}
