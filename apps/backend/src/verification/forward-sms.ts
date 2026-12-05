/**
 * S4-B1 Forward SMS — Send 6-digit OTP via SMSGate API.
 *
 * This is the forward flow: Backend generates 6-digit OTP, sends it TO the user
 * via SMSGate HTTP API. The user receives "Sealine: 123456 is your sign-in code..."
 * and enters it in the app.
 *
 * Uses the same gateway number (SMS_GATEWAY_NUMBER) but calls SMSGate's
 * /auth/token + /messages endpoints instead of waiting for a webhook.
 */

import { createHash, createHmac, randomInt } from "node:crypto";
import { normalizePhoneNumber } from "../utils/phone-normalize.js";

/** OTP length. 6 digits = 1,000,000 combinations. */
export const FORWARD_OTP_LENGTH = 6;

/** OTP alphabet (digits only). */
export const FORWARD_OTP_ALPHABET = "0123456789";

/** How long an OTP stays valid. */
export const FORWARD_OTP_TTL_MS = 5 * 60_000; // 5 minutes

/** SMS template. */
export const FORWARD_OTP_TEMPLATE = (otp: string) =>
  `Sealine: ${otp} is your sign-in code. For your security, don't share it. Sealine will never contact you to ask for this code.`;

/** Generate a random 6-digit OTP. */
export function generateForwardOtp(): string {
  let otp = "";
  for (let i = 0; i < FORWARD_OTP_LENGTH; i++) {
    otp += FORWARD_OTP_ALPHABET[randomInt(0, 10)];
  }
  return otp;
}

/** Hash the OTP for storage (HMAC-SHA256 with OTP_HMAC_SECRET). */
export function hashForwardOtp(otp: string, secret: string): string {
  return createHmac("sha256", secret).update(otp).digest("hex");
}

/** Verify a plaintext OTP against its hash. */
export function verifyForwardOtp(otp: string, hash: string, secret: string): boolean {
  const computed = hashForwardOtp(otp, secret);
  return timingSafeEqualHex(computed, hash);
}

/** Constant-time hex comparison. */
function timingSafeEqualHex(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, "hex");
  const bBuf = Buffer.from(b, "hex");
  if (aBuf.length === 0 || aBuf.length !== bBuf.length) return false;
  return createHash("sha256").update(aBuf).digest("hex") === createHash("sha256").update(bBuf).digest("hex");
}

/** SMSGate API configuration. */
export interface SmsGateConfig {
  baseUrl: string;           // e.g. "http://172.27.76.52:8080"
  username: string;          // Basic auth username
  password: string;          // Basic auth password
  gatewayNumber: string;     // The gateway's own number (E.164)
}

/** Result of sending an OTP. */
export interface ForwardOtpResult {
  verificationId: string;
  otp: string;                    // Plaintext OTP (only returned once!)
  otpHash: string;                // Hash for storage
  expiresAt: Date;
  messageId: string;              // SMSGate message ID
  gatewayNumber: string;
}

/**
 * Send a forward OTP via SMSGate API.
 * Returns the plaintext OTP (for logging/debugging) and the message ID.
 */
export async function sendForwardOtp(
  phoneNumber: string,
  config: SmsGateConfig
): Promise<ForwardOtpResult> {
  const normalizedPhone = normalizePhoneNumber(phoneNumber);
  if (!normalizedPhone) {
    throw new Error("INVALID_PHONE");
  }

  const otp = generateForwardOtp();
  const verificationId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + FORWARD_OTP_TTL_MS);

  // 1. Get send token from SMSGate
  const sendToken = await getSmsGateSendToken(config);
  if (!sendToken) {
    throw new Error("SMS_GATE_SEND_TOKEN_FAILED");
  }

  // 2. Send the message
  const messageId = await sendSmsGateMessage(
    config,
    sendToken,
    normalizedPhone,
    FORWARD_OTP_TEMPLATE(otp)
  );

  if (!messageId) {
    throw new Error("SMS_GATE_SEND_FAILED");
  }

  // 3. Hash OTP for storage
  const secret = getOtpHmacSecret();
  const otpHash = hashForwardOtp(otp, secret);

  return {
    verificationId,
    otp,
    otpHash,
    expiresAt,
    messageId,
    gatewayNumber: config.gatewayNumber,
  };
}

/** Get a send token from SMSGate (/auth/token with messages:send scope). */
async function getSmsGateSendToken(config: SmsGateConfig): Promise<string | null> {
  const auth = Buffer.from(`${config.username}:${config.password}`).toString("base64");
  const body = JSON.stringify({ scopes: ["messages:send"], ttl: 3600 });

  try {
    const res = await fetch(`${config.baseUrl}/auth/token`, {
      method: "POST",
      headers: {
        "Authorization": `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body,
    });

    if (!res.ok) {
      console.error(`SMSGate auth failed: ${res.status}`);
      return null;
    }

    const data = await res.json() as { access_token?: string };
    return data.access_token ?? null;
  } catch (e) {
    console.error("SMSGate auth error:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Send a message via SMSGate (/messages with Bearer token). */
async function sendSmsGateMessage(
  config: SmsGateConfig,
  token: string,
  phoneNumber: string,
  text: string
): Promise<string | null> {
  const body = JSON.stringify({
    textMessage: { text },
    phoneNumbers: [phoneNumber],
    withDeliveryReport: true,
    ttl: 3600,
  });

  try {
    const res = await fetch(`${config.baseUrl}/messages`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body,
    });

    if (!res.ok) {
      const err = await res.text();
      console.error(`SMSGate send failed: ${res.status} ${err}`);
      return null;
    }

    const data = await res.json() as { id?: string };
    return data.id ?? null;
  } catch (e) {
    console.error("SMSGate send error:", e instanceof Error ? e.message : e);
    return null;
  }
}

/** Get OTP_HMAC_SECRET from env. */
function getOtpHmacSecret(): string {
  const secret = process.env.OTP_HMAC_SECRET;
  if (!secret) {
    throw new Error("OTP_HMAC_SECRET is not set");
  }
  if (new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error("OTP_HMAC_SECRET must be at least 32 bytes");
  }
  return secret;
}

/**
 * Check if an OTP is still valid (not expired).
 * Uses the expiresAt from the database row.
 */
export function isForwardOtpValid(expiresAt: Date): boolean {
  return Date.now() < expiresAt.getTime();
}
