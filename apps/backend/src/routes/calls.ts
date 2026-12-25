/**
 * Encrypted calls: the only thing the server adds is HOW to connect.
 *
 * Call set-up (offer, answer, hang up) travels inside the end-to-end encrypted
 * messages (/relay/send, messageType "call"). It carries the fingerprints that
 * the two phones check when they connect, so nobody in the middle, this server
 * included, can listen in. Sound and video then go directly between the phones
 * (WebRTC, DTLS-SRTP), or through our TURN relay, which only sees encrypted
 * packets.
 *
 * POST /calls/ice {} -> { iceServers: [...], relayAvailable: boolean }
 *   STUN_URLS    comma list, default Google's public STUN server
 *   TURN_URLS    comma list, e.g. turn:turn.example.in:3478?transport=udp
 *   TURN_SECRET  the coturn static-auth-secret. Passwords are made per user and end after 12 hours.
 */
import { createHmac } from "node:crypto";
import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { route } from "./helpers.js";

const router: Router = Router();
router.use(requireAuth);

const list = (v: string | undefined): string[] => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const TURN_TTL_S = 12 * 60 * 60;

export type IceServer = { urls: string[]; username?: string; credential?: string };
/** coturn "use-auth-secret": username = expiry:user, password = base64(HMAC-SHA1(secret, username)). */
export function iceServersFor(userId: string, nowS = Math.floor(Date.now() / 1000)): { iceServers: IceServer[]; relayAvailable: boolean } {
  const stun = process.env.STUN_URLS === undefined ? ["stun:stun.l.google.com:19302"] : list(process.env.STUN_URLS);
  const turn = list(process.env.TURN_URLS);
  const secret = process.env.TURN_SECRET;
  const servers: IceServer[] = stun.length > 0 ? [{ urls: stun }] : [];
  const relayAvailable = turn.length > 0 && !!secret;
  if (relayAvailable) {
    const username = `${nowS + TURN_TTL_S}:${userId}`;
    servers.push({ urls: turn, username, credential: createHmac("sha1", secret!).update(username).digest("base64") });
  }
  return { iceServers: servers, relayAvailable };
}

router.post(
  "/ice",
  rateLimit({ maxRequests: 60, windowMs: 60_000, keyFn: (req) => `ice:${req.res?.locals.auth?.sub ?? req.ip}` }),
  route("POST /calls/ice", async (_req, res) => {
    res.json(iceServersFor(res.locals.auth!.sub));
  }),
);

export default router;
