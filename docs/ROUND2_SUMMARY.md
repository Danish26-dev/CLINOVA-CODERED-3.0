# Round 2 — What Was Actually Built

This is an honest accounting, not a highlight reel. Every claim below maps
to a specific file or a specific verification step that was actually run —
see [Verification evidence](#verification-evidence) at the bottom.

## Goal for Round 2

Round 1 delivered a complete frontend-only prototype: landing page,
hospital onboarding, CLINOVA Command, a patient app, a Spatial Studio, and
a call simulator — all `localStorage`-backed, no backend. Round 2's goal
was narrow and deliberate: **take one real, high-value flow and make it
actually work end to end**, rather than build out more frontend surface
area.

The chosen flow:

```
Patient calls the existing Twilio number
  → existing Vapi "CLINOVA Reception" assistant answers
  → a new backend receives Vapi's webhook events
  → persists them reliably
  → pushes them to CLINOVA Command in real time
  → the dashboard survives a page refresh
```

## What was built

### 1. A minimal backend (`backend/`)

Node.js + TypeScript + Express + Socket.IO + `@google-cloud/firestore`.
Not a general hospital-management backend — just enough to receive, trust,
persist, and broadcast real Vapi events. See
[`ARCHITECTURE.md`](./ARCHITECTURE.md) for the full component breakdown.

### 2. The Vapi webhook (`POST /api/vapi/webhook`)

Bearer-token authenticated. Handles `status-update`, `transcript`,
`speech-update`, `conversation-update`, `end-of-call-report`, and provider
failures (`hang`, `provider.failed`). Deliberately does **not** handle
`tool-calls` — no backend tools are registered on the assistant, and
fabricating a tool response was explicitly out of scope. Full event-by-event
behaviour: [`VAPI_INTEGRATION.md`](./VAPI_INTEGRATION.md).

### 3. A real state machine with reliability guarantees

Documented in full in [`STATE_MACHINE.md`](./STATE_MACHINE.md):

- **Idempotent** session upserts keyed on Vapi's own `call.id` — a retried
  webhook delivery never creates a duplicate session.
- **Out-of-order protection** — a terminal call (`completed`/`failed`)
  can never be reverted to a non-terminal status by a late event.
- **Transcript deduplication** — repeated `partial` transcript updates for
  the same utterance replace each other in place; only the `final` becomes
  a permanent line.

### 4. Firestore persistence

Two collections — `clinova_call_sessions` (one document per call) and
`clinova_call_events` (an append-only webhook delivery audit trail,
deduplicated by a deterministic event ID). This is what makes the dashboard
survive a browser refresh: history is read from Firestore via
`GET /api/calls`, not trusted to in-memory state.

### 5. Real-time delivery to CLINOVA Command

`useLiveCallStore` (frontend) connects over Socket.IO, listens for
`clinova:call:*` / `clinova:transcript:updated` events, and renders them in
a new **Live Calls** panel on the Call Centre page — explicitly badged
`VAPI + TWILIO`, kept entirely separate from the pre-existing
`SIMULATOR` panel so the two can never be confused. Automatic reconnection
and a REST-based recovery fetch on every reconnect mean a dropped
WebSocket (Cloud Run's connections can be interrupted) doesn't lose state.

### 6. Dockerization and Cloud Run deployment

A multi-stage Dockerfile builds the frontend and backend into one minimal,
non-root runtime image, serving both from a single Cloud Run service.
Deployed with a dedicated, least-privilege runtime service account
(Firestore access + access to exactly one Secret Manager secret — no
broad Owner/Editor role). Full steps: [`GCP_DEPLOYMENT.md`](./GCP_DEPLOYMENT.md).

## Verification evidence

What was actually run and observed, not assumed:

| Check | Result |
|---|---|
| Backend typecheck (`tsc -b`) | Passes, zero errors. |
| Local Docker build + run | Image built successfully; container started and served the frontend correctly after fixing a real static-asset path bug found during this test (documented below). |
| `GET /api/health`, `/api/ready` | Both return expected shapes against the live deployment; `/api/ready` confirms real Firestore connectivity, not a mocked response. |
| SPA fallback on deep routes (`/hospital/command`, `/patient/home`) | Both return 200 with the real app shell, not a 404, on direct navigation — verified against the deployed URL. |
| Webhook auth | A request with no `Authorization` header returns `401` against the live deployment. |
| Valid webhook delivery | A test fixture is accepted (`200`) and the resulting session is retrievable via `GET /api/calls` — verified against real Firestore, not a stub. |
| Full call lifecycle (ringing → in-progress → transcript dedup → completed → out-of-order protection) | All 8 assertions in `backend/scripts/full-lifecycle-test.mjs` pass against the live deployment. |
| Socket.IO real-time broadcast | A webhook-triggered event was received by a live Socket.IO client connected to the deployed service, over a real WebSocket transport (not degraded to polling). |
| Secret leakage check | The deployed frontend's JS bundle was fetched and searched for the webhook token — not present. |
| **Real phone call through Twilio → Vapi → this backend** | **Not yet performed.** This requires configuring the existing Vapi assistant's Server URL to point at the deployed webhook (a dashboard action only the project owner can perform) and dialing the real number. See [`ROUND2_DEMO_RUNBOOK.md`](./ROUND2_DEMO_RUNBOOK.md) for the exact checklist to run when this happens. |

### A real bug found and fixed during this work

Local Docker testing (Phase 10 of the deployment plan) caught a genuine
path-resolution bug: the backend computed its static-frontend path as two
directories up from `dist/`, which happened to work by coincidence in an
ad-hoc local test but was wrong for the actual Docker image layout (where
`dist/` and `public/` are siblings). The container served the API but not
the frontend until this was fixed. This is exactly why Phase 10 (test the
container locally before deploying) exists, rather than deploying straight
from a Dockerfile that merely "looks right."

## What was explicitly *not* done in Round 2

Kept out of scope on purpose, not forgotten:

- No new hospital-management backend beyond what the call flow needed.
- No department/zone-assignment UI for AirGent deployment (the data model
  supports it; no screen exists yet).
- No AR Pathway Studio (QR/link generation from desktop Spatial Studio to
  the mobile mapping page, WebXR support) — only the manual-waypoint mobile
  mapping page itself exists, unlinked.
- No backend tool handlers for the Vapi assistant.
- No multi-instance Socket.IO fan-out — this deployment intentionally runs
  `--max-instances=1` (see [`GCP_DEPLOYMENT.md`](./GCP_DEPLOYMENT.md) for why).

See [`ROUND3_PLAN.md`](./ROUND3_PLAN.md) for what addressing these would
involve.
