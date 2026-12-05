// S4-B5 — Web API client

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