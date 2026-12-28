# CLINOVA Spatial Intelligence: Implementation Plan

Branch: `feature/clinova-spatial` (created from `main` @ `a087189`). Nothing is pushed to `main`.

## 1. What the repository actually contains (inspection results)

| Area | Finding | Consequence |
|---|---|---|
| Frontend | React 19 + TS + Vite 8 + Tailwind 4 + zustand + react-router 7 + three/@react-three. Design tokens in `frontend/src/index.css` (`midnight-navy`, `cobalt-blue`, `bright-red`, `soft-white`, `cool-grey`). Shared form primitives in `components/ui/Form.tsx`. | Reuse tokens and primitives. No new UI framework. |
| Existing Spatial Studio | `features/command/CommandSpatialPage.tsx` + `components/spatial/FloorPlanEditor.tsx` + `store/useSpatialStore.ts`. Entirely `localStorage`, labelled demo. | Left untouched. New backend-connected studio is added next to it. |
| Existing mobile page | `features/spatial-studio/MobileSpatialMappingPage.tsx` on `/spatial-map/:mappingToken`. Camera preview + manual labels, no backend. | Spatial-owned. Replaced by the real AR Pencil PWA at the same route. |
| Authentication | **There is no real authentication.** `ProtectedRoute` is a client-side role flag (its own comment says so). The backend has no Firebase Auth and no `FIREBASE_*` variables; dashboard routes are gated only by an optional `x-clinova-staff-token`. | The spatial service cannot "reuse existing auth" because none exists. It ships its own pluggable `AuthProvider` (API keys with role + hospital scope; mapping-session tokens). Firebase ID token verification is a documented extension point, not implemented. |
| Firestore | `@google-cloud/firestore` through Application Default Credentials (not `firebase-admin`). Collections are flat, `hospitalId` on every document, `clinova_*` or plain names (`hospitals`, `appointments`, `audit_logs`, ...). | Same client and ADC. Spatial collections use a `spatial_` prefix so they cannot collide with the core app. |
| Cloud Storage | Not used by the main app. | Spatial service owns the bucket usage (`SPATIAL_STORAGE_BUCKET`). |
| Backend | Express 4, zod 4, ESM + NodeNext, `tsc -b`, `tsx watch`. Hospital isolation by `hospitalId` and Socket.IO rooms `hospital:<id>`. | Spatial service mirrors these conventions. |
| Realtime | Socket.IO lives inside the core backend (`services/realtime.ts`), same origin as the frontend. | The spatial service does not run a second Socket.IO server. It publishes events to the core app through a webhook adapter and exposes a pull endpoint. |
| Docker / deploy | Root `Dockerfile` builds frontend + backend into one `clinova` Cloud Run service. Docs use placeholders for project and region. | Spatial service gets its own `services/spatial-service/Dockerfile` and scripts. The root Dockerfile is not changed. |
| Env | `.env.example` at root, ADC, Secret Manager for tokens. | Spatial service has its own `.env.example`. |

## 2. Reusable components

- Design tokens, `PrimaryButton`, `SecondaryButton`, `TextInput`, `DemoBadge`.
- `lucide-react` icons, `zustand`, `react-router-dom`, `three` (AR rendering).
- Existing Firestore ADC pattern and `hospitalId` isolation convention.
- `rateLimit` middleware idea (re-implemented inside the service so it deploys alone).

## 3. New modules

### `services/spatial-service` (Node + TS + Express + Zod)
```
src/config        env parsing
src/middleware    auth, rate limit, errors, request logging
src/models        zod schemas + TS types
src/repositories  generic Store (memory | Firestore), ObjectStore (memory | GCS)
src/services      mapping (sessions), spatial (hierarchy, maps), anchors,
                  validation (graph validation), navigation (Dijkstra + directions),
                  events (webhook adapter), demo (seed)
src/routes        /health /ready /api/v1/*
tests             node:test + supertest-free (http against in-memory app)
```

