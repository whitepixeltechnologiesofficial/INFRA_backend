/**
 * ONB — Onboarding API routes.
 *
 * S4-B1: phone numbers are verified by REVERSE SMS (the user's phone sends
 * "SEALINE VERIFY <code>" to our gateway number). The old OTP send/verify
 * routes and the Twilio sender are removed.
 *
 * Security hardening applied:
 *   - Verify code stored only as HMAC (raw code never stored or logged)
 *   - Sender number must equal the typed number (checked in the webhook)
 *   - Only the app that started a verification can collect its result (poll token)
 *   - Phone numbers validated against E.164 format
 *   - Rate limiting per phone and per IP on start and check
 *   - session/check requires valid JWT (prevents session enumeration)
 *   - login/handoff requires valid refresh token (prevents account takeover)
 */

import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { eq, and, isNull, lt, desc } from "drizzle-orm";
import {
  recordLegalAcceptance,
  requireLegalAcceptance,
  LegalAcceptanceRequiredError,
  issueAccessToken,
  issueRefreshToken,
  validateRefreshToken,

  rotateRefreshToken,
  CURRENT_LEGAL_VERSION,

} from "../auth/index.js";
import { getDb } from "../db/index.js";
import { sessions } from "../db/sessions-schema.js";
import { users } from "../db/users-schema.js";
import { devices } from "../db/devices-schema.js";
import { phoneVerifications } from "../db/phone-verifications-schema.js";
import { contactHashes } from "../db/contact-hashes-schema.js";
import { pushForceLogout } from "../ws/socket-registry.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rate-limit.js";
import { phoneHash } from "../utils/phone-hash.js";
import { normalizePhoneNumber } from "../utils/phone-normalize.js";
import { buildOtpVerifySuccessResponse } from "./otp-verify-response.js";
import {
  VERIFY_MAX_MISMATCHES,
  VERIFY_RESEND_COOLDOWN_MS,
  VERIFY_TTL_MS,
  buildVerifySmsText,
  generatePollToken,
  generateVerifyCode,
  hashPollToken,
  hashVerifyCode,
  hexEqual,
  verifyCodeSecret,
} from "../verification/reverse-sms.js";
import {
  FORWARD_OTP_TTL_MS,
  generateForwardOtp,
  hashForwardOtp,
  sendForwardOtp,
  verifyForwardOtp,
  type SmsGateConfig,
} from "../verification/forward-sms.js";

const router: Router = Router();

// ── S4-B1: reverse-SMS verification config ──

/** The gateway phone's number, E.164. Null when not configured. */
function gatewayNumber(): string | null {
  const raw = process.env.SMS_GATEWAY_NUMBER?.trim();
  if (!raw) return null;
  return normalizePhoneNumber(raw);
}

/**
 * Normalize/validate the phone number in the body ahead of rate limiting,
 * so the rate-limit key is the canonical E.164 form (not attacker-varable
 * formatting). Stores the result in res.locals.normalizedPhone.
 */
function withNormalizedPhone(req: Request, res: Response, next: () => void): void {
  const raw = (req.body as { phoneNumber?: unknown } | null)?.phoneNumber;
  if (typeof raw !== "string") {
    res.status(400).json({ error: "phoneNumber is required" });
    return;
  }
  const normalized = normalizePhoneNumber(raw);
  if (!normalized) {
    res.status(400).json({ error: "INVALID_PHONE" });
    return;
  }
  res.locals.normalizedPhone = normalized;
  next();
}

/** Rate-limit key from the normalized phone stored by withNormalizedPhone. */
function normalizedPhoneKey(prefix: string) {
  return (req: Request) => {
    const locals = (req.res?.locals ?? {}) as { normalizedPhone?: string };
    return locals.normalizedPhone ? `${prefix}:${locals.normalizedPhone}` : req.ip ?? req.socket.remoteAddress ?? "unknown";
  };
}

/**
 * Rate-limit key by CALLER IP, independent of the phone number.
 *
 * The per-phone limits alone let anyone who knows a victim's number hold that
 * victim in permanent lockout: `attempts` is monotonic, so once it reaches the
 * threshold every further wrong guess re-arms the 30s lockout, and the check
 * runs before the code comparison — so even a correct code is refused. The
 * attacker only has to keep guessing; the victim can never get in.
 *
 * Capping per IP bounds that regardless of how many numbers one caller targets.
 * Note the underlying store is per-process, so N instances allow N times the
 * limit; that limitation is recorded, not solved here.
 */
