# S4-B9 — Missed-call fallback: Research Report

**Team:** Beta · **Priority:** Could have · **After:** B1–B8  
**Status:** Research complete · **Date:** 2026-12-08

---

## Objective

Find out whether a free, open-source way exists for the gateway phone to report a missed call's caller number (for users who can't send SMS).

---

## Research Summary

### Android SMS Gateway App Capabilities

The "SMS Gateway for Android" app (`capcom6/android-sms-gateway`, Apache-2.0, used in S4-B1) supports:
- **Incoming SMS** → webhook (implemented in S4-B1)
- **Outgoing SMS** → not relevant for missed calls
- **SMS delivery/failure events** → `sms:sent`, `sms:delivered`, `sms:failed`, `sms:cancelled`
- **Call logs / missed calls** → **NOT supported** in the current version

The app's GitHub repository (`https://github.com/capcom6/android-sms-gateway`) shows:
- Webhook events: `sms:received`, `sms:batch:received`, `sms:sent`, `sms:delivered`, `sms:failed`, `sms:cancelled`, `mms:received`, and data-SMS variants
- No `call:missed` or `call:log` event type
- No `READ_CALL_LOG` permission in the manifest

### Alternative Approaches

| Approach | Free/Open Source? | Feasibility | Notes |
|----------|-------------------|-------------|-------|
| **Extend SMS Gateway app** | Yes (Apache-2.0) | Low–Medium | Add `READ_CALL_LOG` + a `call:missed` webhook. Blocked by Android's hard-restricted permission and Play policy (below). Requires fork + maintain. |
| **Tasker + AutoRemote** | No (Tasker paid) | Low | Proprietary, not free |
| **MacroDroid** | Free (with ads) / Pro paid | Medium | Can trigger on missed call → HTTP request, but the trigger itself needs call-log access. Free version limited. |
| **Custom Android app** | Yes | High | Same permission and distribution constraints as the fork; more code to own. |
| **Termux + script** | Yes | Low | Requires root/ADB, not user-friendly |
| **Google Voice / VoIP** | No | N/A | Not "missed call on gateway phone" |

### Why the fork is harder than it looks

1. **`READ_CALL_LOG` is a hard-restricted permission.** Android will not grant it
   until the *installer on record* allowlists the app
   (`PackageInstaller.SessionParams.setWhitelistedRestrictedPermissions`). A
   normal Play install cannot hold it; the gateway phone would need ADB, a
   device-owner/MDM install, or a custom ROM.
2. **Play policy forbids this use case.** Google's SMS and Call Log permissions
   policy lists "account verification via phone call" as a use case that is **no
   longer permitted** for `READ_CALL_LOG`. Sealine's missed-call fallback is
   exactly that use case, so the fork cannot ship on Play as described.
3. **The caller number is not free.** `PhoneStateListener.onCallStateChanged`
   passes an empty `incomingNumber` unless the app holds `READ_CALL_LOG` (or
   carrier privileges). Detecting RINGING → IDLE also cannot tell a missed call
   from a rejected or answered one; that needs a call-log query.

### Candidate Path: Fork SMS Gateway App (not recommended)

**Why it looks attractive:**
1. Already using this app for SMS webhook (S4-B1)
2. Apache-2.0 license — can fork and modify
3. One app on the gateway phone could handle both SMS and missed calls
4. Webhook format can mirror SMS: `{ event: "call:missed", payload: { phoneNumber, timestamp } }`

**Why it does not clear the bar:** the permission and Play-policy blockers
above. On a dedicated, sideloaded gateway phone it is technically possible; as
a shippable product feature it is not.

**Implementation Sketch (for a sideloaded fork):**

```kotlin
// Requires READ_CALL_LOG (hard-restricted) and READ_PHONE_STATE.
val listener = object : PhoneStateListener() {
    override fun onCallStateChanged(state: Int, incomingNumber: String) {
        if (state == TelephonyManager.CALL_STATE_RINGING) {
            lastIncomingNumber = incomingNumber.ifEmpty { null }
        } else if (state == TelephonyManager.CALL_STATE_IDLE && lastIncomingNumber != null) {
            // RINGING -> IDLE without OFFHOOK is a missed or rejected call.
            // This cannot distinguish the two without a call-log query.
            sendWebhook("call:missed", mapOf(
                "phoneNumber" to lastIncomingNumber,
                "timestamp" to Instant.now().toEpochMilli()
            ))
            lastIncomingNumber = null
        }
    }
}
telephonyManager.listen(listener, PhoneStateListener.LISTEN_CALL_STATE)
```

