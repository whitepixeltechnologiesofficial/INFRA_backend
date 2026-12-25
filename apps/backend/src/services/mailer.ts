/**
 * E-mail through Resend's free tier (TAD 4): the dashboard Owner's password
 * reset, and the alarm when the SMS gateway phone is off. Nothing else.
 * Without RESEND_API_KEY nothing is sent and the caller is told so.
 */
export type Mail = { to: string; subject: string; text: string };
type Sender = (m: Mail) => Promise<boolean>;

const viaResend: Sender = async (m) => {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM;
  if (!key || !from) {
    console.warn("[mail] RESEND_API_KEY / RESEND_FROM not set: e-mail not sent");
    return false;
  }
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) console.error(`[mail] Resend answered ${r.status}`);
    return r.ok;
  } catch {
    console.error("[mail] could not reach Resend");
    return false;
  }
};

let sender: Sender = viaResend;
export const sendMail: Sender = (m) => sender(m);
/** Tests only. */
export function setMailSender(s: Sender | null): void {
  sender = s ?? viaResend;
}
