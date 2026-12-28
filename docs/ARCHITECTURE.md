# CLINOVA — Architecture

## Overview

CLINOVA is a React + TypeScript frontend (Vite) with a minimal Express +
Socket.IO backend, both served from **one Cloud Run service**. The backend
exists for exactly one reason: to receive real Vapi webhook events for the
existing CLINOVA Reception assistant and imported Twilio number, persist
them, and push them to the CLINOVA Command dashboard in real time.

Everything else in the product — hospital onboarding, AirGent deployment
configuration, Spatial Studio, the patient app, and the call simulator — is
a frontend-only demonstration backed by `localStorage`, exactly as it was
before this backend was added. **This is deliberate.** The brief was to
connect one real, high-value flow, not to rebuild a hospital management
system.

## Why a single Cloud Run service

The frontend and backend are deployed together so that:

- The frontend's REST calls and Socket.IO connection are always same-origin
  — no CORS configuration drift between environments.
- Vapi only needs one webhook URL to remember.
- There's exactly one moving part to deploy, monitor, and roll back.

The tradeoff: the backend and frontend release together. For a single-team
hackathon MVP this is the right simplicity/complexity tradeoff. A larger
product would likely split them.

## Request flow

```mermaid
flowchart TB
    subgraph Caller["Patient"]
        Phone["Real phone call"]
    end

    subgraph Telephony["Telephony + Voice AI (reused, not rebuilt)"]
        Twilio["Twilio imported number"]
        Vapi["Vapi - CLINOVA Reception assistant"]
    end

    subgraph CloudRun["Google Cloud Run - single service: clinova"]
        direction TB
        Express["Express app\n(serves built frontend + REST API)"]
        Webhook["POST /api/vapi/webhook\nBearer-token authenticated"]
        Socket["Socket.IO server\n(same HTTP server)"]
        Express --- Webhook
        Express --- Socket
    end

    subgraph GCP["Other GCP services"]
        Firestore[("Firestore\nclinova_call_sessions\nclinova_call_events")]
        SecretMgr["Secret Manager\nclinova-vapi-webhook-token"]
        ArtifactReg["Artifact Registry\nclinova-images"]
    end

    subgraph Browser["CLINOVA Command - evaluator's browser"]
        Dashboard["Call Centre dashboard\n(Live Calls panel)"]
    end

    Phone --> Twilio --> Vapi
    Vapi -- "server webhook events\nstatus-update / transcript /\nend-of-call-report" --> Webhook
    Webhook -- "idempotent upsert" --> Firestore
    Webhook -- "broadcast" --> Socket
    Socket -- "WebSocket\nclinova:call:* events" --> Dashboard
    Dashboard -- "REST recovery on\nload + reconnect" --> Express
    Express -- "read" --> Firestore
    CloudRun -. "runtime service account\nreads at deploy/startup" .-> SecretMgr
    ArtifactReg -. "image pulled by Cloud Run" .-> CloudRun
```

The dashboard also calls `GET /api/calls` / `GET /api/calls/active` on load
and on every Socket.IO reconnect, so call history survives a page refresh —
it never depends on in-memory state alone.

Source for this diagram: [`diagrams/architecture.mmd`](../diagrams/architecture.mmd).

## Call lifecycle, step by step

```mermaid
sequenceDiagram
    participant P as Patient (phone)
    participant T as Twilio
    participant V as Vapi (CLINOVA Reception)
    participant B as CLINOVA Backend (Cloud Run)
    participant F as Firestore
    participant D as CLINOVA Command (browser)

    P->>T: Calls imported number
    T->>V: Connects call
    V->>B: POST /api/vapi/webhook (status-update: ringing)
    B->>B: Verify Bearer token
    B->>F: upsertCallSession (idempotent, keyed on call.id)
    B-->>D: Socket.IO: clinova:call:incoming
    D->>D: Show incoming call, masked number

    V->>B: status-update: in-progress
    B->>F: upsertCallSession (status)
    B-->>D: clinova:call:active

    loop During conversation
        V->>B: transcript (partial/final)
        B->>F: merge transcript (dedupe partials)
        B-->>D: clinova:transcript:updated
        V->>B: speech-update
        B-->>D: clinova:assistant:speaking
    end

    P->>T: Hangs up
    V->>B: status-update: ended
    B->>F: upsertCallSession (status: completed, terminal-protected)
    B-->>D: clinova:call:completed

    V->>B: end-of-call-report (duration, summary, cost)
    Note over B,F: Enriches the SAME session - never creates a second one.
    B->>F: upsertCallSession (duration, summary, endedReason)
    B-->>D: clinova:call:completed (enriched)

    D->>B: GET /api/calls (on load / reconnect)
    B->>F: query recent + active sessions
    F-->>B: call history
    B-->>D: sessions[]
    Note over D: Dashboard survives a refresh - Firestore is the source of truth, not in-memory state.
```