**Manifest addition:**
```xml
<uses-permission android:name="android.permission.READ_CALL_LOG" />
<uses-permission android:name="android.permission.READ_PHONE_STATE" />
```

### Cost Analysis

| Item | Cost |
|------|------|
| Fork, permission plumbing, call-state/call-log logic, tests | ~8–16 hours dev time |
| Test on a sideloaded/allowlisted gateway phone | ~2 hours |
| Distribution + installer allowlist work | ~2–4 hours (ongoing friction) |
| **Total** | **~12–24 hours** (one-time) |
| Ongoing | $0 licence, but device provisioning is manual |

### Security Considerations

- Missed call webhook must use **same signing** as SMS webhook (HMAC-SHA256)
- Caller number normalization same as SMS (E.164 via libphonenumber)
- Rate limiting on `/webhooks/call-gateway` same as SMS
- Only log caller number, not call duration or other metadata

### Integration with Reverse-SMS Flow

If implemented, the backend would:
1. Receive `call:missed` webhook → lookup pending verification by `phoneNumber`
2. If match found → mark as `verified` (same as correct SMS)
3. App polling `/verify/check` → returns `success` with tokens

This gives users who **cannot send SMS** (no credit, roaming, etc.) a fallback: **just call the gateway number and hang up**.

---

## Conclusion

**Technically possible, not product-ready.** A sideloaded fork of the SMS
Gateway app can add missed-call detection, but `READ_CALL_LOG` is
hard-restricted, the caller number is unavailable without it, and Play policy
explicitly disallows "account verification via phone call" as a use case for
that permission.

**Recommendation:** Defer to post-internship. The core reverse-SMS flow (S4-B1)
already covers the primary path. Do not schedule the fork as a small follow-up;
if missed-call verification is ever required, treat it as a product/compliance
decision (dedicated sideloaded gateway hardware or a different verification
channel), not a ~50-line patch.

**Known Issue for B10:** 
> `S4-B9: Missed-call fallback not implemented. READ_CALL_LOG is a hard-restricted Android permission and Play policy disallows call-log access for account verification, so the proposed SMS Gateway fork is not shippable via Play. Deferred to post-internship; would require sideloaded/allowlisted gateway hardware or a different verification channel.`

---

## Planka card comment (ready to paste)

> **S4-B9 research complete — recommendation: defer.**
>
> - The gateway app used in S4-B1 is `capcom6/android-sms-gateway` (Apache-2.0). It emits `sms:*` webhooks only and its manifest has no `READ_CALL_LOG` permission, so missed calls are not available today.
> - Adding the feature means forking the app. `READ_CALL_LOG` is a hard-restricted permission: a normal Play install cannot hold it, and Google Play's SMS/Call Log policy explicitly no longer allows "account verification via phone call" as a use case.
> - Even with the permission, `PhoneStateListener` passes an empty caller number without call-log access, and RINGING → IDLE cannot distinguish a missed call from a rejected one.
> - A sideloaded/allowlisted gateway phone is technically possible (~12–24 h one-time, plus manual provisioning), but it is not a shippable product feature.
>
> **Decision:** keep reverse SMS (S4-B1) as the verification path. Revisit missed-call only as a product/compliance decision with dedicated gateway hardware or a different verification channel. Full report: `S4-B9-MISSED-CALL-RESEARCH.md`. Known issue added to `KNOWN_ISSUES.md` (KI-07).

The capability and policy claims above were checked against the upstream
manifest and Google Play's SMS/Call Log policy on 2026-12-08.

---

## References

- SMS Gateway for Android: `https://github.com/capcom6/android-sms-gateway` (Apache-2.0)
- Android `PhoneStateListener` docs: `https://developer.android.com/reference/android/telephony/PhoneStateListener#onCallStateChanged(int,%20java.lang.String)`
- `READ_CALL_LOG` permission (hard-restricted): `https://developer.android.com/reference/android/Manifest.permission#READ_CALL_LOG`
- Google Play SMS and Call Log permissions policy: `https://support.google.com/googleplay/android-developer/answer/10208820`