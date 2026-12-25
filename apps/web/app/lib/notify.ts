/** Sound, browser notifications and Web Push. The text never contains message content (PRD 5.12). */
import { APP_NAME } from "@wpt/shared";
import { apiPost } from "./api-client";

let audio: AudioContext | null = null;
function tone(freqs: number[], each: number, volume: number): void {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    freqs.forEach((f, i) => {
      const o = audio!.createOscillator();
      const g = audio!.createGain();
      const t = audio!.currentTime + i * each;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(volume, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + each);
      o.connect(g).connect(audio!.destination);
      o.start(t);
      o.stop(t + each);
    });
  } catch {
    /* no sound until the person clicked somewhere: a browser rule */
  }
}
export const ding = (): void => tone([660, 880], 0.12, 0.08);

let ringTimer: number | null = null;
export function ring(kind: "in" | "out" | null): void {
  if (ringTimer !== null) window.clearInterval(ringTimer);
  ringTimer = null;
  if (!kind) return;
  const play = kind === "in" ? () => tone([740, 880, 740, 880], 0.18, 0.16) : () => tone([440, 440], 0.45, 0.05);
  play();
  ringTimer = window.setInterval(play, kind === "in" ? 2000 : 3500);
}

export type NotifyState = "on" | "off" | "blocked" | "unsupported";
export function notifyState(): NotifyState {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission === "granted" ? "on" : Notification.permission === "denied" ? "blocked" : "off";
}
export function notifyInTab(body: string, chatId: string): void {
  if (document.visibilityState === "visible" || notifyState() !== "on") return;
  const n = new Notification(APP_NAME, { body, tag: chatId, icon: "/icon.svg" });
  n.onclick = () => {
    window.focus();
    window.dispatchEvent(new CustomEvent("open-chat", { detail: chatId }));
    n.close();
  };
}

const VAPID = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "";
/** Notifications also when the tab is closed. Works once the VAPID key is set. */
export async function enablePush(): Promise<void> {
  if (!VAPID || !("serviceWorker" in navigator) || !("PushManager" in window) || notifyState() !== "on") return;
  const reg = await navigator.serviceWorker.register("/sw.js");
  const key = Uint8Array.from(atob(VAPID.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  const token = btoa(JSON.stringify(sub)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await apiPost("/push/register", { token, platform: "web" });
}
export async function disablePush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await (await reg?.pushManager.getSubscription())?.unsubscribe();
  } catch {
    /* nothing to remove */
  }
}
/** Must be called from a click. */
export async function askNotifications(): Promise<NotifyState> {
  if (notifyState() === "off") await Notification.requestPermission();
  await enablePush().catch(() => undefined);
  return notifyState();
}
