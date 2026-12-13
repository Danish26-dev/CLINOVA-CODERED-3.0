# CLINOVA

**Voice-first autonomous hospital operations — CODE RED '26, Cassette Labs
track, PS 01.**

A patient calls once. CLINOVA Reception (Vapi + Twilio) answers, and this
repository's backend turns that real call into a live, persisted record on
the CLINOVA Command dashboard — in real time, surviving a page refresh.

> **Evaluator quick links:** [Architecture](#architecture) ·
> [Call lifecycle](#call-lifecycle) ·
> [What's real vs. simulated](#whats-real-vs-simulated) ·
> [Round 2 summary](#round-2--what-was-built) ·
> [Round 3 plan](#round-3--whats-next) ·
> [Run it locally](#running-locally) ·
> [Docker](#docker) · [Deployment](#deployment) ·
> [Full docs](#documentation)

---

## What this is

CLINOVA is a hospital-operations product concept: a voice-first reception
agent plus five specialised "AirGents" (ARRIVA, NAVIX, CONSULTA, SERVIX,
CONTINUA) that coordinate a patient's journey from the first phone call
through arrival, consultation, diagnostics, and follow-up.

This repository contains:

1. A full **React + TypeScript frontend** (Vite) — the landing page,
   hospital onboarding flow, CLINOVA Command operational dashboard, a
   patient-facing app, and a Spatial Studio for mapping hospital floor
   plans. Most of this is a **frontend-only demonstration**, backed by
   `localStorage`, exactly as built for Round 1.
2. A **minimal Express + Socket.IO backend** (`server/`), added for Round 2,
   whose only job is to receive real **Vapi** webhook events for the
   existing **CLINOVA Reception** assistant and imported **Twilio** number,
   persist them to **Firestore**, and broadcast them to the dashboard in
   real time.

The backend was scoped deliberately narrowly: connect one real,
demonstrable flow end to end, rather than rebuild a hospital management
system. See [What's real vs. simulated](#whats-real-vs-simulated) below for
an honest accounting of what is live versus what remains a frontend demo.

## Architecture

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
    Vapi -- "server webhook events" --> Webhook
    Webhook -- "idempotent upsert" --> Firestore
    Webhook -- "broadcast" --> Socket
    Socket -- "WebSocket events" --> Dashboard
    Dashboard -- "REST recovery on\nload + reconnect" --> Express
    Express -- "read" --> Firestore
    CloudRun -. "reads at deploy/startup" .-> SecretMgr
    ArtifactReg -. "image pulled by Cloud Run" .-> CloudRun
```

The frontend and backend are deployed as **one Cloud Run service** — the
same Express process serves the built frontend's static files (with an SPA
fallback so client-side routes survive a refresh), the REST API, the Vapi
webhook, and the Socket.IO server.

### Call lifecycle

```mermaid
sequenceDiagram
    participant P as Patient (phone)
    participant V as Vapi (CLINOVA Reception)
    participant B as CLINOVA Backend (Cloud Run)
    participant F as Firestore
    participant D as CLINOVA Command (browser)

    P->>V: Calls, via Twilio
    V->>B: status-update: ringing
    B->>F: upsertCallSession (idempotent)
    B-->>D: clinova:call:incoming
    V->>B: status-update: in-progress
    B-->>D: clinova:call:active
    loop conversation
        V->>B: transcript (partial/final, deduplicated)
        B-->>D: clinova:transcript:updated
    end
    V->>B: status-update: ended
    B->>F: status = completed (terminal-protected)
    B-->>D: clinova:call:completed
    V->>B: end-of-call-report (enriches same session)
    D->>B: GET /api/calls (on load/reconnect)
    Note over D: Survives a refresh - Firestore is the source of truth.
```

Full diagrams (including the state machine for call status transitions):
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) and
[`docs/STATE_MACHINE.md`](./docs/STATE_MACHINE.md). Mermaid source files
for both diagrams above:
[`diagrams/architecture.mmd`](./diagrams/architecture.mmd),
[`diagrams/call-lifecycle.mmd`](./diagrams/call-lifecycle.mmd). GitHub
renders the `mermaid` code blocks above automatically; the raw `.mmd`
files can also be rendered at [mermaid.live](https://mermaid.live).

## What's real vs. simulated

| Area | Status |
|---|---|
| Vapi webhook → Firestore → Socket.IO → CLINOVA Command "Live Calls" panel | **Real**, once the existing Vapi assistant's Server URL is pointed at this backend (see [`docs/VAPI_INTEGRATION.md`](./docs/VAPI_INTEGRATION.md)). Verified against automated webhook/lifecycle/Socket.IO tests; see [`docs/ROUND2_DEMO_RUNBOOK.md`](./docs/ROUND2_DEMO_RUNBOOK.md) for the real-phone-call checklist. |
| Call Centre **Simulator** panel | Frontend-only, explicitly labelled `SIMULATOR`, unchanged from Round 1. Never mixed with real call data in the UI. |
| Hospital onboarding, AirGent deployment config, Spatial Studio, patient app | Frontend-only demo, `localStorage`-backed. Not connected to any backend. |
| Mobile spatial mapping page (`/spatial-map/:token`) | Exists and works as a manual-waypoint + camera-preview page, but nothing currently generates a link/QR code to it from the desktop Spatial Studio. Not a working "AR Pathway Studio" yet — a known, documented gap. |
| AirGent department/zone assignment UI | The data model supports it (`assignedDepartmentIds`, `assignedZoneIds`); no UI exists yet to set it during onboarding. |

## Round 2 — what was built

Round 1 delivered the full frontend-only prototype. Round 2's scope was
deliberately narrow: take one real, demonstrable flow — a phone call
through the existing Vapi/Twilio setup — and make it actually work end to
end, with real persistence and real-time delivery, instead of adding more
frontend surface area.

- A minimal Express + Socket.IO backend receiving real Vapi webhook events.
- Idempotent, out-of-order-protected Firestore persistence (full state
  machine: [`docs/STATE_MACHINE.md`](./docs/STATE_MACHINE.md)).
- Real-time delivery to a new "Live Calls" panel in CLINOVA Command,
  explicitly separate from the existing simulator.
- Dockerized and deployed to Cloud Run with least-privilege IAM.

Full write-up, including exactly what was verified and how:
[`docs/ROUND2_SUMMARY.md`](./docs/ROUND2_SUMMARY.md).

## Round 3 — what's next

In priority order: complete the real-phone-call verification (the one
remaining step that needs a human to configure Vapi's dashboard and dial
the number), then photo-based AirGent deployment, then the AR Pathway
Studio (QR/link generation + WebXR support for the existing mobile mapping
page), then multi-instance realtime if usage ever requires it. Full
reasoning and complexity notes for each: [`docs/ROUND3_PLAN.md`](./docs/ROUND3_PLAN.md).

## Tech stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, Framer Motion,
  React Three Fiber / three.js (the hero's sculptural AirGent Ensemble and
  the Spatial Studio's 3D Journey Atlas), React Router, Zustand,
  socket.io-client.
- **Backend:** Node.js, TypeScript, Express, Socket.IO,
  `@google-cloud/firestore`.
- **Infrastructure:** Docker (multi-stage build), Google Cloud Run,
  Firestore (Native mode), Secret Manager, Artifact Registry.

## Running locally

### Frontend only (no backend, matches how Round 1 worked)

```bash
npm install
npm run dev
```

Opens on `http://localhost:5173`. Everything except the "Live Calls" panel
in Call Centre works exactly as before — it's all `localStorage`-backed.

### Full stack (frontend + backend + Firestore)

```bash
# 1. Backend
cd server
npm install
cp ../.env.example ../.env   # then edit .env — see below
npm run build
npm start                    # or: npm run dev (tsx watch)

# 2. Frontend, in a second terminal
cd ..
npm install
npm run dev
```

Required environment variables (see [`.env.example`](./.env.example) for
the full annotated list):

- `VAPI_WEBHOOK_BEARER_TOKEN` — any value for local testing; a real
  high-entropy secret in production (via Secret Manager — see
  [`docs/GCP_DEPLOYMENT.md`](./docs/GCP_DEPLOYMENT.md)).
- Firestore access — locally, run `gcloud auth application-default login`
  once, or set `GOOGLE_APPLICATION_CREDENTIALS` to a local service-account
  key file (never commit that file). Without it, `/api/ready` reports
  `firestore: unavailable` and the webhook still accepts requests but can't
  persist anything — this is a visible, logged state, not a silent
  fallback.

## Docker

```bash
npm run docker:build   # docker build -t clinova:local .
npm run docker:run      # docker run --rm -p 8080:8080 --env-file .env clinova:local
npm run docker:test     # node server/scripts/smoke-test.mjs, against the running container
```

Full details, including how to give the container Firestore access
locally: [`docs/DOCKER.md`](./docs/DOCKER.md).

## Deployment

Deployed as a single Cloud Run service. Full step-by-step commands (APIs to
enable, Firestore setup, Artifact Registry, Secret Manager, the runtime
service account, and the `gcloud run deploy` invocation) are in
[`docs/GCP_DEPLOYMENT.md`](./docs/GCP_DEPLOYMENT.md). No real GCP project ID
or live service URL is committed to this repository — retrieve your own
deployed URL with:

```bash
gcloud run services describe clinova --region=<your-region> --format="value(status.url)"
```

## Connecting the existing Vapi assistant

This repository **reuses** the existing CLINOVA Reception assistant and
imported Twilio number — it does not create a new assistant, buy a new
number, or change the voice/model/transcriber configuration. Only the
assistant's **Server URL** and its Bearer Token credential point at this
backend. Full steps: [`docs/VAPI_INTEGRATION.md`](./docs/VAPI_INTEGRATION.md).

## Documentation

| Doc | Covers |
|---|---|
| [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) | System design, component responsibilities, data model, embedded architecture/sequence diagrams, what's real vs. simulated. |
| [`docs/STATE_MACHINE.md`](./docs/STATE_MACHINE.md) | The call-session status state diagram and the reliability rules (idempotency, out-of-order protection) behind it. |
| [`docs/VAPI_INTEGRATION.md`](./docs/VAPI_INTEGRATION.md) | Webhook endpoint, Vapi dashboard setup, events handled, security, troubleshooting. |
| [`docs/DOCKER.md`](./docs/DOCKER.md) | Build, run, and verify the container locally. |
| [`docs/GCP_DEPLOYMENT.md`](./docs/GCP_DEPLOYMENT.md) | Full `gcloud` deployment walkthrough, IAM, cost notes. |
| [`docs/ROUND2_DEMO_RUNBOOK.md`](./docs/ROUND2_DEMO_RUNBOOK.md) | The exact checklist for a live demo, including the real-phone-call test. |
| [`docs/ROUND2_SUMMARY.md`](./docs/ROUND2_SUMMARY.md) | What was actually built and verified in Round 2, with evidence. |
| [`docs/ROUND3_PLAN.md`](./docs/ROUND3_PLAN.md) | What's planned next, in priority order, with real complexity notes. |

## Project structure

```
CLINOVA_LANDING/
├── src/                      # Frontend (React + TypeScript)
│   ├── app/                  # Router, layouts, route protection
│   ├── components/           # Landing page sections, 3D scenes, shared UI
│   ├── features/             # Page-level feature modules (onboarding, Command, patient app, ...)
│   ├── store/                # Zustand stores (app state, simulator, live calls, spatial, onboarding)
│   ├── services/             # localStorage persistence, REST client, Socket.IO client
│   ├── models/                # Shared TypeScript data model
│   ├── data/demo/             # Fictional seed data
│   └── lib/                   # Brand tokens and static content
├── server/                    # Backend (Node.js + TypeScript + Express)
│   ├── src/routes/            # Vapi webhook, REST API, health/readiness
│   ├── src/services/          # Firestore, Socket.IO broadcast, hospital resolution
│   ├── src/types/             # Vapi payload types, internal call-session model
│   └── scripts/               # Smoke/lifecycle/Socket.IO verification scripts
├── docs/                       # Architecture, state machine, Vapi setup, Docker, GCP, demo runbook, Round 2/3 writeups
├── diagrams/                   # Mermaid source for the diagrams embedded in README.md and docs/
├── Dockerfile                  # Multi-stage build: frontend + backend → one runtime image
└── docker-compose.yml           # Local development convenience
```

## Known limitations

- Socket.IO realtime state is scoped to a single Cloud Run instance
  (`--max-instances=1`) for this MVP — Firestore is the real source of
  truth for history, but live broadcast delivery doesn't yet span multiple
  instances. See [`docs/GCP_DEPLOYMENT.md`](./docs/GCP_DEPLOYMENT.md) for
  the reasoning.
- No backend tools are registered on the Vapi assistant; `tool-calls`
  webhook events are intentionally not handled.
- The AR Pathway Studio (QR/link generation from desktop to the mobile
  mapping page, WebXR support) is not implemented — only the manual-waypoint
  mobile mapping page itself exists.
- Department/zone assignment during AirGent onboarding has no UI yet,
  though the underlying data model supports it.

See [`docs/ROUND3_PLAN.md`](./docs/ROUND3_PLAN.md) for how these are
prioritised and what closing each one actually involves.
