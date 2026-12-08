// S4-B5/S4-B6 — Web API client

export interface ContactMatch {
  phoneHash: string;
  userId: string;
  name: string;
  photo?: string;
  about?: string;
}

export interface ContactMatchResponse {
  matches: ContactMatch[];
}

export interface Conversation {
  userId: string;
  name: string;
  photo?: string;
  about?: string;
  lastMessageAt: string;
  unreadCount: number;
}

export interface ChatListResponse {
  conversations: Conversation[];
}

export interface RelayMessage {
  id: string;
  senderDeviceId: string;
  senderUserId?: string | null;
  ciphertext: string;
  messageType: string;
  sizeBytes: number;
  createdAt: string;
  expiresAt: string;
  clientMessageId: string | null;
  groupId: string | null;
}

export interface PollResponse {
  messages: RelayMessage[];
}

export interface SendMessageRequest {
  clientMessageId: string;
  messageType?: string;
  recipientUserId?: string;
  recipientDeviceId?: string;
  recipientGroupId?: string;
  ciphertext: string;
}

export interface SendMessageResponse {
  success: boolean;
  duplicate: boolean;
  count: number;
  rows: Array<{ id: string; recipientDeviceId: string; pushed: boolean }>;
  status?: {
    clientMessageId: string;
    recipientUserId: string;
    state: string;
    sentAt: string;
    deliveredAt: string | null;
    readAt: string | null;
    failedAt: string | null;
    failureReason: string | null;
    updatedAt: string;
  };
}

export interface MessageStatusEvent {
  clientMessageId: string;
  recipientUserId: string;
  state: "sent" | "delivered" | "read" | "failed";
  sentAt: string;
  deliveredAt: string | null;
  readAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  updatedAt: string;
}

export interface SyncStatusRequest {
  clientMessageIds?: string[];
  since?: string;
}

export interface SyncStatusResponse {
  statuses: MessageStatusEvent[];
  serverTime: string;
}

export async function matchContacts(
  contactHashes: string[],
  accessToken: string,
): Promise<ContactMatchResponse> {
  const res = await fetch("/api/contacts/match", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ contactHashes }),
  });
  return res.json();
}

export async function getChatList(
  accessToken: string,
): Promise<ChatListResponse> {
  const res = await fetch("/api/chats/list", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: "{}",
  });
  return res.json();
}

// S4-B5/B6 — Synced contacts (New Chat, and first-message partner lookup).
export async function getMyMatches(
  accessToken: string,
): Promise<ContactMatchResponse> {
  const res = await fetch("/api/contacts/my-matches", {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
  });
  return res.json();
}

// S4-B6 — Relay API functions
export async function sendMessage(
  accessToken: string,
  body: SendMessageRequest,
): Promise<SendMessageResponse> {
  const res = await fetch("/api/relay/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  });
  return res.json();
}

export async function pollMessages(
  accessToken: string,
  deviceId?: string,
): Promise<PollResponse> {
  const res = await fetch("/api/relay/poll", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ deviceId }),
  });
  return res.json();
}

export async function ackMessage(
  accessToken: string,
  messageId: string,
): Promise<{ success: boolean; messageId: string; deliveredAt: string; alreadyAcked?: boolean }> {
  const res = await fetch("/api/relay/ack", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ messageId }),
  });
  return res.json();
}

export async function markMessageRead(
  accessToken: string,
  senderDeviceId: string,
  clientMessageId: string,
): Promise<{ success: boolean; changed: boolean; state: string; senderPushed: boolean }> {
  const res = await fetch("/api/relay/status/read", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ senderDeviceId, clientMessageId }),
  });
  return res.json();
}

export async function syncMessageStatus(
  accessToken: string,
  body: SyncStatusRequest,
): Promise<SyncStatusResponse> {
  const res = await fetch("/api/relay/status/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  });
  return res.json();
}