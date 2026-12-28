# Round 2 Demo Runbook

Use this checklist in order. Each step tells you what "pass" looks like.
Stop and fix (or note as a known limitation) rather than skipping ahead.

## Before the demo

- [ ] Confirm the Cloud Run service is deployed and has a known URL
      (`gcloud run services describe clinova --region=<REGION> --format="value(status.url)"`).
- [ ] Confirm the Vapi assistant's Server URL points at
      `<service-url>/api/vapi/webhook` with the Bearer Token credential
      attached (see [`VAPI_INTEGRATION.md`](./VAPI_INTEGRATION.md)).
- [ ] Open the CLINOVA Command dashboard at `<service-url>/hospital/command/call-centre`
      in a browser, logged in as the demo hospital.

## Automated checks (no phone call needed)

```bash
curl <service-url>/api/health
curl <service-url>/api/ready
```

- [ ] `/api/health` returns `{"status":"ok", ...}`
- [ ] `/api/ready` returns `{"status":"ready", "firestore":"connected", ...}`

```bash
curl -i -X POST <service-url>/api/vapi/webhook \
  -H "Content-Type: application/json" \
  -d '{"message":{"type":"status-update","status":"ringing","call":{"id":"test"}}}'
```

- [ ] Returns `401` (no `Authorization` header was sent)

```bash
curl -i -X POST <service-url>/api/vapi/webhook \
  -H "Authorization: Bearer <your-token>" \
  -H "Content-Type: application/json" \
  -d '{"message":{"type":"status-update","status":"ringing","call":{"id":"manual-test-1","customer":{"number":"+919812345678"}}}}'
```

- [ ] Returns `200 {"received": true}`

```bash
curl <service-url>/api/calls/manual-test-1
```

- [ ] Returns a session with `status: "ringing"` and a masked
      `callerNumberMasked` (never the full number)

- [ ] Refresh the Call Centre dashboard in the browser — the test call
      should **not** necessarily still show as active (it's not a real
      call), but `GET /api/calls` having returned it confirms persistence
      survives independently of any open browser tab.

## The real phone test

1. [ ] Open the CLINOVA Command dashboard, Call Centre page, before dialing.
2. [ ] Call the existing Twilio number from a real phone.
3. [ ] Confirm CLINOVA Reception answers (you hear the assistant).
4. [ ] Within a few seconds, confirm the dashboard's **Live Calls** panel
       (badged `VAPI + TWILIO`, distinct from the `SIMULATOR` panel below
       it) shows an incoming call with a masked caller number.
5. [ ] Speak a short, non-sensitive test line (e.g. "I'd like to book an
       appointment with a cardiologist"). Use only fictional patient
       details — never real PHI in a test call.
6. [ ] Confirm the transcript updates in the dashboard as you and the
       assistant speak, without duplicate repeated partial lines.
7. [ ] If speech-update is enabled on the assistant, confirm the
       listening/speaking indicator changes.
8. [ ] End the call.
9. [ ] Confirm the dashboard moves the call to "completed" within a few
       seconds — **before** any summary/duration appears (the end-of-call
       report can arrive slightly later; the dashboard must not wait for
       it to show completed).
10. [ ] Once the end-of-call report arrives, confirm duration and summary
        appear on the same call record (not a second one).
11. [ ] **Refresh the browser tab.** Confirm the completed call is still
        visible in call history — this is the core reliability requirement
        (Firestore-backed, not in-memory-only).
12. [ ] Check Vapi's own webhook delivery log for this call — confirm every
        event shows a `200` response from the backend.

## If something fails

Identify exactly which step failed and why — do not report the integration
as working if any numbered step above did not pass. See
[`VAPI_INTEGRATION.md`](./VAPI_INTEGRATION.md#troubleshooting-failed-webhook-delivery)
for troubleshooting failed webhook delivery specifically.

## Resetting demo data

The frontend's demo/simulator data (hospitals, patients, appointments —
everything **except** real call history, which lives in Firestore) can be
reset from **CLINOVA Command → Settings → Reset Demo Data**. This clears
`localStorage` only; it does not touch Firestore.

To clear real call history from Firestore (e.g. before a judged demo),
delete documents directly from the `clinova_call_sessions` and
`clinova_call_events` collections in the Firestore console, or write a
short script using the same `@google-cloud/firestore` client used in
`backend/src/services/firestore.ts`.