Source: [`diagrams/call-lifecycle.mmd`](../diagrams/call-lifecycle.mmd).

## Call session states

See [`STATE_MACHINE.md`](./STATE_MACHINE.md) for the full state diagram and
the reliability rules (idempotency, out-of-order protection, transcript
deduplication) that back it.

## Backend components

| File | Responsibility |
|---|---|
| `backend/src/index.ts` | Express app, static frontend serving with SPA fallback, Socket.IO attachment, graceful shutdown on SIGTERM/SIGINT. |
| `backend/src/routes/vapiWebhook.ts` | `POST /api/vapi/webhook` — auth, payload validation, per-message-type handling. |
| `backend/src/routes/calls.ts` | `GET /api/calls`, `/api/calls/active`, `/api/calls/:callId`. |
| `backend/src/routes/health.ts` | `GET /api/health` (liveness), `/api/ready` (liveness + Firestore reachability), `/api/config/public`. |
| `backend/src/services/firestore.ts` | Idempotent call-session upserts, out-of-order protection, event-history recording. |
| `backend/src/services/realtime.ts` | Typed Socket.IO broadcast helper. |
| `backend/src/services/hospital.ts` | Resolves the hospital from Vapi's `assistantId`/`phoneNumberId` — never from caller-supplied input. Phone number masking. |
| `backend/src/services/tools.ts` | The eight Vapi function tools (patient lookup, availability, booking, rescheduling, department info, queue, administrative status, staff escalation), Zod-validated, using trusted call context. |
| `backend/src/services/domainStore.ts` | Firestore access for hospitals, patients, appointments (transactional booking), patient journeys, escalations, knowledge documents, tool-execution idempotency and audit logs. |
| `backend/src/services/guard.ts` | CLINOVA Guard: deterministic emergency-language rules that raise one emergency escalation per call. |
| `backend/src/services/vertexAi.ts` | Vertex AI (Google Gen AI SDK, Vertex mode): grounded answers from approved documents and Zod-validated call intelligence. |
| `backend/src/services/postCall.ts` | Background post-call analysis after the end-of-call report is acknowledged; failure keeps the call record and marks the summary `failed`. |
| `frontend/src/features/command/LiveOperationsPanel.tsx` | Live reception status, call detail with transcript and tool activity, journey stage, escalations with acknowledge/resolve, paginated history. |

### Firestore collections

`clinova_call_sessions`, `clinova_call_events`, `transcripts`, `hospitals`,
`patients`, `appointments`, `patient_journeys`, `escalations`,
`knowledge_documents`, `tool_executions`, `administrative_status`,
`audit_logs`. Every document carries `hospitalId`, and every query filters on
it. (The call collections keep their Round 2 names so existing data stays
readable.)

## Data model

Two Firestore collections, both documented in full in
[`VAPI_INTEGRATION.md`](./VAPI_INTEGRATION.md):

- `clinova_call_sessions` — one document per call, keyed by the Vapi call
  ID. Upserts are idempotent; a terminal status (`completed`/`failed`) can
  never be reverted by a later, out-of-order event for the same call.
- `clinova_call_events` — an append-only audit trail of webhook deliveries,
  keyed by a deterministic hash of `(callId, type, timestamp, content)` so
  exact-duplicate webhook retries don't create duplicate rows.

## What is real vs. simulated

| Area | Status |
|---|---|
| Vapi webhook → Firestore → Socket.IO → dashboard | **Real.** Automated webhook/lifecycle/Socket.IO verification passed against the live deployment (see [`ROUND2_SUMMARY.md`](./ROUND2_SUMMARY.md#verification-evidence)); the real phone-call test itself is the one remaining step — see [`ROUND2_DEMO_RUNBOOK.md`](./ROUND2_DEMO_RUNBOOK.md). |
| Call Centre "Simulator" panel | Frontend-only, `localStorage`-backed, explicitly labelled `SIMULATOR`. Unchanged from before the backend existed. |
| Hospital onboarding, AirGent deployment, Spatial Studio, patient app | Frontend-only demonstration, `localStorage`-backed. Not connected to any backend. |
| Mobile spatial mapping page (`/spatial-map/:token`) | Exists, but nothing currently generates a link/QR code to it from the desktop Spatial Studio — a known, documented gap, not a working AR Pathway Studio. See [`ROUND3_PLAN.md`](./ROUND3_PLAN.md#priority-3--ar-pathway-studio) for the plan to close this. |

## What's next

[`ROUND2_SUMMARY.md`](./ROUND2_SUMMARY.md) documents exactly what was
built and verified this round, with evidence. [`ROUND3_PLAN.md`](./ROUND3_PLAN.md)
covers what's planned next, in priority order, with honest complexity
notes for each item.
