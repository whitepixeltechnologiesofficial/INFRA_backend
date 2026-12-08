# S4-B9 — Planka card comment (copy from below)

**S4-B9 research complete - recommendation: defer.**

- The gateway app used in S4-B1 is `capcom6/android-sms-gateway` (Apache-2.0). It emits `sms:*` webhooks only and its manifest has no `READ_CALL_LOG` permission, so missed calls are not available today.
- Adding the feature means forking the app. `READ_CALL_LOG` is a hard-restricted permission: a normal Play install cannot hold it, and Google Play's SMS/Call Log policy explicitly no longer allows "account verification via phone call" as a use case.
- Even with the permission, `PhoneStateListener` passes an empty caller number without call-log access, and RINGING -> IDLE cannot distinguish a missed call from a rejected one.
- A sideloaded/allowlisted gateway phone is technically possible (about 12-24 hours one-time, plus manual provisioning), but it is not a shippable product feature.

**Decision:** keep reverse SMS (S4-B1) as the verification path. Revisit missed-call only as a product/compliance decision with dedicated gateway hardware or a different verification channel.

Full report: `S4-B9-MISSED-CALL-RESEARCH.md`. Known issue added to `KNOWN_ISSUES.md` as KI-07.

---

Checked against the upstream manifest and Google Play's SMS/Call Log policy on 2026-12-08.