### Frontend (inside the existing app)
- `services/spatialApi.ts`: typed client for the spatial service.
- `features/spatial-studio/SpatialStudioPage.tsx` (route `/hospital/command/spatial-studio`, alias `/spatial-studio`): hierarchy, floor plan upload and calibration, graph review, validation, publish, sessions, route simulation.
- `features/spatial-studio/MobileSpatialMappingPage.tsx` (rewritten): AR Pencil PWA with capability detection, WebXR (hit-test) mode, camera/manual fallback, QR anchors, save/resume, submit.
- `public/manifest.webmanifest` + minimal service worker for installability.
- One route addition in `AppRouter.tsx`. No other shared file is edited.

## 4. Data model (Firestore, all documents carry `hospitalId`)

| Collection | Purpose |
|---|---|
| `spatial_buildings` | Building per hospital. |
| `spatial_floors` | Floor: level, elevation (m), height (m), plan asset, scale (m/px), orientation. |
| `spatial_maps` | Working map per building. Status workflow, `publishedVersion`, `draftRevision`. |
| `spatial_waypoints` | Graph nodes (waypoint, junction, door, turn, elevator, stairs, ramp, entrance, exit, destination). |
| `spatial_edges` | Directed/bidirectional edges with distance, direction, traversal, accessibility, restriction. |
| `spatial_destinations` | Named, searchable destinations bound to a node. |
| `spatial_anchors` | QR, floor-relative, building-relative, GPS, camera-session, AR provider anchors. |
| `spatial_map_versions` | Immutable published snapshots (graph embedded). |
| `spatial_mapping_sessions` | Hashed session tokens, expiry, revocation, draft payload. |
| `spatial_assets` | Metadata for floor plans and photos (bytes live in Cloud Storage). |
| `spatial_audit_logs` | Append-only audit trail. |

Relation to core records: `hospitalId` is the same identifier as the core `hospitals` document. The spatial service never writes to core collections.

## 5. API (v1)

Documented in full in `docs/SPATIAL_API_CONTRACT.md`. Summary: health/ready, hospitals→buildings→floors, maps CRUD + validate/submit/approve/reject/publish/rollback/graph, mapping sessions (create/get/revoke/draft/submit), anchors (create/resolve), waypoints, pathways, destinations, assets, `routes/calculate`, events.

## 6. Cloud Run architecture

One stateless service `clinova-spatial-service`, region `asia-south1`, project `voyagehack-2` (values supplied by the user; they are **not verified** against `gcloud` from this machine). ADC via the runtime service account, which needs `roles/datastore.user` and `roles/storage.objectAdmin` on the bucket. Secrets (API keys) come from Secret Manager. CORS limited to the CLINOVA frontend origin. The main `clinova` service is never touched.

## 7. Deployment requirements

`gcloud` authenticated for `voyagehack-2`, Artifact Registry repo, Firestore in Native mode (exists, used by core), a Cloud Storage bucket, Secret Manager secret for `SPATIAL_API_KEYS`, service-account IAM bindings. Deployment is gated on these being confirmed (see `docs/spatial/DEPLOYMENT.md`).

## 8. Known AR and browser limitations

- WebXR immersive AR (`immersive-ar` + `hit-test`) works on Chrome for Android with ARCore. **iOS Safari does not support WebXR AR.** iOS gets the camera + floor-relative fallback.
- WebXR needs HTTPS and a user gesture. Camera needs HTTPS.
- WebXR anchors (`XRAnchor`) are session-scoped. They are **not** persistent across sessions. Persistence is provided only by QR anchors that carry an opaque id and a stored transform.
- ARCore Cloud Anchors are an adapter interface only. Not implemented.
- GPS is facility-level. It is stored as metadata and never used to infer a room or floor.
- Fallback mode is 2D floor-relative authoring over a camera view; it is labelled as such and never as AR.
