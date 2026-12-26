# @wpt/crypto

All encryption, once, for phone and web. No other place in the repository encrypts messages.

| File | What |
|---|---|
| `primitives.ts` | The only file that touches `@noble/curves`, `@noble/hashes`, `@noble/ciphers` |
| `x3dh.ts` | First contact between two devices, also when one is offline |
| `double-ratchet.ts` | A new key for every message; a stolen key does not open older messages, and the chat heals after the next answers |
| `sender-key.ts` | Groups: encrypt once, signed by the sender |
| `signal-engine.ts` | Puts it together: keys, sessions, prekeys, what is stored, security code |
| file and backup helpers | A new key for each file; backups are locked with the user's password |

## How it is used

- **Each device has its own keys**; private keys never leave it. A message is encrypted separately for every device of the other person and for the sender's other device.
- **Keys are pinned.** A device whose identity key suddenly changes is refused.
- **Security code:** 60 digits made from the keys of all devices of both people. If both see the same digits, nobody is in between. Whoever compared it is told when the other person uses a new device.
- **Groups:** when somebody leaves or is removed, everyone makes a new key, so that person cannot read on. Group name, picture and description are encrypted too.
- **Calls:** WebRTC encrypts sound and picture (DTLS-SRTP). The fingerprints that protect a call travel only inside the encrypted messages, so the server cannot get in between.
- Text is padded, so its length says little.

## What the server still sees

Who writes to whom and when, group membership, IP addresses, the size of files. Not the content.

## Why not Signal's own library

`@signalapp/libsignal-client` runs on Node only, not in a browser or React Native. The JavaScript ones are archived or old. So this follows Signal's published specifications on the audited `@noble` libraries. This differs from the wording of TAD section 5 and is one reason for the outside review (KNOWN_ISSUES, S-01).

Tests: `pnpm run test` here, and `packages/messaging/e2e`.
