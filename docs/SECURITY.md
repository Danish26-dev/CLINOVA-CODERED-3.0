# Security and data handling

## Trust boundaries

| Input | Trusted? | How it's handled |
|---|---|---|
| Vapi webhook / tool-call requests | Only with the shared token | `Authorization: Bearer` or `X-Vapi-Secret`, constant-time compare; otherwise `401`. |
| `hospitalId` | Never from the model or caller | Resolved from the call's `assistantId` / `phoneNumberId` mapping (`backend/src/services/hospital.ts`). REST reads accept only configured hospital IDs. |
| Patient identity | Telephony number only | `call.customer.number` from Vapi/Twilio. A name, or a spoken number that doesn't match the line, never identifies a patient. |
| Tool arguments from the model | Untrusted | Zod schemas; invalid input returns a structured error to Vapi. |
| Model output (Vertex AI) | Untrusted | JSON validated with Zod before storage. Journey *stages* only advance from tool-confirmed events, never from model text. |
| Safety decisions | Deterministic | CLINOVA Guard pattern rules escalate regardless of what any model says. |

## Data handling

- **Caller numbers:** stored server-side as `callerNumberProtected`, stripped
  from every REST response and socket payload (`services/sanitize.ts`). The
  dashboard shows `+91 XXXX XX123`.
- **Logs:** transcript text and phone numbers are not written to
  application logs; `clinova_call_events` stores message type/status only.
- **Minimum data:** patients store hospital, verified phone, optional name
  and contact preferences — no clinical data.
- **Isolation:** every collection carries `hospitalId`; every query filters
  on it; Socket.IO events go to a per-hospital room.
- **Idempotency:** deterministic document IDs (call ID, `hospital_phone`,
  `toolCallId`) mean retried deliveries don't duplicate records or repeat a
  booking.

## Infrastructure

- Cloud Run runtime service account `clinova-run-sa` with only
  `roles/datastore.user` (Firestore) and `roles/aiplatform.user` (Vertex AI),
  plus secret accessor on `clinova-vapi-webhook-token`.
- Application Default Credentials only — no service-account key files, no
  Firebase client credentials, nothing secret in the image or the frontend
  bundle.
- HTTPS is terminated by Cloud Run. CORS is limited to `FRONTEND_ORIGIN`
  (production is same-origin). Public API routes are rate limited per IP
  (240/min; webhook 600/min).
- `POST /api/diagnostics/vertex` (a real model request) requires the staff
  token so it can't be used to run up costs.

## Known gaps

- **Dashboard authentication.** Setting `DASHBOARD_ACCESS_TOKEN` makes the
  dashboard REST endpoints require an `x-clinova-staff-token` header, and
  the frontend sends `sessionStorage.clinova_staff_token` if present. There
  is no staff login that issues the token, so the deployed demo runs with it
  unset to stay accessible to evaluators. Call history (masked numbers,
  transcripts) is therefore readable by anyone with the URL. Before real
  patient data: add staff sign-in (e.g. Identity Platform) and require it on
  REST and Socket.IO.
- **Socket.IO rooms** are joined by the client's declared hospital. With a
  single hospital this is safe; with several, room membership must be tied
  to the authenticated staff member.
- **Rate limiting** is in-memory per instance, adequate only for the
  single-instance deployment.
