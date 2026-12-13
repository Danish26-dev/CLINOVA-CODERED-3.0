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

See [`diagrams/architecture.mmd`](../diagrams/architecture.mmd) for the full
diagram. In short:

```
Patient phone → Twilio (imported number, unchanged)
             → Vapi (CLINOVA Reception assistant, unchanged)
             → POST /api/vapi/webhook  (Cloud Run, Bearer-token authenticated)
             → Firestore (clinova_call_sessions, clinova_call_events)
             → Socket.IO broadcast
             → CLINOVA Command dashboard (browser)
```

The dashboard also calls `GET /api/calls` / `GET /api/calls/active` on load
and on every Socket.IO reconnect, so call history survives a page refresh —
it never depends on in-memory state alone.

## Backend components

| File | Responsibility |
|---|---|
| `server/src/index.ts` | Express app, static frontend serving with SPA fallback, Socket.IO attachment, graceful shutdown on SIGTERM/SIGINT. |
| `server/src/routes/vapiWebhook.ts` | `POST /api/vapi/webhook` — auth, payload validation, per-message-type handling. |
| `server/src/routes/calls.ts` | `GET /api/calls`, `/api/calls/active`, `/api/calls/:callId`. |
| `server/src/routes/health.ts` | `GET /api/health` (liveness), `/api/ready` (liveness + Firestore reachability), `/api/config/public`. |
| `server/src/services/firestore.ts` | Idempotent call-session upserts, out-of-order protection, event-history recording. |
| `server/src/services/realtime.ts` | Typed Socket.IO broadcast helper. |
| `server/src/services/hospital.ts` | Resolves the hospital from Vapi's `assistantId`/`phoneNumberId` — never from caller-supplied input. Phone number masking. |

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
| Vapi webhook → Firestore → Socket.IO → dashboard | **Real.** Verified against the real Vapi/Twilio flow once connected (see the Round 2 demo runbook for the exact test performed). |
| Call Centre "Simulator" panel | Frontend-only, `localStorage`-backed, explicitly labelled `SIMULATOR`. Unchanged from before the backend existed. |
| Hospital onboarding, AirGent deployment, Spatial Studio, patient app | Frontend-only demonstration, `localStorage`-backed. Not connected to any backend. |
| Mobile spatial mapping page (`/spatial-map/:token`) | Exists, but nothing currently generates a link/QR code to it from the desktop Spatial Studio — a known, documented gap, not a working AR Pathway Studio. |
