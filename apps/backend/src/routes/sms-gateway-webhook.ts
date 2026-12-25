/**
 * S4-B1 — Webhook for the SMS gateway phone ("SMS Gateway for Android" app).
 *
 * The gateway POSTs every SMS it receives here:
 *   { event: "sms:received", payload: { message, phoneNumber, ... }, ... }
 * signed with headers X-Signature (hex HMAC-SHA256 of rawBody + X-Timestamp)
 * and X-Timestamp (unix seconds).
 *
 * Mounted in app.ts with express.raw() BEFORE the JSON body parser, because
 * the signature is over the exact raw bytes.
 *
 * Answers:
 *   401 — signature missing/wrong/too old (gateway will retry; that is fine)
 *   503 — SMS_GATEWAY_WEBHOOK_SECRET not set
 *   200 — everything else, including "not a verify SMS" and "unknown code".
 *         Returning 200 stops the gateway from retrying for 2 days.
 */

import type { Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { noteGatewayAlive } from "../services/gateway-monitor.js";
import { phoneVerifications } from "../db/phone-verifications-schema.js";
import {
  VERIFY_LOCKOUT_MS,
  VERIFY_MAX_MISMATCHES,
  hashVerifyCode,
  parseVerifyCode,
  senderMatches,
  verifyCodeSecret,
  verifyWebhookSignature,
} from "../verification/reverse-sms.js";

type GatewayEvent = {
  event?: unknown;
  payload?: { message?: unknown; phoneNumber?: unknown };
};

export async function smsGatewayWebhook(req: Request, res: Response): Promise<void> {
  try {
    const secret = process.env.SMS_GATEWAY_WEBHOOK_SECRET;
    if (!secret) {
      console.error("SMS webhook: SMS_GATEWAY_WEBHOOK_SECRET is not set");
      res.status(503).json({ error: "WEBHOOK_NOT_CONFIGURED" });
      return;
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const ok = verifyWebhookSignature({
      rawBody,
      signatureHex: req.get("X-Signature") ?? undefined,
      timestamp: req.get("X-Timestamp") ?? undefined,
      secret,
    });
    if (!ok) {
      res.status(401).json({ error: "INVALID_SIGNATURE" });
      return;
    }

    let event: GatewayEvent;
    try {
      event = JSON.parse(rawBody.toString("utf8")) as GatewayEvent;
    } catch {
      res.status(200).json({ ok: true, ignored: "bad_json" });
      return;
    }

    // Anything correctly signed proves the gateway phone is alive (KNOWN ISSUE W-12:
    // services/gateway-monitor.ts raises the alarm when this stops).
    await noteGatewayAlive(event.event === "sms:received");

    if (event.event !== "sms:received") {
      res.status(200).json({ ok: true, ignored: "event" });
      return;
    }

    const message = event.payload?.message;
    const sender = event.payload?.phoneNumber;
    if (typeof message !== "string" || typeof sender !== "string") {
      res.status(200).json({ ok: true, ignored: "payload" });
      return;
    }

    const code = parseVerifyCode(message);
    if (!code) {
      // Not a verification SMS (spam, carrier message...). Never log its text.
      res.status(200).json({ ok: true, ignored: "not_verify_sms" });
      return;
    }

    const db = getDb();
    const now = new Date();
    const codeHash = hashVerifyCode(code, verifyCodeSecret());

    const [row] = await db
      .select()
      .from(phoneVerifications)
      .where(and(eq(phoneVerifications.codeHash, codeHash), eq(phoneVerifications.status, "pending")))
      .limit(1);

    if (!row) {
      res.status(200).json({ ok: true, ignored: "unknown_code" });
      return;
    }

    if (now > row.expiresAt) {
      await db
        .update(phoneVerifications)
        .set({ status: "expired" })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
      res.status(200).json({ ok: true, ignored: "expired" });
      return;
    }

    if (senderMatches(sender, row.phoneNumber)) {
      await db
        .update(phoneVerifications)
        .set({ status: "verified", verifiedAt: now })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
      res.status(200).json({ ok: true });
      return;
    }

    // Right code, wrong number (other SIM, or someone else). Atomic +1.
    const [updated] = await db
      .update(phoneVerifications)
      .set({ mismatchCount: sql`${phoneVerifications.mismatchCount} + 1` })
      .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")))
      .returning({ mismatchCount: phoneVerifications.mismatchCount });

    if (updated && updated.mismatchCount >= VERIFY_MAX_MISMATCHES) {
      await db
        .update(phoneVerifications)
        .set({ status: "failed", lockedUntil: new Date(now.getTime() + VERIFY_LOCKOUT_MS) })
        .where(and(eq(phoneVerifications.id, row.id), eq(phoneVerifications.status, "pending")));
    }

    res.status(200).json({ ok: true });
  } catch {
    console.error("SMS webhook error");
    // 500 makes the gateway retry later — right for a real server fault.
    res.status(500).json({ error: "Internal server error" });
  }
}
