/**
 * Encrypted 1:1 voice and video calls (WebRTC).
 *
 * Why nobody in between can listen: sound and video are encrypted from device
 * to device (DTLS-SRTP). The two devices recognise each other by certificate
 * fingerprints inside the offer and the answer, and those travel ONLY inside
 * our end-to-end encrypted messages. A server that swapped them would have to
 * break the message encryption first. A TURN relay only passes on packets it
 * cannot open.
 *
 * One call at a time. The other person's phone and browser both ring; the one
 * that answers gets the call and the other stops.
 */
import type { MessagingClient } from "./client.js";
import type { CallEnvelope } from "./envelope.js";
import type { CallOutcome } from "./types.js";

// The parts of WebRTC we use. The browser and react-native-webrtc both fit.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Track = { kind: string; enabled: boolean; stop(): void; _switchCamera?: () => void };
export type Stream = { getTracks(): any[]; getAudioTracks(): any[]; getVideoTracks(): any[] };
export type Peer = {
  connectionState: string;
  iceConnectionState: string;
  iceGatheringState: string;
  localDescription: { type: string; sdp: string } | null;
  addTrack(track: any, stream: any): unknown;
  createOffer(o?: any): Promise<any>;
  createAnswer(): Promise<any>;
  setLocalDescription(d: any): Promise<void>;
  setRemoteDescription(d: any): Promise<void>;
  addIceCandidate(c: any): Promise<void>;
  addEventListener(name: string, fn: (e: any) => void): void;
  getStats(): Promise<any>;
  close(): void;
};
export interface RtcDevice {
  peer(config: { iceServers: unknown[] }): Peer;
  media(want: { audio: boolean; video: boolean }): Promise<Stream>;
  /** Phone: earpiece / loudspeaker, keep the screen and the sound session alive. */
  session?(state: "ringing" | "active" | "ended", video: boolean): void;
}

export type CallPhase = "idle" | "calling" | "ringing" | "incoming" | "connecting" | "active" | "reconnecting" | "ended";
export type CallState = {
  phase: CallPhase;
  callId: string;
  userId: string;
  name: string;
  video: boolean;
  outgoing: boolean;
  muted: boolean;
  cameraOff: boolean;
  /** ms since 1970 when both were connected. */
  since: number | null;
  /** Shown for a moment after the call. */
  note: string | null;
  local: Stream | null;
  remote: Stream | null;
};
const IDLE: CallState = {
  phase: "idle", callId: "", userId: "", name: "", video: false, outgoing: false, muted: false, cameraOff: false, since: null, note: null, local: null, remote: null,
};

export const RING_MS = 45_000;
const GATHER_MS = 1500;
const LOST_MS = 25_000;
const STALE_OFFER_MS = 55_000;

export type CallDeps = {
  client: MessagingClient;
  rtc: RtcDevice;
  ice: () => Promise<{ iceServers: unknown[] }>;
  newId: () => string;
  now?: () => number;
  log?: (t: string) => void;
};

