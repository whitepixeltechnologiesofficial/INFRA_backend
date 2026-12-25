/**
 * What is INSIDE an encrypted message. The server never sees any of this.
 * Everything that arrives is checked here before it is used: the sender is
 * another person's app, which may be old, broken or hostile.
 */
import type { SenderKeyShare } from "@wpt/crypto";
import type { MediaInfo, MediaKind, ReplyRef } from "./types.js";

export type WireMedia = Omit<MediaInfo, "state" | "progress" | "uri"> & { id: string; key: string };
export type MsgEnvelope = {
  t: "msg";
  id: string;
  /** Who it was written for: a user id or a group id. Stops the relay from moving it to another chat. */
  chat: string;
  kind: "text" | MediaKind;
  text: string;
  media?: WireMedia;
  replyTo?: ReplyRef;
};
export type CallEnvelope = {
  t: "call";
  callId: string;
  a: "offer" | "answer" | "ice" | "ringing" | "hangup" | "decline" | "busy" | "taken" | "restart" | "restarted";
  video?: boolean;
  sdp?: string;
  /** JSON of RTCIceCandidateInit[] */
  ice?: string;
};
export type HistoryChat = { id: string; kind: "direct" | "group"; name: string; updatedAt: number; messages: HistoryMessage[] };
export type HistoryMessage = Omit<MsgEnvelope, "t" | "chat" | "media"> & { mine: boolean; at: number; from?: string; status?: string; /** Not read yet: the device it came from, for the read receipt. */ unread?: string; media?: Omit<WireMedia, "id" | "key"> };
export type Envelope =
  | MsgEnvelope
  | CallEnvelope
  /** Delete for everyone (PRD 10.5). */
  | { t: "del"; id: string }
  /** A copy of what I sent, for my own other device. */
  | { t: "sync"; at: number; group: boolean; env: MsgEnvelope }
  | { t: "syncdel"; id: string }
  | { t: "syncread"; chat: string; at: number }
  /** The sender's group key for messages, and the group's key for its name. */
  | { t: "skd"; share: SenderKeyShare; gk?: { id: string; key: string } }
  | { t: "gk"; id: string; key: string }
  | { t: "gkreq" }
  /** "I could not read this one, send it again." */
  | { t: "resend"; id: string; group?: string }
  | { t: "histreq" }
  | { t: "hist"; chats: HistoryChat[] }
  /** Nothing to show; only starts a fresh session. */
  | { t: "noop" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX = (n: number) => new RegExp(`^[0-9a-f]{${n}}$`);
type O = Record<string, unknown>;
const obj = (v: unknown): v is O => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const uuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const num = (v: unknown, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;

const KINDS = ["text", "image", "video", "voice", "file"];
const THUMB = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
/** No path parts, no control or text-direction characters (they can hide ".exe"). */
export function safeFileName(v: unknown): string | undefined {
  if (!str(v, 1000)) return undefined;
  // eslint-disable-next-line no-control-regex
  const clean = v.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069/\\]/g, "").trim().slice(-120);
  return clean || undefined;
}

