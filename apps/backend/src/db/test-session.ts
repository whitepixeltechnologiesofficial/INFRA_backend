/** Tests only: an access token with a real, live session row behind it (requireAuth checks the session). */
import { randomBytes, randomUUID } from "node:crypto";
import { issueAccessToken } from "../auth/jwt.js";
import { getDb } from "./index.js";
import { sessions } from "./sessions-schema.js";

export async function liveAccessToken(p: { userId: string; deviceId: string; sessionId?: string }): Promise<string> {
  const id = p.sessionId ?? randomUUID();
  await getDb().insert(sessions).values({
    id,
    userId: p.userId,
    deviceId: p.deviceId,
    tokenLookup: randomBytes(16).toString("hex"),
    refreshTokenHash: "test-only",
    refreshTokenExpiresAt: new Date(Date.now() + 86_400_000),
  });
  return issueAccessToken({ userId: p.userId, deviceId: p.deviceId, sessionId: id });
}
