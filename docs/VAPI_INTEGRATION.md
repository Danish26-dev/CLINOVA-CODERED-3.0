# Vapi Webhook Integration

This backend receives server-side webhook events from the **existing**
CLINOVA Reception assistant and imported Twilio number in Vapi. It does
**not** create a new assistant, buy a new number, or replace Vapi/Twilio
with anything else.

## Webhook endpoint

```
POST https://<your-cloud-run-url>/api/vapi/webhook
Authorization: Bearer <your-token>
Content-Type: application/json
```

Replace `<your-cloud-run-url>` with the URL printed by `gcloud run deploy`
or `gcloud run services describe clinova` after you deploy (see
[`GCP_DEPLOYMENT.md`](./GCP_DEPLOYMENT.md)). Replace `<your-token>` with the
value you generate and store in Secret Manager — see below.

## Setting up the Bearer Token credential in Vapi

1. Open the Vapi Dashboard.
2. Open your existing **CLINOVA Reception** assistant — do not create a new one.
3. Go to **Advanced Settings → Server URL** (or **Integrations → Server
   Configuration**, depending on your Vapi UI version).
4. Set the **Server URL** to the webhook endpoint above.
5. Add a **Custom Credential**:
   - Type: **Bearer Token**
   - Header: `Authorization`
   - Enable the `Bearer` prefix
   - Value: the token retrieved from Secret Manager (see
     [`GCP_DEPLOYMENT.md`](./GCP_DEPLOYMENT.md#retrieving-the-webhook-token))
6. Attach that credential to the Server URL.
7. Under **Server Messages**, enable:
   - `status-update`
   - `transcript`
   - `conversation-update`
   - `speech-update` (if your assistant supports it)
   - `end-of-call-report`
   - `assistant.speechStarted` — **only** if already supported/configured on
     this assistant
   - Leave `tool-calls` **disabled** unless you have registered and
     implemented a backend tool handler for it. This backend does not
     implement any tools, and fabricating a tool response is explicitly out
     of scope.
8. **Save and publish.** Do not change the assistant's voice, model,
   transcriber, or the imported Twilio number — only the Server URL and its
   credential.

## Events handled

| Vapi `message.type` | Handling |
|---|---|
| `status-update` | Maps Vapi's status to an internal enum (`ringing`, `in-progress`, `completed`, `failed`, `unknown`). A terminal status can never be reverted by a later out-of-order event for the same call. |
| `transcript` | Deduplicates partial updates — only the latest partial per speaker is kept until a `final` arrives, so the transcript never fills with every intermediate partial as a permanent line. |
| `speech-update` | Broadcast only, to drive the dashboard's `ASSISTANT_SPEAKING` / `LISTENING` indicator. Not persisted as its own record. |
| `conversation-update` | Broadcast only, as a sync signal. |
| `end-of-call-report` | Enriches the **same** session document with duration, summary, cost and ended reason. Never creates a second session for a call that already exists. The dashboard already shows "completed" from the earlier `status-update` — it does not wait for this report. |
| `hang`, `provider.failed` | Marks the call `failed` with the given reason. Never silently shows a false "completed" state. |
| `tool-calls` | **Not handled.** No backend tool handlers are implemented for the current assistant. If you add tools in Vapi later, implement and register a handler here before enabling them — do not invent a response. |

## Security

- Every request must carry `Authorization: Bearer <token>` matching
  `VAPI_WEBHOOK_BEARER_TOKEN` on the server. Missing or mismatched tokens get
  a `401`.
- If `VAPI_WEBHOOK_BEARER_TOKEN` itself isn't configured on the server, every
  request is rejected with `500` — a misconfiguration is never silently
  permissive.
- The token lives only in Secret Manager in production and in your local
  `.env` (never committed) for local development. It is never sent to the
  frontend, never logged, and never baked into the Docker image.

## Troubleshooting failed webhook delivery

1. Check Vapi's own webhook delivery logs for the assistant (in the Vapi
   dashboard) — confirm it's hitting the URL you expect and what status code
   came back.
2. `401` → the Bearer token in the Vapi Custom Credential doesn't match the
   one in Secret Manager. Re-check both.
3. `500` with `server_misconfigured` → the Cloud Run service doesn't have
   `VAPI_WEBHOOK_BEARER_TOKEN` set. Check `--set-secrets` on the deployed
   revision.
4. `200` but nothing shows on the dashboard → check `GET /api/calls` and
   `GET /api/ready` directly; if Firestore shows `connected` but the call
   isn't there, check Cloud Run's own logs (`gcloud run services logs read
   clinova --region=<region>`) for a processing error logged by the webhook
   handler — it always acknowledges Vapi with `200` even if persistence
   failed, so Vapi retry/backoff logs alone won't reveal this.