function media(v: unknown, wire: boolean): WireMedia | null {
  if (!obj(v) || !str(v.mime, 100) || !/^[\w.+-]+\/[\w.+-]+$/.test(v.mime) || !num(v.size, 60 * 1024 * 1024)) return null;
  if (wire && (!uuid(v.id) || typeof v.key !== "string" || !HEX(64).test(v.key))) return null;
  const name = safeFileName(v.name);
  return {
    id: v.id as string,
    key: v.key as string,
    mime: v.mime,
    size: v.size,
    ...(name ? { name } : {}),
    ...(num(v.width, 20_000) ? { width: v.width } : {}),
    ...(num(v.height, 20_000) ? { height: v.height } : {}),
    ...(num(v.duration, 86_400) ? { duration: v.duration } : {}),
    ...(str(v.thumb, 60_000) && THUMB.test(v.thumb) ? { thumb: v.thumb } : {}),
  };
}
function reply(v: unknown): ReplyRef | undefined {
  return obj(v) && uuid(v.id) && uuid(v.senderUserId) && str(v.preview, 300)
    ? { id: v.id, senderUserId: v.senderUserId, preview: v.preview }
    : undefined;
}
function msg(v: O): MsgEnvelope | null {
  if (!uuid(v.id) || !uuid(v.chat) || !KINDS.includes(v.kind as string) || !str(v.text, 65_536)) return null;
  const kind = v.kind as MsgEnvelope["kind"];
  const m = kind === "text" ? null : media(v.media, true);
  if (kind !== "text" && !m) return null;
  if (kind === "text" && !v.text.trim()) return null;
  const replyTo = reply(v.replyTo);
  return { t: "msg", id: v.id, chat: v.chat, kind, text: v.text, ...(m ? { media: m } : {}), ...(replyTo ? { replyTo } : {}) };
}
function history(v: unknown): HistoryChat | null {
  if (!obj(v) || !uuid(v.id) || !str(v.name, 200) || !num(v.updatedAt, 1e14) || !Array.isArray(v.messages)) return null;
  const messages: HistoryMessage[] = [];
  for (const x of v.messages.slice(0, 500)) {
    if (!obj(x) || !uuid(x.id) || !KINDS.includes(x.kind as string) || !str(x.text, 65_536) || !num(x.at, 1e14)) continue;
    const m = x.kind === "text" ? null : media(x.media, false);
    if (x.kind !== "text" && !m) continue;
    const { id: _i, key: _k, ...rest } = m ?? ({} as WireMedia);
    const replyTo = reply(x.replyTo);
    messages.push({
      id: x.id, kind: x.kind as HistoryMessage["kind"], text: x.text, at: x.at, mine: x.mine === true,
      ...(uuid(x.from) ? { from: x.from } : {}),
      ...(["sent", "delivered", "read"].includes(x.status as string) ? { status: x.status as string } : {}),
      ...(uuid(x.unread) ? { unread: x.unread } : {}),
      ...(m ? { media: rest } : {}),
      ...(replyTo ? { replyTo } : {}),
    });
  }
  return { id: v.id, kind: v.kind === "group" ? "group" : "direct", name: v.name, updatedAt: v.updatedAt, messages };
}

const CALL_ACTIONS = ["offer", "answer", "ice", "ringing", "hangup", "decline", "busy", "taken", "restart", "restarted"];

/** Null = not something this version understands (ignored, never shown raw). */
export function parseEnvelope(json: string): Envelope | null {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (!obj(v)) return null;
  switch (v.t) {
    case "msg":
      return msg(v);
    case "del":
    case "syncdel":
      return uuid(v.id) ? { t: v.t, id: v.id } : null;
    case "sync": {
      const env = obj(v.env) ? msg(v.env) : null;
      return env && num(v.at, 1e14) ? { t: "sync", at: v.at, group: v.group === true, env } : null;
    }
    case "syncread":
      return uuid(v.chat) && num(v.at, 1e14) ? { t: "syncread", chat: v.chat, at: v.at } : null;
    case "skd": {
      const s = v.share;
      if (!obj(s) || !uuid(s.groupId) || !str(s.keyId, 16) || !str(s.chainKey, 64) || !str(s.signingKey, 64) || !num(s.iteration, 0xffffffff)) return null;
      const g = v.gk;
      return {
        t: "skd",
        share: s as unknown as SenderKeyShare,
        ...(obj(g) && typeof g.id === "string" && HEX(16).test(g.id) && typeof g.key === "string" && HEX(64).test(g.key) ? { gk: { id: g.id, key: g.key } } : {}),
      };
    }
    case "gk":
      return typeof v.id === "string" && HEX(16).test(v.id) && typeof v.key === "string" && HEX(64).test(v.key) ? { t: "gk", id: v.id, key: v.key } : null;
    case "resend":
      return uuid(v.id) ? { t: "resend", id: v.id, ...(uuid(v.group) ? { group: v.group } : {}) } : null;
    case "hist":
      return Array.isArray(v.chats) ? { t: "hist", chats: v.chats.slice(0, 200).map(history).filter((c): c is HistoryChat => !!c) } : null;
    case "gkreq":
    case "histreq":
    case "noop":
      return { t: v.t };
    case "call":
      if (!uuid(v.callId) || !CALL_ACTIONS.includes(v.a as string)) return null;
      return {
        t: "call", callId: v.callId, a: v.a as CallEnvelope["a"], video: v.video === true,
        ...(str(v.sdp, 60_000) ? { sdp: v.sdp } : {}),
        ...(str(v.ice, 60_000) ? { ice: v.ice } : {}),
      };
    default:
      return null;
  }
}
