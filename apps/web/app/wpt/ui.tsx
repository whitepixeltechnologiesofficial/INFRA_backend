// S4-B5 — Small pieces shared by the chat screens.
import type { JSX } from "react";
import type { MessageStatus } from "../lib/chat-store";
export function cx(...parts: Array<string | false | null | undefined>): string {
return parts.filter(Boolean).join(" ");
}
export function initials(name: string): string {
const words = name.trim().split(/\s+/).filter(Boolean);
if (words.length === 0) return "?";
const first = words[0]!.charAt(0);
const last = words.length > 1 ? words[words.length - 1]!.charAt(0) : "";
return (first + last).toUpperCase();
}
function hueIndex(seed: string): number {
let h = 0;
for (let i = 0; i < seed.length; i += 1) h = (h * 31 + seed.charCodeAt(i)) %
9973;
return h % 8;
}
/** Gradient circle with initials (prototype .avatar-0 … .avatar-7). */
export function Avatar({ seed, name, size = 42 }: { seed: string; name: string;
size?: number }): JSX.Element {
return (
<span
className={cx("avatar", `avatar-${hueIndex(seed)}`)}
style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }}
aria-hidden="true"
>
{initials(name)}
</span>
);
}
/** Same colours as the mobile app (apps/mobile/components/message-status-
icon.tsx). */
export const STATUS_COLORS: Record<MessageStatus, string> = {
failed: "#E4574C",
sent: "#3FAE6B",
delivered: "#9AA0AC",
read: "#3E7CD6",
};
export const STATUS_LABELS: Record<MessageStatus, string> = {
failed: "Not sent",
sent: "Sent",
delivered: "Delivered",
read: "Read",
};
/** PRD §5.5: red clock, green clock, grey circle, blue circle. */
export function StatusIcon({ status, size = 13 }: { status: MessageStatus; size?:
number }): JSX.Element {
const color = STATUS_COLORS[status];
const clock = status === "failed" || status === "sent";
return (
<svg
width={size}
height={size}
viewBox="0 0 16 16"
role="img"
aria-label={STATUS_LABELS[status]}
data-status={status}
>
{clock ? (
<>
<circle cx="8" cy="8" r="6.5" fill="none" stroke={color}
strokeWidth="1.6" />
<path d="M8 4.5V8L10.5 9.5" stroke={color} strokeWidth="1.6" fill="none"
strokeLinecap="round" />
</>
) : (
<circle cx="8" cy="8" r="6.5" fill={color} />
)}
</svg>
);
}
/** Chat list time: "09:41", "Yesterday", "Mon", "12 Nov". */
export function listTime(iso: string, now: Date = new Date()): string {
const d = new Date(iso);
if (Number.isNaN(d.getTime())) return "";
const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(),
x.getDate()).getTime();
const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
if (days <= 0) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
if (days === 1) return "Yesterday";
if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
return d.toLocaleDateString([], { day: "numeric", month: "short" });
}
/** Message time inside a conversation: "09:41". */
export function clockTime(iso: string): string {
const d = new Date(iso);
if (Number.isNaN(d.getTime())) return "";
return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}