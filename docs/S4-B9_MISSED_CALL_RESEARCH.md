# S4-B9 — Missed-call fallback research

**Card:** S4-B9 (missed-call research)
**Result date:** 15 Dec 2026
**Status:** research complete, not built

Paste the block below on the S4-B9 card (the review checks the card comment, not
this file):

```text
S4-B9 research result (15 Dec 2026)
- Our gateway app (SMS Gateway for Android): no missed-call event.
- httpSMS (open source, AGPL-3.0): has a "message.call.missed" webhook event.
- Self-hosting httpSMS needs a Firebase project, an email service, a database and Docker.
- Not tested: whether the event gives the caller's full number for every SIM.
- Recommendation: possible, but not for this sprint. Logged as W-10.
Sources: docs.sms-gate.app/features/webhooks, docs.httpsms.com/webhooks/introduction, github.com/NdoleStudio/httpsms
```

## Sources

- SMS Gateway for Android webhooks: <https://docs.sms-gate.app/features/webhooks>
- httpSMS webhooks: <https://docs.httpsms.com/webhooks/introduction>
- httpSMS source: <https://github.com/NdoleStudio/httpsms>
