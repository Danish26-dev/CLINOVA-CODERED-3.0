# Vapi Integration

This backend receives server events and executes hospital tools for the
**existing** CLINOVA Reception assistant and its imported Twilio number in
Vapi. It does not create a new assistant, buy a new number, or replace
Vapi/Twilio. Vapi handles real-time speech recognition and voice; this
backend handles persistence, hospital tools, CLINOVA Guard and the
dashboard. Vertex AI is used for grounded knowledge answers and post-call
analysis, never for the live audio path.

## Endpoint

```
POST https://<your-cloud-run-url>/api/vapi/webhook
Authorization: Bearer <token>        (or X-Vapi-Secret: <token>)
Content-Type: application/json
```

The same endpoint receives both server messages (assistant `server.url`)
and tool calls (each tool's `server.url`).

## Connecting the assistant (one-time)

Both options need:

- the deployed webhook URL (`gcloud run services describe clinova
  --region=asia-south1 --format="value(status.url)"` + `/api/vapi/webhook`);
- a Vapi **Bearer Token custom credential** (Dashboard → Integrations →
  Server Configuration → Add Custom Credential, header `Authorization`,
  Bearer prefix on) whose token is the value of the
  `clinova-vapi-webhook-token` secret:
  `gcloud secrets versions access latest --secret=clinova-vapi-webhook-token`.

### Option A — script (recommended)

`backend/scripts/configure-vapi.mjs` creates the eight tools, attaches them
to the assistant, sets its server URL + credential and merges the required
server messages. It reads the assistant first and sends its model object
back unchanged apart from `toolIds`; voice, transcriber and phone number are
never sent. It is a dry run unless you pass `--apply`.

```bash
cd backend
VAPI_PRIVATE_API_KEY=... VAPI_ASSISTANT_ID=... VAPI_CREDENTIAL_ID=... \
CLINOVA_WEBHOOK_URL=https://<service>/api/vapi/webhook \
node scripts/configure-vapi.mjs              # review the plan
node scripts/configure-vapi.mjs --apply      # make the changes
# optional, once: append the CLINOVA safety/tool-use rules to the system prompt
node scripts/configure-vapi.mjs --apply --append-prompt
```

### Option B — dashboard

1. Open the existing **CLINOVA Reception** assistant.
2. **Advanced → Server URL**: the webhook URL, with the credential above.
3. **Server Messages**: `status-update`, `transcript`, `speech-update`,
   `conversation-update`, `tool-calls`, `end-of-call-report`, `hang`.
4. **Tools → Create Tool → Function tool** for each tool below, with the
   same server URL and credential. Parameter schemas are in
   `configure-vapi.mjs` (`TOOLS`).
5. Add the tools to the assistant and publish. Leave the voice, model,
   transcriber, language and phone number as they are.

## Tools

All arguments are validated with Zod. The hospital always comes from the
call's assistant/phone-number mapping and the caller's identity from the
telephony number Vapi reports — never from model-supplied arguments. A
retried delivery with the same `toolCallId` returns the stored result
instead of running again. Responses follow Vapi's format,
`{ "results": [{ "toolCallId", "result" | "error" }] }`, always HTTP 200.

| Tool | What it does | Data source |
|---|---|---|
| `lookup_patient` | Verifies the caller by calling number; reports new vs. returning and any active appointment. A spoken number that doesn't match the line is not treated as verified. | Firestore `patients`, `appointments` |
| `check_appointment_availability` | Free slots for a department/date. | Hospital slot template + booked `appointments` |
| `book_appointment` | Books transactionally after re-checking the slot; refuses double bookings; returns a booking reference; advances the journey to *appointment*. | Firestore |
| `reschedule_appointment` | Moves the verified caller's active appointment to a free slot; audited. | Firestore |
| `get_department_information` | Grounded answer from approved knowledge documents, with source IDs. Says it can't confirm when no document covers the question. | Firestore `knowledge_documents` + Vertex AI |
| `get_queue_status` | Returns "unavailable" — no live queue feed is configured. | — |
| `get_administrative_status` | Billing/report *status* only, if a record exists; never interprets results. | Firestore `administrative_status` |
| `escalate_to_staff` | Creates an escalation, alerts the dashboard, returns a confirmation. Shares the hospital's escalation number only if the hospital configured one. | Firestore `escalations` |

## Server messages handled

| `message.type` | Handling |
|---|---|
| `status-update` | Maps to `ringing` / `in-progress` / `completed` / `failed`; a terminal status is never reverted by a late event. Stores the caller number server-side and links a known patient. |
| `transcript` | Partials are broadcast live only; each final line is persisted once (duplicates from retries are ignored) and checked by CLINOVA Guard. |
| `speech-update` | Broadcast to drive the assistant speaking/listening indicator. |
| `conversation-update` | Broadcast as a sync signal. |
| `tool-calls` | Executes the tools above synchronously and returns `results`. |
| `end-of-call-report` | Completes the same session (duration, summary, ended reason), backfills the transcript from the report if live transcripts were missed, acknowledges Vapi, then runs Vertex AI analysis in the background. |
| `hang`, `provider.failed` | Marks the call `failed`. |

## CLINOVA Guard

A deterministic pattern check (not a model) runs on every final caller
line. Emergency language (e.g. chest pain, can't breathe, unconscious,
heavy bleeding, stroke, self-harm, plus common Hindi transliterations)
creates one `emergency` escalation per call, writes an audit entry and
alerts the dashboard immediately, whatever the assistant says. Staff
acknowledge and resolve it from CLINOVA Command.

## Security

- Every request must carry the shared token (`Authorization: Bearer` or the
  legacy `X-Vapi-Secret` header), compared in constant time. Wrong or
  missing token → `401`. Token not configured on the server → `500`, never
  silently permissive.
- The token lives in Secret Manager in production. It is never sent to the
  frontend, logged, or baked into the image. The backend never needs the
  Vapi private API key at runtime.
- The full caller number is stored only in the server-side
  `callerNumberProtected` field and is stripped from every API response and
  socket event; the dashboard sees a masked number.

## Troubleshooting

1. Check the call's **Logs → Webhooks** in the Vapi dashboard for the URL
   and status code.
2. `401` → the credential's token doesn't match the Secret Manager value.
3. `500 server_misconfigured` → the revision lacks
   `VAPI_WEBHOOK_BEARER_TOKEN`.
4. Tool says "No result returned" in Vapi → the tool's server URL or
   credential is wrong (Vapi only accepts HTTP 200 with `results`).
5. `200` but nothing on the dashboard → check `GET /api/ready` and
   `gcloud run services logs read clinova --region=asia-south1`. The
   webhook always acknowledges Vapi, so processing errors appear only in
   the service logs.
6. If you see "credentials withheld" in Vapi's call logs, the server URL
   was supplied inline in an API request instead of on the saved assistant
   or tool; set it on the saved resource.
