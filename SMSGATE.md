# SMSGate — Send SMS via API (runbook)

Working reference for the SMSGate Android gateway at `172.27.76.52:8080`, verified end-to-end (message delivered 2026-12-04).

- **API docs:** http://172.27.76.52:8080/docs/index.html (Swagger UI)
- **OpenAPI spec:** http://172.27.76.52:8080/docs/swagger.json
- **Version tested:** 1.79.4
- **Auth:** HTTP Basic on `/auth/token`, then Bearer JWT everywhere else

---

## 0. Connection settings

```bash
BASE=http://172.27.76.52:8080
AUTH=sms:dW0V-COr
```

> Credentials are required for every request. Docs endpoints (`/docs/*`) also require Basic auth — a browser will prompt for them.
C:\Team Beta\SMSGATE.md
---

## 1. Health check

```bash
curl -u "$AUTH" "$BASE/health"
```

Expected: `"status":"pass"` with battery, charging, cellular, and transport checks.

---

## 2. List registered devices

```bash
curl -u "$AUTH" "$BASE/devices"
```

Returns each Android device with `id`, `name`, and `simCards` (carrier + phone number). Note the device `id` — it changes when the phone re-registers (e.g. after re-installing or granting permissions).

Example (trimmed):

```json
[{"id":"223cc000001a23fa7124f","name":"Nothing/TetrisIND",
  "simCards":[{"carrierName":"Airtel","phoneNumber":"+917200949492","simNumber":1}]}]
```

---

## 3. Generate a JWT

Scopes are **not** combinable arbitrarily — the server enforces a whitelist and rejects unknown/unsupported ones with `unsupported scope provided`.

Known-good scopes:

| Scope | Allows |
|---|---|
| `messages:send` | `POST /messages` |
| `messages:read` | `GET /messages/{id}` |
| `devices:list` | `GET /devices` |
| `messages:list` | ⚠️ rejected on this server |

A send token **cannot** read status. Generate separate tokens per action.

**Send token:**

```bash
curl -u "$AUTH" -H "Content-Type: application/json" \
  -d '{"scopes":["messages:send"],"ttl":3600}' \
  "$BASE/auth/token"
```

**Read token:**

```bash
curl -u "$AUTH" -H "Content-Type: application/json" \
  -d '{"scopes":["messages:read"],"ttl":600}' \
  "$BASE/auth/token"
```

Response:

```json
{"access_token":"eyJ...","refresh_token":"eyJ...","token_type":"Bearer",
 "expires_at":"2026-12-04T12:28:07.812+05:30","id":"wYwP_-Q_HIIqmlqLJa5wL"}
```

**Refresh a token:**

```bash
curl -H "Content-Type: application/json" \
  -d '{"refresh_token":"<REFRESH_TOKEN>"}' \
  "$BASE/auth/token/refresh"
```

---

## 4. Send an SMS

```bash
curl -u "$AUTH" -H "Content-Type: application/json" \
  -d '{"scopes":["messages:send"],"ttl":3600}' "$BASE/auth/token"
# copy access_token from the response into SEND_TOKEN

SEND_TOKEN=eyJ...

curl -H "Authorization: Bearer $SEND_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
        "textMessage": {"text": "Hello from SMSGate"},
        "phoneNumbers": ["+919445241846"],
        "withDeliveryReport": true,
        "ttl": 3600
      }' \
  "$BASE/messages"
```

Returns `202 Accepted` plus a `Location` header pointing at the status URL.

Response body:

```json
{"id":"boDEKNL-SLSgpHSzdi_2y","state":"Pending",
 "deviceId":"223cc000001a23fa7124f",
 "recipients":[{"phoneNumber":"+919445241846","state":"Pending"}],
 "textMessage":{"text":"Hello from SMSGate"}}
```

### Message body fields

| Field | Required | Notes |
|---|---|---|
| `phoneNumbers` | ✅ | Array, 1–100 entries, E.164 (`+91...`) |
| `textMessage.text` | ✅ | 1–65535 chars |
| `withDeliveryReport` | — | `true` to get `Delivered` confirmation |
| `ttl` | — | Seconds, min 5; conflicts with `validUntil` |
| `validUntil` | — | RFC3339 timestamp; conflicts with `ttl` |
| `deviceId` | — | Pin to a device; omit to use the only/any registered device |
| `simNumber` | — | 1–3, default SIM if omitted |
| `priority` | — | `-128`..`127`; values `>99` bypass limits/delays |
| `scheduleAt` | — | RFC3339, must be in the future |
| `id` | — | Custom message ID (max 36 chars), else generated |

---

## 5. Check delivery status

```bash
READ_TOKEN=eyJ...

curl -H "Authorization: Bearer $READ_TOKEN" \
  "$BASE/messages/boDEKNL-SLSgpHSzdi_2y"
```

Delivered response:

```json
{"id":"boDEKNL-SLSgpHSzdi_2y","state":"Delivered",
 "recipients":[{"phoneNumber":"+919445241846","state":"Delivered"}],
 "states":{"Pending":"...","Processed":"...","Sent":"...","Delivered":"..."}}
```

**State machine:** `Pending → Processed → Sent → Delivered`
Terminal failures: `Failed` (inspect `recipients[].error`), `Cancelled`, `Cancelling`.

---

## 6. Cancel a pending message

Requires a token with `messages:cancel` scope.

```bash
curl -X DELETE -H "Authorization: Bearer $CANCEL_TOKEN" \
  "$BASE/messages/<MESSAGE_ID>"
```

---

