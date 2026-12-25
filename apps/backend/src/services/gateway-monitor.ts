/**
 * Is the SMS gateway phone alive? (TAD 18.3)
 *
 * The gateway app ("SMS Gateway for Android") can send a `system:ping` webhook
 * on a timer (Settings > Ping). Every signed webhook counts as a sign of life.
 * When nothing arrived for SMS_GATEWAY_ALERT_MINUTES (default 15), one e-mail
 * goes to ALERT_EMAIL, and one more when the phone is back.
 *
 * Before the first ever webhook nothing is sent: the gateway is not set up yet.
 */
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { smsGatewayState } from "../db/sms-gateway-state-schema.js";
import { sendMail } from "./mailer.js";

const alertAfterMs = (): number => {
  const n = Number(process.env.SMS_GATEWAY_ALERT_MINUTES);
  return (Number.isFinite(n) && n >= 2 ? n : 15) * 60_000;
};

export async function noteGatewayAlive(gotSms: boolean): Promise<void> {
  try {
    const now = new Date();
    const [row] = await getDb()
      .insert(smsGatewayState)
      .values({ id: 1, lastSeenAt: now, ...(gotSms ? { lastSmsAt: now } : {}) })
      .onConflictDoUpdate({
        target: smsGatewayState.id,
        set: { lastSeenAt: now, ...(gotSms ? { lastSmsAt: now } : {}) },
      })
      .returning();
    if (row?.alertedAt) {
      const cleared = await getDb()
        .update(smsGatewayState)
        .set({ alertedAt: null })
        .where(sql`${smsGatewayState.id} = 1 AND ${smsGatewayState.alertedAt} IS NOT NULL`)
        .returning();
      const to = process.env.ALERT_EMAIL;
      if (cleared.length > 0 && to) {
        await sendMail({ to, subject: "SMS gateway is back", text: "The SMS gateway phone is answering again. New sign-ups work." });
      }
    }
  } catch {
    console.error("[gateway] could not record the heartbeat"); // never blocks a verification
  }
}

export type GatewayHealth = { configured: boolean; online: boolean | null; lastSeenAt: string | null };

/** online: null = never heard from it. */
export async function gatewayHealth(): Promise<GatewayHealth> {
  const configured = !!process.env.SMS_GATEWAY_NUMBER?.trim() && !!process.env.SMS_GATEWAY_WEBHOOK_SECRET;
  const [row] = await getDb().select().from(smsGatewayState).where(eq(smsGatewayState.id, 1)).limit(1);
  const seen = row?.lastSeenAt ?? null;
  return {
    configured,
    online: seen ? Date.now() - seen.getTime() < alertAfterMs() : null,
    lastSeenAt: seen ? seen.toISOString() : null,
  };
}

/** Run every minute (services/scheduler.ts). Sends at most one e-mail per outage. */
export async function checkGateway(): Promise<"ok" | "alerted" | "down" | "unknown"> {
  const h = await gatewayHealth();
  if (!h.configured || h.online === null) return "unknown";
  if (h.online) return "ok";
  const claimed = await getDb()
    .update(smsGatewayState)
    .set({ alertedAt: new Date() })
    .where(sql`${smsGatewayState.id} = 1 AND ${smsGatewayState.alertedAt} IS NULL`)
    .returning();
  if (claimed.length === 0) return "down";
  console.error(`[gateway] SMS gateway phone silent since ${h.lastSeenAt}`);
  const to = process.env.ALERT_EMAIL;
  if (to) {
    await sendMail({
      to,
      subject: "SMS gateway is OFF: nobody can sign up",
      text:
        `The SMS gateway phone has not answered since ${h.lastSeenAt}.\n\n` +
        "Until it is back, nobody can register, log in on a new phone or change their number.\n" +
        "Check that the phone is on, has signal and internet, and that the SMS Gateway app is running.",
    });
  }
  return "alerted";
}
