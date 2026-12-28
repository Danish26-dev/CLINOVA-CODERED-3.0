# CLINOVA

**Voice-first autonomous hospital receptionist — CODE RED '26, Cassette Labs
track, PS 01.**

A patient calls the hospital. CLINOVA Reception (Vapi + Twilio) answers,
books or reschedules appointments through real hospital tools, keeps the
patient's journey in Firestore, escalates urgent calls to staff, and streams
the whole conversation live to the CLINOVA Command dashboard.

> **Evaluator quick links:** [Repository layout](#repository-layout) ·
> [Architecture](#architecture) · [What's real](#whats-real-and-whats-not) ·
> [Verification](#verification) · [Run locally](#running-locally) ·
> [Deploy](#deployment) · [Connect Vapi](#connecting-the-existing-vapi-assistant) ·
> [Docs](#documentation)

---

## Repository layout

```
CLINOVA/
├── frontend/          React + TypeScript (Vite) — landing page, onboarding,
│   │                  CLINOVA Command dashboard, patient app, Spatial Studio
│   └── src/
│       ├── features/command/LiveOperationsPanel.tsx   live calls, transcript, tools, journey, escalations
│       ├── store/useLiveCallStore.ts                  Socket.IO + REST resync state
│       └── services/callsApi.ts, realtimeClient.ts     backend clients
├── backend/           Node.js + TypeScript (Express + Socket.IO)
│   ├── src/routes/        vapiWebhook.ts (events + tool calls), calls.ts (REST), health.ts
│   ├── src/services/      tools.ts, guard.ts, vertexAi.ts, postCall.ts,
│   │                      firestore.ts (calls), domainStore.ts (patients, appointments, …)
│   ├── src/types/         Vapi payloads, call and domain models
│   ├── scripts/           e2e/lifecycle/socket/grounding tests, configure-vapi.mjs
│   └── firestore.indexes.json
├── docs/              architecture, Vapi integration, deployment, security, runbooks
├── diagrams/          Mermaid sources
├── Dockerfile         builds frontend/ and backend/ into one Cloud Run image
└── docker-compose.yml local container run
```

The repository contains code and technical docs only — presentations and
media are kept elsewhere and are git-ignored.

## Architecture

```mermaid
flowchart TB
    Phone["Patient phone call"] --> Twilio["Twilio number"] --> Vapi["Vapi — CLINOVA Reception<br/>(speech, voice, dialogue)"]

    subgraph CloudRun["Google Cloud Run — service: clinova"]
        Webhook["POST /api/vapi/webhook<br/>server events + tool calls"]
        Tools["Hospital tools<br/>(Zod-validated, idempotent)"]
        Guard["CLINOVA Guard<br/>(deterministic safety rules)"]
        Post["Post-call intelligence<br/>(async)"]
        API["REST API + Socket.IO<br/>(hospital rooms)"]
        Static["Built frontend"]
        Webhook --> Tools
        Webhook --> Guard
        Webhook --> Post
    end

    Vapi -- "status / transcript / tool-calls / end-of-call-report" --> Webhook
    Tools -- "results" --> Vapi
    Tools & Guard & Post & Webhook --> Firestore[("Firestore<br/>calls · transcripts · patients · appointments<br/>journeys · escalations · knowledge · audit")]
    Tools -- "grounded answers" --> Vertex["Vertex AI<br/>gemini-3.8-flash"]
    Post -- "structured extraction" --> Vertex
    API --> Dashboard["CLINOVA Command<br/>(browser)"]
    Firestore --> API
```

Vapi owns the real-time voice turn. Vertex AI is called only for grounded
hospital-knowledge answers (inside a tool call) and for post-call analysis —
never for audio. Detailed diagrams: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md),
[`docs/STATE_MACHINE.md`](./docs/STATE_MACHINE.md).

## What's real and what's not

| Area | Status |
|---|---|
| Vapi webhook → Firestore → Socket.IO → CLINOVA Command live panel | **Implemented and tested** with Vapi-format payloads against the deployed service. |
| Hospital tools (lookup, availability, booking, rescheduling, department info, escalation) | **Implemented and tested** against real Firestore. They become callable by the assistant once it is connected ([below](#connecting-the-existing-vapi-assistant)). |
| Vertex AI grounded answers and post-call summaries | **Implemented and tested** with real `gemini-3.8-flash` requests from Cloud Run. |
| CLINOVA Guard emergency escalation + staff acknowledge/resolve | **Implemented and tested.** |
| A real phone call through Twilio → Vapi → this backend | **Pending.** Needs the one-time assistant configuration (Vapi API key or dashboard access), then a dialled call. |
| Multilingual (English / Hindi / Kannada) | Depends on the existing assistant's transcriber/voice settings, which this repo does not change. **Not verified** on a real call yet. Guard includes common Hindi transliterations. |
| Queue status | No live queue feed exists; the tool says so instead of inventing data. |
| Appointment availability | Comes from the hospital's configured slot template in Firestore plus existing bookings. There is no doctor roster or external hospital system integration. |
| Simulator panel, onboarding, AirGent config, Spatial Studio, patient app | Frontend demonstration, `localStorage`-backed, unchanged. The simulator is labelled `SIMULATOR` and never mixed with live calls. |

## Verification

Run against the deployed Cloud Run service (commands in
[`docs/DOCKER.md`](./docs/DOCKER.md) and the script headers):

| Check | Result |
|---|---|
| `backend/scripts/receptionist-e2e-test.mjs` — new-patient booking, returning-patient reschedule, Guard escalation, acknowledge/resolve, idempotent retries, double-booking refusal, Zod validation, masked numbers, hospital isolation, Vertex AI summary | 30/30 pass |
| `backend/scripts/vertex-grounding-test.mjs` — cited answer from approved documents; no invented doctor availability | 4/4 pass |
| `backend/scripts/full-lifecycle-test.mjs` — Round 2 lifecycle and out-of-order protection | 8/8 pass |
| `backend/scripts/prod-socket-test.mjs` — live event over a real WebSocket | pass |
| Frontend build, backend typecheck, Cloud Build image, `/api/health`, `/api/ready` (real Firestore read) | pass |

These tests send the same JSON that Vapi sends. They do not replace a real
phone call.

## Running locally

```bash
# Backend (terminal 1)
cd backend
npm ci
cp ../.env.example ../.env        # edit values; never commit .env
gcloud auth application-default login   # Firestore + Vertex AI via ADC
npm run build && npm start        # or: npm run dev

# Frontend (terminal 2)
cd frontend
npm ci
VITE_BACKEND_URL=http://localhost:8080 npm run dev   # http://localhost:5173
```

Without Google credentials, `/api/ready` reports `firestore: unavailable`
and the webhook refuses to fake persistence. Without Vertex AI variables,
grounded answers fall back to quoting the approved documents verbatim and
post-call summaries are marked `failed` (retry with
`POST /api/calls/:callId/summary/retry`).

## Docker

```bash
docker build -t clinova:local .
docker run --rm -p 8080:8080 --env-file .env clinova:local
node backend/scripts/smoke-test.mjs
```

See [`docs/DOCKER.md`](./docs/DOCKER.md).

## Deployment

One Cloud Run service serves the frontend, REST API, webhook and Socket.IO.
Firestore and Vertex AI use the runtime service account (no key files);
the webhook token comes from Secret Manager. Full commands, IAM roles and
the composite indexes: [`docs/GCP_DEPLOYMENT.md`](./docs/GCP_DEPLOYMENT.md).

```bash
gcloud run services describe clinova --region=<region> --format="value(status.url)"
```

## Connecting the existing Vapi assistant

The repo reuses the existing CLINOVA Reception assistant and Twilio number.
Only its server URL, server messages and tool list change;
`backend/scripts/configure-vapi.mjs` does this (dry run by default) while
leaving voice, model, transcriber and language untouched. Steps and the
tool reference: [`docs/VAPI_INTEGRATION.md`](./docs/VAPI_INTEGRATION.md).

## Documentation

| Doc | Covers |
|---|---|
| [`docs/VAPI_INTEGRATION.md`](./docs/VAPI_INTEGRATION.md) | Endpoint, assistant setup, the eight tools, events, Guard, security, troubleshooting. |
| [`docs/GCP_DEPLOYMENT.md`](./docs/GCP_DEPLOYMENT.md) | APIs, Firestore + indexes, IAM, Secret Manager, Cloud Run deploy. |
| [`docs/SECURITY.md`](./docs/SECURITY.md) | Trust boundaries, data handling, current gaps. |
| [`docs/NAVIX_INTEGRATION.md`](./docs/NAVIX_INTEGRATION.md) | Core ↔ spatial service: on-site journey (ARRIVA → NAVIX → CONSULTA → SERVIX → CONTINUA), endpoints, configuration, signed events, tests. |
| [`docs/SPATIAL_API_CONTRACT.md`](./docs/SPATIAL_API_CONTRACT.md) | Spatial service API contract (owned by the spatial service). |
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | System design and data model. |
| [`docs/STATE_MACHINE.md`](./docs/STATE_MACHINE.md) | Call status transitions and reliability rules. |
| [`docs/DOCKER.md`](./docs/DOCKER.md) | Local container build and tests. |
| [`docs/ROUND2_DEMO_RUNBOOK.md`](./docs/ROUND2_DEMO_RUNBOOK.md) | Live demo checklist. |
| [`docs/ROUND2_SUMMARY.md`](./docs/ROUND2_SUMMARY.md), [`docs/ROUND3_PLAN.md`](./docs/ROUND3_PLAN.md) | Earlier round write-ups. |

## Known limitations

- Socket.IO broadcast runs on a single Cloud Run instance
  (`--max-instances=1`); Firestore remains the source of truth and the
  dashboard resyncs over REST on every reconnect.
- Dashboard REST endpoints are open unless `DASHBOARD_ACCESS_TOKEN` is set;
  the frontend has no staff login that issues that token yet
  ([`docs/SECURITY.md`](./docs/SECURITY.md)).
- Knowledge retrieval passes all approved documents for the hospital to the
  model; it is behind one function so it can be swapped for Vertex AI Search
  or a vector index when the document set grows.
- The AR Pathway Studio and AirGent zone assignment remain as described in
  [`docs/ROUND3_PLAN.md`](./docs/ROUND3_PLAN.md).