## 7. Other endpoints

```bash
curl -u "$AUTH" "$BASE/inbox"            # received messages
curl -u "$AUTH" "$BASE/webhooks"         # webhook config
curl -u "$AUTH" "$BASE/settings"         # gateway settings
curl -u "$AUTH" "$BASE/logs"             # gateway logs
```

---

## One-shot script (Bash / Git Bash / WSL)

```bash
#!/usr/bin/env bash
set -euo pipefail

BASE="http://172.27.76.52:8080"
AUTH="sms:dW0V-COr"
TO="+919445241846"

# 1. health
curl -s -u "$AUTH" "$BASE/health" | grep -q '"status":"pass"' && echo "gateway OK"

# 2. send token
SEND_TOKEN=$(curl -s -u "$AUTH" -H "Content-Type: application/json" \
  -d '{"scopes":["messages:send"],"ttl":3600}' "$BASE/auth/token" \
  | sed -E 's/.*"access_token":"([^"]+)".*/\1/')

# 3. send
MSG_ID=$(curl -s -H "Authorization: Bearer $SEND_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"textMessage\":{\"text\":\"Hello from SMSGate\"},\"phoneNumbers\":[\"$TO\"],\"withDeliveryReport\":true}" \
  "$BASE/messages" | sed -E 's/.*"id":"([^"]+)".*/\1/')
echo "queued: $MSG_ID"

# 4. read token + poll
READ_TOKEN=$(curl -s -u "$AUTH" -H "Content-Type: application/json" \
  -d '{"scopes":["messages:read"],"ttl":600}' "$BASE/auth/token" \
  | sed -E 's/.*"access_token":"([^"]+)".*/\1/')

for i in $(seq 1 10); do
  sleep 3
  STATE=$(curl -s -H "Authorization: Bearer $READ_TOKEN" "$BASE/messages/$MSG_ID" \
    | sed -E 's/.*"state":"([^"]+)".*/\1/')
  echo "[$i] $STATE"
  case "$STATE" in
    Delivered|Failed|Sent) break ;;
  esac
done
```

---

## Windows / PowerShell notes

`curl` is aliased to `Invoke-WebRequest` in PowerShell, which rejects `-u`/`-d` and mangles JSON quotes. Always use `curl.exe` and pass the JSON body from a file:

```powershell
$base = "http://172.27.76.52:8080"
$auth = "sms:dW0V-COr"

'{"scopes":["messages:send"],"ttl":3600}' |
  Set-Content "$env:TEMP\token.json" -Encoding ascii -NoNewline

$tok = (curl.exe -s -u $auth -H "Content-Type: application/json" `
  --data-binary "@$env:TEMP\token.json" "$base/auth/token" | ConvertFrom-Json).access_token

@'
{"textMessage":{"text":"Hello from SMSGate"},"phoneNumbers":["+919445241846"],"withDeliveryReport":true,"ttl":3600}
'@ | Set-Content "$env:TEMP\msg.json" -Encoding ascii -NoNewline

$r = curl.exe -s -H "Authorization: Bearer $tok" -H "Content-Type: application/json" `
  --data-binary "@$env:TEMP\msg.json" "$base/messages"
$r | ConvertFrom-Json | Select-Object id, state, deviceId
```

---

## Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `401 Unauthorized` | Wrong password or missing `-u` | Re-check `AUTH`; docs paths also need Basic auth |
| `unsupported scope provided` | Scope not whitelisted on server | Use `messages:send`, `messages:read`, or `devices:list` |
| `Insufficient permissions` on `/messages/{id}` | Used a send-only token | Mint a token with `messages:read` |
| `Parsing failed: Unterminated array` (PowerShell) | `curl` alias mangling JSON | Use `curl.exe` + `--data-binary "@file.json"` |
| `203`/`413` or `MalformedJsonException` | Quoting issue | Write the body to a file |
| State `Failed`, error `does not have android.permission.SEND_SMS` | SMS permission not granted on phone | Settings → Apps → SMSGate → Permissions → SMS → Allow, then re-pair |
| State stuck `Pending` | Device offline or not registered | `curl -u $AUTH $BASE/devices`; check `lastSeen` |
| `503` on send | Queue limits exceeded / device offline | Ensure device online, retry |

---

## Postman collection

Two importable files sit next to this doc:

| File | Purpose |
|---|---|
| `smsgate.postman_collection.json` | 22 requests in 4 folders |
| `smsgate.postman_environment.json` | baseUrl, credentials, phone, token slots |

**Import:** Postman → Import → drop both files → select the `SMSGate - Team Beta` environment.

**Run:** Collection Runner → `SMSGate API - Team Beta` → Run. Folder order does the chaining:

1. `00 - Health & Devices` captures `deviceId`
2. `01 - Auth` captures `sendToken` / `readToken` / `cancelToken`
3. `02 - Messages` sends, polls to `Delivered`, cancels a scheduled message
4. `03 - Other` hits inbox, webhooks, settings, logs

Collection-level auth is Basic (`sms` / `dW0V-COr`); JWT requests override it with Bearer `{{sendToken}}` / `{{readToken}}` / `{{cancelToken}}`.

Change `phoneNumber` in the environment before sending to a different recipient.

## Verified run log

```
POST /auth/token            -> 201  token id boDE...
POST /messages              -> 202  id boDEKNL-SLSgpHSzdi_2y, Pending
GET  /messages/{id}   +4s   -> Delivered
timeline: Pending 11:39:34.108 -> Processed .349 -> Sent 35.124 -> Delivered 36.212
```