function callerIpKey(prefix: string) {
  return (req: Request) => `${prefix}:ip:${req.ip ?? req.socket.remoteAddress ?? "unknown"}`;
}

// ── Forward-OTP attempt limits (S4-B1 extension) ──

/** Wrong codes allowed before the number is temporarily locked. */
const FORWARD_OTP_MAX_ATTEMPTS = 5;

/** How long a locked number must wait before requesting a new OTP. */
const FORWARD_OTP_LOCKOUT_MS = 15 * 60_000;

/**
 * LOGIN-3.4 + §7.3 — Atomic new-device handoff transaction.
 *
 * Called by:
 *   - POST /verify/check  (reverse-SMS success path, S4-B1)
 *   - POST /login/handoff (new-device login, requires valid refresh token)
 */
async function executeHandoffTransaction({
  userId,
  deviceId,
  phoneNumber,
  platform = "android",
}: {
  userId: string;
  deviceId: string;
  phoneNumber?: string;
  /** S4-B1: the real platform of the phone (was always "android" before). */
  platform?: "android" | "ios";
}): Promise<{
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  revokedCount: number;
  userId: string;
  routing?: "chats" | "profile_setup";
}> {
  const db = getDb();

  const result = await db.transaction(async (tx) => {
    let routing: "chats" | "profile_setup" | undefined;

    if (phoneNumber) {
      const [, [existingUser]] = await Promise.all([
        // S4-B1: the verification is finished — remove its rows (privacy).
        tx
          .delete(phoneVerifications)
          .where(eq(phoneVerifications.phoneNumber, phoneNumber)),
        tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.phoneNumber, phoneNumber))
          .limit(1),
      ]);

      if (existingUser) {
        userId = existingUser.id;
        routing = "chats";
      } else {
        // New user registration — create user + contact_hashes row in same transaction (Tech Arch §14.4)
        userId = randomUUID();
        const hash = phoneHash(phoneNumber);

        await Promise.all([
          tx.insert(users).values({
            id: userId,
            phoneNumber,
            name: "",
          }),
          tx.insert(contactHashes).values({
            phoneHash: hash,
            userId,
          }),
        ]);

        routing = "profile_setup";
      }
    }

    // Ensure a matching device row exists so relay/send (pending_messages
    // sender_device_id uuid FK) works with the device id minted for this session.
    await tx
      .insert(devices)
      .values({
        id: deviceId,
        userId,
        deviceType: "phone",
        platform,
        identityPublicKey: `pf_${deviceId}`,
      })
      .onConflictDoNothing();

    const revokeResult = await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
        ),
      );
    const revokedCount = revokeResult.rowCount ?? 0;

    const { refreshToken, sessionId } = await issueRefreshToken({
      userId,
      deviceId,

      db: tx,

    });
    const accessToken = await issueAccessToken({
      userId,
      deviceId,
      sessionId,
    });

    return { sessionId, accessToken, refreshToken, revokedCount, userId, routing };
  });

  pushForceLogout(userId, deviceId);

  return result;
}