export class CallManager {
  private state: CallState = IDLE;
  private listeners = new Set<() => void>();
  private pc: Peer | null = null;
  /** The one device of the other person that is in this call. */
  private device: string | null = null;
  private offer: CallEnvelope | null = null;
  private pendingIce: unknown[] = [];
  private remoteSet = false;
  private outIce: unknown[] = [];
  private iceTimer: ReturnType<typeof setTimeout> | null = null;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private startedAt = 0;
  private lostTimer: ReturnType<typeof setTimeout> | null = null;
  private restarting = false;
  /** Calls that are over: late or repeated messages about them are ignored. */
  private over = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly d: CallDeps) {
    this.now = d.now ?? (() => Date.now());
  }

  get = (): CallState => this.state;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  private set(p: Partial<CallState>): void {
    this.state = { ...this.state, ...p };
    for (const l of [...this.listeners]) l();
  }
  private after(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }
  private get busy(): boolean {
    return !["idle", "ended"].includes(this.state.phase);
  }
  private send(a: CallEnvelope["a"], extra: Partial<CallEnvelope> = {}, to: string | "all" | null = this.device): Promise<unknown> {
    if (to === null) return Promise.resolve();
    const env: CallEnvelope = { t: "call", callId: this.state.callId, a, video: this.state.video, ...extra };
    return this.d.client.sendCall(this.state.userId, env, to === "all" ? undefined : to).catch((e: unknown) => {
      this.d.log?.(`call ${a}: ${(e as { code?: string }).code ?? "not sent"}`);
      if (a === "offer") throw e;
    });
  }

  // ── Starting a call ──

  async start(userId: string, video: boolean): Promise<void> {
    if (this.busy) return;
    if (!this.d.client.connected) {
      this.set({ ...IDLE, phase: "ended", userId, name: this.d.client.nameOf(userId), video, note: "No internet connection" });
      this.toIdle();
      return;
    }
    this.reset();
    this.startedAt = this.now();
    this.set({ ...IDLE, phase: "calling", callId: this.d.newId(), userId, name: this.d.client.nameOf(userId), video, outgoing: true });
    const id = this.state.callId;
    try {
      const local = await this.openMedia(video);
      if (this.state.callId !== id || !this.busy) return void local.getTracks().forEach((t) => t.stop());
      this.d.rtc.session?.("ringing", video);
      await this.makePeer(local);
      await this.pc!.setLocalDescription(await this.pc!.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: video }));
      await this.gathered();
      if (this.state.callId !== id || !this.busy) return;
      this.outIce = []; // everything so far is inside the offer
      const r = await this.send("offer", { sdp: this.pc!.localDescription!.sdp }, "all");
      if (this.state.callId !== id || !this.busy) return;
      if (r === "nobody") return this.end("missed", `${this.state.name} can't be reached right now`);
      this.after(RING_MS, () => {
        if (this.state.callId === id && ["calling", "ringing"].includes(this.state.phase)) {
          void this.send("hangup", {}, "all");
          this.end("missed", "No answer");
        }
      });
    } catch (err) {
      if (this.state.callId !== id) return;
      const e = err as { name?: string; code?: string };
      this.end("failed", this.problem(e));
    }
  }
  private problem(e: { name?: string; code?: string }): string {
    if (e.name === "NotAllowedError" || e.name === "SecurityError") return this.state.video ? "Allow the microphone and camera to call" : "Allow the microphone to call";
    if (e.name === "NotFoundError") return this.state.video ? "No camera or microphone found" : "No microphone found";
    if (e.code === "BLOCKED") return "You can't call this person";
    if (e.code === "PERSON_GONE") return "This account no longer exists";
    return "The call could not start";
  }

  // ── Answering ──

  async accept(): Promise<void> {
    if (this.state.phase !== "incoming" || !this.offer?.sdp) return;
    const id = this.state.callId;
    const { sdp } = this.offer;
    this.set({ phase: "connecting" });
    void this.d.client.sendCall(this.d.client.selfId, { t: "call", callId: id, a: "taken" }).catch(() => undefined); // my other device stops ringing
    try {
      const local = await this.openMedia(this.state.video);
      if (this.state.callId !== id || !this.busy) return void local.getTracks().forEach((t) => t.stop());
      this.d.rtc.session?.("active", this.state.video);
      await this.makePeer(local);
      await this.pc!.setRemoteDescription({ type: "offer", sdp });
      await this.remoteReady();
      await this.pc!.setLocalDescription(await this.pc!.createAnswer());
      await this.gathered();
      if (this.state.callId !== id || !this.busy) return;
      this.outIce = [];
      await this.send("answer", { sdp: this.pc!.localDescription!.sdp });
      this.watchConnecting(id);
    } catch (err) {
      if (this.state.callId !== id) return;
      void this.send("hangup");
      this.end("failed", this.problem(err as { name?: string }));
    }
  }
  decline(): void {
    if (this.state.phase !== "incoming") return;
    void this.send("decline");
    void this.d.client.sendCall(this.d.client.selfId, { t: "call", callId: this.state.callId, a: "taken" }).catch(() => undefined);
    this.end("declined", null);
  }
  hangup(): void {
    if (this.state.phase === "incoming") return this.decline();
    if (!this.busy) return;
    const talking = this.state.since !== null;
    void this.send("hangup", {}, this.device ?? "all");
    this.end(talking ? "answered" : "cancelled", null);
  }
  toggleMute(): void {
    const muted = !this.state.muted;
    this.state.local?.getAudioTracks().forEach((t: Track) => (t.enabled = !muted));
    this.set({ muted });
  }
  toggleCamera(): void {
    if (!this.state.video) return;
    const cameraOff = !this.state.cameraOff;
    this.state.local?.getVideoTracks().forEach((t: Track) => (t.enabled = !cameraOff));
    this.set({ cameraOff });
  }
  /** Phone: front / back camera. */
  switchCamera(): void {
    this.state.local?.getVideoTracks().forEach((t: Track) => t._switchCamera?.());
  }

  // ── Messages about calls (from MessagingClient.onCall) ──

  onMessage(from: { userId: string; deviceId: string }, env: CallEnvelope, sentAt: number): void {
    const self = from.userId === this.d.client.selfId;
    if (env.a === "offer") {
      if (!self) this.onOffer(from, env, sentAt);
      return;
    }
    if (self) {
      // My other device answered or declined.
      if (env.a === "taken") {
        this.over.add(env.callId);
        if (this.state.callId === env.callId && this.state.phase === "incoming") this.end("elsewhere", null);
      }
      return;
    }
    if (env.a === "hangup" && this.state.callId !== env.callId) {
      this.over.add(env.callId); // gave up before the offer was even shown
      return;
    }
    if (this.state.callId !== env.callId || this.state.userId !== from.userId || !this.busy) return;
    // Once somebody answered, only that device counts.
    if (this.device && from.deviceId !== this.device && env.a !== "ringing") return;
    switch (env.a) {
      case "ringing":
        if (this.state.phase === "calling") this.set({ phase: "ringing" });
        return;
      case "answer":
        if (this.state.outgoing && !this.device && env.sdp) void this.onAnswer(from.deviceId, env.sdp);
        return;
      case "ice":
        this.addIce(env.ice);
        return;
      case "decline":
        void this.send("hangup", {}, "all"); // the other device stops ringing too
        return this.end("declined", "Declined");
      case "busy":
        if (!this.device) this.end("busy", `${this.state.name} is on another call`);
        return;
      case "hangup":
        if (this.state.phase === "incoming") return this.end("missed", null);
        return this.end(this.state.since ? "answered" : "missed", "Call ended");
      case "taken":
        if (this.state.phase === "incoming") this.end("elsewhere", null);
        return;
      case "restart":
        if (env.sdp) void this.onRestart(env.sdp);
        return;
      case "restarted":
        if (env.sdp) void this.onRestarted(env.sdp);
        return;
    }
  }

  private onOffer(from: { userId: string; deviceId: string }, env: CallEnvelope, sentAt: number): void {
    if (!env.sdp || this.over.has(env.callId) || this.state.callId === env.callId) return;
    if (this.now() - sentAt > STALE_OFFER_MS) {
      this.over.add(env.callId);
      this.d.client.logCall(from.userId, env.callId, false, { video: !!env.video, outcome: "missed", seconds: 0 }, sentAt);
      return;
    }
    if (this.busy) {
      const crossed = this.state.outgoing && this.state.userId === from.userId && ["calling", "ringing"].includes(this.state.phase);
      if (!crossed) {
        this.over.add(env.callId);
        void this.d.client.sendCall(from.userId, { t: "call", callId: env.callId, a: "busy" }, from.deviceId).catch(() => undefined);
        this.d.client.logCall(from.userId, env.callId, false, { video: !!env.video, outcome: "missed", seconds: 0 }, sentAt);
        return;
      }
      // We called each other at the same moment. Both sides keep the call with the smaller id.
      if (this.state.callId < env.callId) return;
      const video = this.state.video;
      this.over.add(this.state.callId);
      this.reset();
      this.ring(from, { ...env, video: !!env.video && video }, sentAt);
      void this.accept();
      return;
    }
    this.reset();
    this.ring(from, env, sentAt);
  }
  private ring(from: { userId: string; deviceId: string }, env: CallEnvelope, sentAt: number): void {
    this.offer = env;
    this.device = from.deviceId;
    this.startedAt = sentAt;
    this.set({ ...IDLE, phase: "incoming", callId: env.callId, userId: from.userId, name: this.d.client.nameOf(from.userId), video: !!env.video });
    this.d.rtc.session?.("ringing", !!env.video);
    void this.send("ringing");
    const id = env.callId;
    this.after(RING_MS + 5000, () => {
      if (this.state.callId === id && this.state.phase === "incoming") this.end("missed", null);
    });
  }
  private async onAnswer(device: string, sdp: string): Promise<void> {
    const id = this.state.callId;
    this.device = device;
    this.set({ phase: "connecting" });
    this.d.rtc.session?.("active", this.state.video);
    try {
      // Their other device stops ringing.
      void this.send("taken", {}, "all");
      await this.pc!.setRemoteDescription({ type: "answer", sdp });
      await this.remoteReady();
      this.flushIce();
      this.watchConnecting(id);
    } catch {
      if (this.state.callId !== id) return;
      void this.send("hangup");
      this.end("failed", "The call could not connect");
    }
  }
  private watchConnecting(id: string): void {
    this.after(LOST_MS, () => {
      if (this.state.callId === id && this.state.phase === "connecting") {
        void this.send("hangup");
        this.end("failed", "The call could not connect");
      }
    });
  }

  // ── Connection ──

  private async openMedia(video: boolean): Promise<Stream> {
    const local = await this.d.rtc.media({ audio: true, video });
    this.set({ local });
    return local;
  }
  private async makePeer(local: Stream): Promise<void> {
    const { iceServers } = await this.d.ice();
    const pc = this.d.rtc.peer({ iceServers });
    this.pc = pc;
    for (const t of local.getTracks()) pc.addTrack(t, local);
    pc.addEventListener("track", (e: { streams?: Stream[] }) => {
      if (this.pc === pc && e.streams?.[0]) this.set({ remote: e.streams[0] });
    });
    pc.addEventListener("icecandidate", (e: { candidate: { toJSON?: () => unknown } | null }) => {
      if (this.pc !== pc || !e.candidate) return;
      this.outIce.push(e.candidate.toJSON ? e.candidate.toJSON() : e.candidate);
      if (this.device && this.remoteSet) this.flushIceSoon();
    });
    const changed = () => {
      if (this.pc !== pc || !this.busy) return;
      const s = pc.connectionState || pc.iceConnectionState;
      if (s === "connected" || s === "completed") {
        if (this.lostTimer) clearTimeout(this.lostTimer);
        this.lostTimer = null;
        this.restarting = false;
        this.set({ phase: "active", since: this.state.since ?? this.now() });
      } else if ((s === "disconnected" || s === "failed") && this.state.since) {
        this.lost();
      } else if (s === "failed") {
        void this.send("hangup");
        this.end("failed", "The call could not connect");
      }
    };
    pc.addEventListener("connectionstatechange", changed);
    pc.addEventListener("iceconnectionstatechange", changed);
  }
  /** Wait for most network candidates, so the call connects without extra messages. */
  private gathered(): Promise<void> {
    const pc = this.pc!;
    return new Promise((done) => {
      if (pc.iceGatheringState === "complete") return done();
      const t = this.after(GATHER_MS, done);
      pc.addEventListener("icegatheringstatechange", () => {
        if (pc.iceGatheringState !== "complete") return;
        clearTimeout(t);
        done();
      });
    });
  }
  private async remoteReady(): Promise<void> {
    this.remoteSet = true;
    for (const c of this.pendingIce.splice(0)) await this.pc!.addIceCandidate(c).catch(() => undefined);
  }
  private addIce(json: string | undefined): void {
    try {
      const list = JSON.parse(json ?? "[]") as unknown[];
      for (const c of list.slice(0, 50)) {
        if (this.remoteSet && this.pc) void this.pc.addIceCandidate(c).catch(() => undefined);
        else this.pendingIce.push(c);
      }
    } catch {
      /* ignore */
    }
  }
  private flushIceSoon(): void {
    if (!this.iceTimer) this.iceTimer = this.after(300, () => this.flushIce());
  }
  private flushIce(): void {
    this.iceTimer = null;
    if (this.outIce.length > 0 && this.device) void this.send("ice", { ice: JSON.stringify(this.outIce.splice(0)) });
  }

  /** Wi-Fi to mobile data, a tunnel: keep the call and look for a new way (ICE restart). */
  private lost(): void {
    if (this.state.phase !== "reconnecting") this.set({ phase: "reconnecting" });
    if (!this.lostTimer) {
      this.lostTimer = this.after(LOST_MS, () => {
        void this.send("hangup");
        this.end("answered", "Connection lost");
      });
    }
    // The caller restarts; doing it on both sides at once would clash.
    if (this.state.outgoing && !this.restarting) {
      this.restarting = true;
      this.after(1000, () => void this.restart());
    }
  }
  private async restart(): Promise<void> {
    const pc = this.pc;
    if (!pc || this.state.phase !== "reconnecting") return;
    try {
      await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
      await this.gathered();
      if (this.pc === pc && this.busy) await this.send("restart", { sdp: pc.localDescription!.sdp });
    } catch {
      this.d.log?.("call restart failed");
    }
    // Not back yet (maybe we were offline while sending): try again.
    this.after(6000, () => {
      if (this.state.phase === "reconnecting") void this.restart();
    });
  }
  private async onRestart(sdp: string): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    try {
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await this.gathered();
      if (this.pc === pc && this.busy) await this.send("restarted", { sdp: pc.localDescription!.sdp });
    } catch {
      this.d.log?.("call restart failed");
    }
  }
  private async onRestarted(sdp: string): Promise<void> {
    await this.pc?.setRemoteDescription({ type: "answer", sdp }).catch(() => undefined);
  }

  // ── The end ──

  private end(outcome: CallOutcome, note: string | null): void {
    const s = this.state;
    if (!this.busy) return;
    const seconds = s.since ? (this.now() - s.since) / 1000 : 0;
    this.over.add(s.callId);
    if (this.over.size > 200) this.over.delete(this.over.values().next().value as string);
    this.reset();
    if (outcome !== "elsewhere") {
      this.d.client.logCall(s.userId, s.callId, s.outgoing, { video: s.video, outcome, seconds }, this.startedAt || this.now());
    }
    this.d.rtc.session?.("ended", s.video);
    this.set({ ...s, phase: "ended", note, local: null, remote: null, since: null });
    this.toIdle(note ? 2500 : 0);
  }
  private toIdle(ms = 2500): void {
    const id = this.state.callId;
    setTimeout(() => {
      if (this.state.phase === "ended" && this.state.callId === id) this.set(IDLE);
    }, ms);
  }
  private reset(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.iceTimer = null;
    this.lostTimer = null;
    this.restarting = false;
    this.pc?.close();
    this.pc = null;
    this.state.local?.getTracks().forEach((t: Track) => t.stop()); // microphone and camera off at once
    this.device = null;
    this.offer = null;
    this.pendingIce = [];
    this.outIce = [];
    this.remoteSet = false;
  }
  /** Logged out or the app closes. */
  dispose(): void {
    if (this.busy) this.hangup();
    this.reset();
    this.set(IDLE);
  }
}
