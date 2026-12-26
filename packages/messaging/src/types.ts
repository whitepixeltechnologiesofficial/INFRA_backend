/** The shapes both apps draw. One definition for the phone and the browser. */

/** PRD 5.5: red clock, green clock, grey circle, blue circle. */
export type MessageStatus = "failed" | "sent" | "delivered" | "read";
export type MessageKind = "text" | "image" | "video" | "voice" | "file" | "call" | "system";
export type MediaKind = "image" | "video" | "voice" | "file";

export type MediaState =
  | "local" // written here, not uploaded yet
  | "uploading"
  | "ready" // on this device (uri is set)
  | "remote" // on the server, tap to load
  | "downloading"
  | "failed" // tap to try again
  | "gone"; // no longer on the server, or only on the other device

export type MediaInfo = {
  /** Server id and key: set once uploaded. */
  id?: string;
  key?: string;
  mime: string;
  name?: string;
  /** Plain size in bytes. */
  size: number;
  width?: number;
  height?: number;
  /** Seconds (voice, video). */
  duration?: number;
  /** Tiny JPEG (data URI) shown while loading. */
  thumb?: string;
  state: MediaState;
  /** 0..1 while uploading or downloading. */
  progress?: number;
  /** Where the readable file is on THIS device. */
  uri?: string;
};

export type ReplyRef = { id: string; senderUserId: string; preview: string };

export type GroupEventKind = "created" | "added" | "removed" | "left" | "promoted" | "demoted" | "settings" | "info" | "security";
export type SystemInfo = { event: GroupEventKind; actor: string | null; target: string | null };

export type CallOutcome = "answered" | "missed" | "declined" | "busy" | "cancelled" | "failed" | "elsewhere";
export type CallInfo = { video: boolean; outcome: CallOutcome; seconds: number };

export type Message = {
  /** The same uuid on every device. */
  id: string;
  mine: boolean;
  kind: MessageKind;
  text: string;
  /** ms since 1970. */
  at: number;
  senderUserId?: string;
  senderDeviceId?: string;
  status?: MessageStatus;
  /** Mine: not accepted by the server yet (the outbox). */
  queued?: boolean;
  /** Mine: why it failed, in words for the user. */
  problem?: string;
  deliveredAt?: number;
  readAt?: number;
  /** Groups: how far each member is. */
  receipts?: Record<string, MessageStatus>;
  /** Theirs: the read receipt was sent. */
  readReported?: boolean;
  media?: MediaInfo;
  replyTo?: ReplyRef;
  deleted?: boolean;
  system?: SystemInfo;
  call?: CallInfo;
  /** Theirs: could not be read yet; asked the sender for it again. */
  waiting?: boolean;
};

export type GroupMember = { userId: string; role: "owner" | "admin" | "member"; name: string };
export type GroupInfo = {
  epoch: number;
  metadataEpoch: number;
  whoCanSend: "everyone" | "admins_only";
  members: GroupMember[];
  description: string;
  icon?: { mediaId: string; key: string; mime: string; uri?: string };
  /** Group Keys by key id; the newest is `keyId`. */
  keys: Record<string, string>;
  keyId?: string;
  /** I left or was removed: read only. */
  left?: boolean;
};

export type Chat = {
  /** The other person's user id, or the group id. */
  id: string;
  kind: "direct" | "group";
  name: string;
  photo?: string | null;
  about?: string;
  /** I compared the security code with this person, and no device was added since. */
  verified?: boolean;
  /** The other person deleted their account. */
  gone?: boolean;
  muted?: boolean;
  unread: number;
  /** ms since 1970 of the last message, or when the chat was opened. */
  updatedAt: number;
  group?: GroupInfo;
};
export type ChatWithMessages = Chat & { messages: Message[] };
export type ChatState = { chats: Record<string, ChatWithMessages> };

/** Presence of one person. null = hidden. */
export type Presence = { online: boolean | null; lastSeenAt: number | null };

export type Account = {
  userId: string;
  phoneNumber: string | null;
  name: string;
  about: string;
  photo: string | null;
  presenceVisible: boolean;
  notificationsEnabled: boolean;
  accountStatus: "active" | "warned" | "restricted" | "banned";
  devices: { id: string; type: "phone" | "web"; linkedAt: string; lastSeenAt: string | null; current: boolean }[];
  mutedUserIds: string[];
  mutedGroupIds: string[];
};

/** TAD 11.2 */
export const MEDIA_LIMITS: Record<MediaKind, number> = {
  image: 10 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  file: 20 * 1024 * 1024,
  voice: 2 * 1024 * 1024, // split by the recorder at 1 MB (TAD 11.3)
};
export const GROUP_CAP = 70;