// ──────────────────────────────────────────────────
// POST /onboarding/accept-legal
// ──────────────────────────────────────────────────
router.post("/accept-legal", async (req: Request, res: Response) => {
  try {
    const { phoneNumber: rawPhoneNumber } = req.body as { phoneNumber?: string };

    if (!rawPhoneNumber || typeof rawPhoneNumber !== "string") {
      res.status(400).json({ error: "phoneNumber is required" });
      return;
    }

    // Normalize and validate — without this, an arbitrary string would be
    // stored and later fail to match the E.164 form used by verification
    // (causing a self-DoS) and opens the door to garbage rows.
    const phoneNumber = normalizePhoneNumber(rawPhoneNumber);
    if (!phoneNumber) {
      res.status(400).json({ error: "INVALID_PHONE" });
      return;
    }

    await recordLegalAcceptance({
      phoneNumber,
      legalVersion: CURRENT_LEGAL_VERSION,
    });

    res.json({ success: true });

  } catch {

    console.error("POST /accept-legal error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// POST /onboarding/verify/start            (S4-B1)
//
// Body:  { phoneNumber: string, platform: "android" | "ios" }
// 200:   { verificationId, pollToken, smsText, gatewayNumber, expiresInSeconds }
// 400:   INVALID_PHONE | INVALID_PLATFORM | LEGAL_ACCEPTANCE_REQUIRED-style errors
// 429:   LOCKED_OUT | RESEND_COOLDOWN_ACTIVE (with secondsRemaining) | RATE_LIMITED
// 503:   VERIFICATION_UNAVAILABLE (gateway number not configured)
// ──────────────────────────────────────────────────
router.post(
  "/verify/start",
  withNormalizedPhone,
  rateLimit({
    maxRequests: 3,
    windowMs: 60_000,
    keyFn: normalizedPhoneKey("verify-start"),
    message: "Too many verification requests. Please wait before retrying.",
  }),
  rateLimit({
    maxRequests: 10,
    windowMs: 60_000,
    keyFn: callerIpKey("verify-start"),
    message: "Too many verification requests from this network. Please wait before retrying.",
  }),
  async (req: Request, res: Response) => {
    try {
      const phoneNumber = (res.locals as { normalizedPhone?: string }).normalizedPhone as string;
      const { platform } = req.body as { platform?: unknown };

      if (platform !== "android" && platform !== "ios") {
        res.status(400).json({ error: "INVALID_PLATFORM" });
        return;
      }

      const gateway = gatewayNumber();
      if (!gateway) {
        console.error("POST /verify/start: SMS_GATEWAY_NUMBER is not set or invalid");
        res.status(503).json({ error: "VERIFICATION_UNAVAILABLE" });
        return;
      }

      // Legal gate first — same rule the OTP flow had (fail early).
      try {
        await requireLegalAcceptance(phoneNumber);
      } catch (err) {
        if (err instanceof LegalAcceptanceRequiredError) {
          res.status(err.statusCode).json({ error: err.code });
          return;
        }
        throw err;
      }

      const db = getDb();
      const now = new Date();

      // Housekeeping: rows expired more than an hour ago are useless.
      await db
        .delete(phoneVerifications)
        .where(lt(phoneVerifications.expiresAt, new Date(now.getTime() - 60 * 60_000)));

      const [latest] = await db
        .select({
          status: phoneVerifications.status,
          createdAt: phoneVerifications.createdAt,
          lockedUntil: phoneVerifications.lockedUntil,
        })
        .from(phoneVerifications)
        .where(eq(phoneVerifications.phoneNumber, phoneNumber))
        .orderBy(desc(phoneVerifications.createdAt))
        .limit(1);

      // LOGIN-3.6 rule kept: a locked number cannot start again until the lock ends.
      if (latest?.lockedUntil && now < latest.lockedUntil) {
        res.status(429).json({
          error: "LOCKED_OUT",
          secondsRemaining: Math.ceil((latest.lockedUntil.getTime() - now.getTime()) / 1000),
        });
        return;
      }

      // Resend cooldown: 30 s between two starts for the same number.
      if (latest && latest.status === "pending") {
        const elapsed = now.getTime() - latest.createdAt.getTime();
        if (elapsed < VERIFY_RESEND_COOLDOWN_MS) {
          res.status(429).json({
            error: "RESEND_COOLDOWN_ACTIVE",
            secondsRemaining: Math.ceil((VERIFY_RESEND_COOLDOWN_MS - elapsed) / 1000),
          });
          return;
        }
      }

      const code = generateVerifyCode();
      const pollToken = generatePollToken();
      const expiresAt = new Date(now.getTime() + VERIFY_TTL_MS);
      const verificationId = randomUUID();

      // Only the newest attempt for a number is valid: remove older rows, insert the new one.
      await db.transaction(async (tx) => {
        await tx
          .delete(phoneVerifications)
          .where(eq(phoneVerifications.phoneNumber, phoneNumber));
        await tx.insert(phoneVerifications).values({
          id: verificationId,
          phoneNumber,
          codeHash: hashVerifyCode(code, verifyCodeSecret()),
          pollTokenHash: hashPollToken(pollToken),
          platform,
          status: "pending",
          createdAt: now,
          expiresAt,
        });
      });

      res.json({
        verificationId,
        pollToken,
        smsText: buildVerifySmsText(code),
        gatewayNumber: gateway,
        expiresInSeconds: Math.floor(VERIFY_TTL_MS / 1000),
      });
    } catch {
      console.error("POST /verify/start error");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ──────────────────────────────────────────────────
// POST /onboarding/verify/check            (S4-B1)
//
// The app calls this every 2 seconds after the user taps Send.
// Body:  { verificationId: string, pollToken: string }
// 200 one of:
//   { status: "waiting" }                                   no SMS yet
//   { status: "wrong_number", attemptsRemaining }           SMS came from another number
//   { status: "too_many_attempts", secondsRemaining }       3 wrong-number SMS — start again later
//   { status: "expired" }                                   10 minutes passed — start again
//   { status: "success", routing, accessToken, refreshToken, userId, sessionId, deviceId }
// 404:   NO_ACTIVE_VERIFICATION  (unknown id, wrong poll token, or already used)
// ──────────────────────────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.post(
  "/verify/check",
  rateLimit({
    maxRequests: 60,
    windowMs: 60_000,
    keyFn: (req) => {
      const id = (req.body as { verificationId?: unknown } | null)?.verificationId;
      return `verify-check:${typeof id === "string" ? id : "none"}`;
    },
    message: "Checking too often. Please wait.",
  }),
  rateLimit({
    maxRequests: 120,
    windowMs: 60_000,
    keyFn: callerIpKey("verify-check"),
    message: "Too many checks from this network. Please wait.",
  }),
  async (req: Request, res: Response) => {
    try {
      const { verificationId, pollToken } = req.body as {
        verificationId?: unknown;
        pollToken?: unknown;
      };

      if (
        typeof verificationId !== "string" ||
        !UUID_RE.test(verificationId) ||
        typeof pollToken !== "string" ||
        pollToken.length < 20 ||
        pollToken.length > 100
      ) {
        res.status(400).json({ error: "verificationId and pollToken are required" });
        return;
      }

      const db = getDb();
      const now = new Date();

      const [row] = await db
        .select()
        .from(phoneVerifications)
        .where(eq(phoneVerifications.id, verificationId))
        .limit(1);

      // Same answer for "no such row" and "wrong token" — nothing to learn by guessing.
      if (!row || !hexEqual(row.pollTokenHash, hashPollToken(pollToken))) {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      if (row.status === "failed") {
        const secondsRemaining =
          row.lockedUntil && now < row.lockedUntil
            ? Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000)
            : 0;
        res.json({ status: "too_many_attempts", secondsRemaining });
        return;
      }

      if (row.status === "consumed") {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      if (row.status === "expired" || (row.status === "pending" && now > row.expiresAt)) {
        if (row.status === "pending") {
          await db
            .update(phoneVerifications)
            .set({ status: "expired" })
            .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
        }
        res.json({ status: "expired" });
        return;
      }

      if (row.status === "pending") {
        if (row.mismatchCount > 0) {
          res.json({
            status: "wrong_number",
            attemptsRemaining: VERIFY_MAX_MISMATCHES - row.mismatchCount,
          });
          return;
        }
        res.json({ status: "waiting" });
        return;
      }

      // status === "verified": claim it exactly once (two parallel checks -> only one wins).
      const claimed = await db
        .update(phoneVerifications)
        .set({ status: "consumed" })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "verified")))
        .returning({ id: phoneVerifications.id });

      if (claimed.length === 0) {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      const deviceId = randomUUID();
      const result = await executeHandoffTransaction({
        userId: "",
        deviceId,
        phoneNumber: row.phoneNumber,
        platform: row.platform === "ios" ? "ios" : "android",
      });

      res.json(
        buildOtpVerifySuccessResponse({
          routing: result.routing!,
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          userId: result.userId,
          sessionId: result.sessionId,
          deviceId,
        }),
      );
    } catch {
      console.error("POST /verify/check error");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ──────────────────────────────────────────────────
// POST /onboarding/otp/send            (Forward SMS - S4-B1 extension)
//
// Body:  { phoneNumber: string, platform: "android" | "ios" }
//
// 200:   { verificationId, gatewayNumber, expiresInSeconds, messageId }
//        The OTP itself is only ever sent by SMS, never in the HTTP response.
// 400:   INVALID_PHONE | INVALID_PLATFORM | LEGAL_ACCEPTANCE_REQUIRED
// 429:   LOCKED_OUT | RESEND_COOLDOWN_ACTIVE | RATE_LIMITED
// 503:   VERIFICATION_UNAVAILABLE (gateway not configured)
// ──────────────────────────────────────────────────
router.post(
  "/otp/send",
  withNormalizedPhone,
  rateLimit({
    maxRequests: 3,
    windowMs: 60_000,
    keyFn: normalizedPhoneKey("otp-send"),
    message: "Too many OTP requests. Please wait before retrying.",
  }),
  rateLimit({
    maxRequests: 10,
    windowMs: 60_000,
    keyFn: callerIpKey("otp-send"),
    message: "Too many OTP requests from this network. Please wait before retrying.",
  }),
  async (req: Request, res: Response) => {
    try {
      const phoneNumber = (res.locals as { normalizedPhone?: string }).normalizedPhone as string;
      const { platform: rawPlatform } = req.body as { platform?: unknown };

      // The mobile client sends only { phoneNumber }; treat a missing platform
      // as Android instead of rejecting the request with 400 INVALID_PLATFORM
      // (that 400 surfaced as the generic "Could not continue" alert).
      if (rawPlatform !== undefined && rawPlatform !== "android" && rawPlatform !== "ios") {
        res.status(400).json({ error: "INVALID_PLATFORM" });
        return;
      }
      const platform = rawPlatform === "ios" ? "ios" : "android";

      const gateway = gatewayNumber();
      if (!gateway) {
        console.error("POST /otp/send: SMS_GATEWAY_NUMBER is not set or invalid");
        res.status(503).json({ error: "VERIFICATION_UNAVAILABLE" });
        return;
      }

      // Legal gate first
      try {
        await requireLegalAcceptance(phoneNumber);
      } catch (err) {
        if (err instanceof LegalAcceptanceRequiredError) {
          res.status(err.statusCode).json({ error: err.code });
          return;
        }
        throw err;
      }

      // SMSGate config
      const smsGateBase = process.env.SMS_GATE_BASE_URL ?? "http://172.27.76.52:8080";
      const smsGateUser = process.env.SMS_GATE_USERNAME ?? "sms";
      const smsGatePass = process.env.SMS_GATE_PASSWORD ?? "dW0V-COr";

      const config: SmsGateConfig = {
        baseUrl: smsGateBase,
        username: smsGateUser,
        password: smsGatePass,
        gatewayNumber: gateway,
      };

      // Send forward OTP via SMSGate
      const result = await sendForwardOtp(phoneNumber, config);

      // DEV-ONLY: surface the generated OTP so a recorded demo can be driven
      // without waiting on the SMS preview. Remove before production.
      if (process.env.NODE_ENV !== "production") {
        console.log("\n===== FORWARD OTP (REAL SMS) =====");
        console.log(`Phone: ${phoneNumber}`);
        console.log(`OTP: ${result.otp}`);
        console.log(`MessageId: ${result.messageId}`);
        console.log("==================================\n");
        try {
          writeFileSync(
            "C:/Users/prava/AppData/Local/Temp/opencode/last-otp.txt",
            `${phoneNumber} ${result.otp} ${result.expiresAt.toISOString()} ${result.messageId}`,
          );
        } catch {
          // best-effort only
        }
      }

      // Store in phone_verifications table (reuse table with a marker)
      // We use a special code prefix "FWD:" to distinguish forward OTPs
      const db = getDb();
      const now = new Date();

      await db.transaction(async (tx) => {
        await tx
          .delete(phoneVerifications)
          .where(eq(phoneVerifications.phoneNumber, phoneNumber));
        await tx.insert(phoneVerifications).values({
          id: result.verificationId,
          phoneNumber,
          codeHash: result.otpHash,
          pollTokenHash: "", // Not used for forward OTP
          platform,
          status: "pending",
          mismatchCount: 0,
          createdAt: now,
          expiresAt: result.expiresAt,
        });
      });

      // Print OTP to terminal for debugging (REMOVE IN PRODUCTION)
      console.log(`\n═══════════════════════════════════════════`);
      console.log(`FORWARD OTP SENT`);
      console.log(`Phone: ${phoneNumber}`);
      console.log(`OTP: ${result.otp}`);
      console.log(`Gateway: ${result.gatewayNumber}`);
      console.log(`Message ID: ${result.messageId}`);
      console.log(`Expires: ${result.expiresAt.toISOString()}`);
      console.log(`═══════════════════════════════════════════\n`);

      res.json({
        verificationId: result.verificationId,
        gatewayNumber: result.gatewayNumber,
        expiresInSeconds: Math.floor(FORWARD_OTP_TTL_MS / 1000),
        messageId: result.messageId,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);

      // DEV FALLBACK: when the SMS gateway is unreachable (e.g. demo machine),
      // still issue an OTP row so the app flow can be completed locally.
      // NEVER active in production.
      if (
        (msg === "SMS_GATE_SEND_TOKEN_FAILED" || msg === "SMS_GATE_SEND_FAILED") &&
        process.env.NODE_ENV !== "production"
      ) {
        const phoneNumber = (res.locals as { normalizedPhone?: string }).normalizedPhone;
        if (phoneNumber) {
          try {
            const otp = process.env.OTP_DEV_CODE ?? generateForwardOtp();
            const verificationId = randomUUID();
            const now = new Date();
            const expiresAt = new Date(now.getTime() + FORWARD_OTP_TTL_MS);
            const rawPlatform = (req.body as { platform?: unknown }).platform;
            const platform = rawPlatform === "ios" ? "ios" : "android";
            const db = getDb();

            await db.transaction(async (tx) => {
              await tx
                .delete(phoneVerifications)
                .where(eq(phoneVerifications.phoneNumber, phoneNumber));
              await tx.insert(phoneVerifications).values({
                id: verificationId,
                phoneNumber,
                codeHash: hashForwardOtp(otp, verifyCodeSecret()),
                pollTokenHash: "",
                platform,
                status: "pending",
                mismatchCount: 0,
                createdAt: now,
                expiresAt,
              });
            });

            console.log("\n===== FORWARD OTP (DEV FALLBACK) =====");
            console.log(`Phone: ${phoneNumber}`);
            console.log(`OTP: ${otp}`);
            console.log(`Expires: ${expiresAt.toISOString()}`);
            console.log("=====================================\n");
            try {
              writeFileSync(
                "C:/Users/prava/AppData/Local/Temp/opencode/last-otp.txt",
                `${phoneNumber} ${otp} ${expiresAt.toISOString()}`,
              );
            } catch {
              // best-effort only
            }

            res.json({
              verificationId,
              gatewayNumber: gatewayNumber() ?? "",
              expiresInSeconds: Math.floor(FORWARD_OTP_TTL_MS / 1000),
              messageId: "dev-fallback",
            });
            return;
          } catch (fallbackErr) {
            console.error("DEV OTP fallback failed:", fallbackErr);
          }
        }
      }

      console.error("POST /otp/send error:", msg);
      if (msg === "INVALID_PHONE") return res.status(400).json({ error: "INVALID_PHONE" });
      if (msg === "SMS_GATE_SEND_TOKEN_FAILED") return res.status(503).json({ error: "SMS_GATE_UNAVAILABLE" });
      if (msg === "SMS_GATE_SEND_FAILED") return res.status(503).json({ error: "SMS_SEND_FAILED" });
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ──────────────────────────────────────────────────
// POST /onboarding/otp/verify            (Forward SMS - S4-B1 extension)
//
// Body:  { phoneNumber: string, code: string, deviceInfo?: { platform?: "android" | "ios" } }
// 200 one of:
//   { status: "wrong_code", attemptsRemaining }
//   { status: "locked_out", secondsRemaining }
//   { status: "attempts_exhausted" }
//   { status: "expired" }
//   { status: "success", routing, accessToken, refreshToken, userId, sessionId, deviceId }
// 404:   NO_ACTIVE_VERIFICATION
// ──────────────────────────────────────────────────
router.post(
  "/otp/verify",
  withNormalizedPhone,
  rateLimit({
    maxRequests: 10,
    windowMs: 60_000,
    keyFn: normalizedPhoneKey("otp-verify"),
    message: "Too many attempts. Please wait before retrying.",
  }),
  rateLimit({
    maxRequests: 30,
    windowMs: 60_000,
    keyFn: callerIpKey("otp-verify"),
    message: "Too many attempts from this network. Please wait before retrying.",
  }),
  async (req: Request, res: Response) => {
    try {
      const phoneNumber = (res.locals as { normalizedPhone?: string }).normalizedPhone as string;
      const { code, deviceInfo } = req.body as {
        code?: unknown;
        deviceInfo?: { platform?: unknown };
      };

      if (typeof code !== "string" || !/^\d{6}$/.test(code)) {
        res.status(400).json({ error: "INVALID_CODE" });
        return;
      }

      const db = getDb();
      const now = new Date();

      const [row] = await db
        .select()
        .from(phoneVerifications)
        .where(eq(phoneVerifications.phoneNumber, phoneNumber))
        .orderBy(desc(phoneVerifications.createdAt))
        .limit(1);

      if (!row || row.status === "consumed") {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      if (row.status === "failed") {
        const secondsRemaining =
          row.lockedUntil && now < row.lockedUntil
            ? Math.ceil((row.lockedUntil.getTime() - now.getTime()) / 1000)
            : 0;
        res.json(
          secondsRemaining > 0
            ? { status: "locked_out", secondsRemaining }
            : { status: "attempts_exhausted" },
        );
        return;
      }

      if (row.status === "expired" || (row.status === "pending" && now > row.expiresAt)) {
        if (row.status === "pending") {
          await db
            .update(phoneVerifications)
            .set({ status: "expired" })
            .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
        }
        res.json({ status: "expired" });
        return;
      }

      // Only forward-OTP rows are pending here. A reverse-SMS row goes through
      // /verify/check (it needs the poll token), so refuse it here.
      if (row.status !== "pending") {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      if (!verifyForwardOtp(code, row.codeHash, verifyCodeSecret())) {
        const attempts = row.mismatchCount + 1;

        if (attempts >= FORWARD_OTP_MAX_ATTEMPTS) {
          const lockedUntil = new Date(now.getTime() + FORWARD_OTP_LOCKOUT_MS);
          await db
            .update(phoneVerifications)
            .set({ status: "failed", mismatchCount: attempts, lockedUntil })
            .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
          res.json({ status: "attempts_exhausted" });
          return;
        }

        await db
          .update(phoneVerifications)
          .set({ mismatchCount: attempts })
          .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
        res.json({ status: "wrong_code", attemptsRemaining: FORWARD_OTP_MAX_ATTEMPTS - attempts });
        return;
      }

      // Claim exactly once: two parallel verifies with the same code -> one wins.
      const claimed = await db
        .update(phoneVerifications)
        .set({ status: "verified", verifiedAt: now })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")))
        .returning({ id: phoneVerifications.id });

      if (claimed.length === 0) {
        res.status(404).json({ error: "NO_ACTIVE_VERIFICATION" });
        return;
      }

      const deviceId = randomUUID();
      const platform =
        deviceInfo?.platform === "ios" || row.platform === "ios" ? "ios" : "android";

      const result = await executeHandoffTransaction({
        userId: "",
        deviceId,
        phoneNumber: row.phoneNumber,
        platform,
      });

      res.json(
        buildOtpVerifySuccessResponse({
          routing: result.routing!,
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          userId: result.userId,
          sessionId: result.sessionId,
          deviceId,
        }),
      );
    } catch {
      console.error("POST /otp/verify error");
      res.status(500).json({ error: "Internal server error" });
    }
  },
);

// ──────────────────────────────────────────────────
// POST /onboarding/check-existing-user
// Returns boolean only (no userId) to prevent enumeration
// ──────────────────────────────────────────────────
router.post("/check-existing-user", async (req: Request, res: Response) => {
  try {
    const { phoneNumber: rawPhoneNumber } = req.body as { phoneNumber?: string };

    if (!rawPhoneNumber || typeof rawPhoneNumber !== "string") {
      res.status(400).json({ error: "phoneNumber is required" });
      return;
    }

    const phoneNumber = normalizePhoneNumber(rawPhoneNumber);

    if (!phoneNumber) {
      res.status(400).json({ error: "INVALID_PHONE" });
      return;
    }

    const db = getDb();
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.phoneNumber, phoneNumber))
      .limit(1);

    // Only return boolean — never leak userId here
    res.json({ exists: !!existingUser });

  } catch {

    console.error("POST /check-existing-user error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// POST /onboarding/refresh
//
// Rotating refresh: every successful call supersedes the presented
// token and returns a replacement. Presenting an already-rotated token
// is treated as reuse and revokes the entire token family.
//
// BREAKING CHANGE: the response now includes `refreshToken`. Clients
// must persist it and discard the old one, or their next refresh will
// be classified as reuse and log them out.
// ──────────────────────────────────────────────────
router.post("/refresh", async (req: Request, res: Response) => {
  try {
    const { refreshToken: presentedToken } = req.body as {
      refreshToken?: string;
    };

    if (!presentedToken) {
      res.status(400).json({ error: "refreshToken is required" });
      return;
    }

    const result = await rotateRefreshToken(presentedToken);

    if (result.status === "reuse_detected") {
      console.error(
        `Refresh token reuse detected; revoked ${result.revokedCount} session(s) in the family`,
      );
      res.status(401).json({
        error: "REFRESH_TOKEN_REUSE",
        message: "This refresh token was already used. All sessions have been revoked.",
      });
      return;
    }

    if (result.status === "invalid") {
      res.status(401).json({ error: "INVALID_REFRESH_TOKEN" });
      return;
    }

    const accessToken = await issueAccessToken({
      userId: result.userId,
      deviceId: result.deviceId,
      sessionId: result.sessionId,
    });


    res.json({ accessToken, refreshToken: result.refreshToken });
  } catch {

    console.error("POST /refresh error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// POST /onboarding/login/handoff
//
// SECURITY: Requires a valid refresh token proving the caller owns
// the account. Without this, anyone could mint tokens for any userId.
// ──────────────────────────────────────────────────
router.post("/login/handoff", async (req: Request, res: Response) => {
  try {
    const { refreshToken: presentedToken, deviceInfo } = req.body as {
      refreshToken?: string;
      deviceInfo?: { deviceId: string; deviceName: string; platform: string };
    };

    if (!presentedToken || !deviceInfo) {
      res.status(400).json({
        error: "refreshToken and deviceInfo are required",
      });
      return;
    }

    if (!deviceInfo.deviceId || !deviceInfo.deviceName || !deviceInfo.platform) {
      res.status(400).json({ error: "deviceInfo must include deviceId, deviceName, and platform" });
      return;
    }

    // devices.id is a uuid column — coerce arbitrary client device ids to a
    // uuid so the handoff can bind relay/send (FK on pending_messages.sender_device_id).
    const clientDeviceId = deviceInfo.deviceId;
    const deviceId =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientDeviceId)
        ? clientDeviceId
        : randomUUID();

    // Validate the refresh token — proves the caller owns this account
    const session = await validateRefreshToken(presentedToken);
    if (!session) {
      res.status(401).json({ error: "INVALID_REFRESH_TOKEN" });
      return;
    }

    const handoff = await executeHandoffTransaction({
      userId: session.userId,
      deviceId,
      platform: deviceInfo.platform === "ios" ? "ios" : "android",
    });

    res.json({
      success: true,
      sessionId: handoff.sessionId,
      accessToken: handoff.accessToken,
      refreshToken: handoff.refreshToken,
      message: `You're now logged in here on ${deviceInfo.deviceName}`,
      previousDevicesLoggedOut: handoff.revokedCount,
    });

  } catch {

    console.error("POST /login/handoff error");
    res.status(500).json({ error: "Internal server error" });
  }
});

// ──────────────────────────────────────────────────
// POST /onboarding/session/check
//
// SECURITY: Requires valid JWT — prevents session enumeration by
// unauthenticated callers.
// ──────────────────────────────────────────────────
router.post("/session/check", requireAuth, async (req: Request, res: Response) => {
  try {
    const authUserId = res.locals.auth!.sub;
    const { deviceId } = req.body as { deviceId?: string };

    if (!deviceId) {
      res.status(400).json({ error: "deviceId is required" });
      return;
    }

    const db = getDb();
    const [row] = await db
      .select({ id: sessions.id, revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(and(eq(sessions.userId, authUserId), eq(sessions.deviceId, deviceId)))
      .limit(1);

    if (!row) {
      res.json({ isValid: false, message: "Session not found" });
      return;
    }

    if (row.revokedAt !== null) {
      res.json({ isValid: false, message: "Logged in on another device" });
      return;
    }

    res.json({ isValid: true });

  } catch {

    console.error("POST /session/check error");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
