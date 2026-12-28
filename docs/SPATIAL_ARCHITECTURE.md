# CLINOVA Spatial Intelligence: Architecture

```
Patient call -> CLINOVA Reception (Vapi) -> core backend `clinova` (journey state machine)
                                                 |  POST /api/v1/routes/calculate   (service key, server to server)
                                                 v
Hospital admin -> Spatial Studio (frontend)  -> clinova-spatial-service (Cloud Run)
Staff phone    -> AR Pencil PWA (mapping link) ->   |-- Firestore (existing project, spatial_* collections)
                                                    |-- Cloud Storage (floor plans, photos)
```

| Part | Where | Notes |
|---|---|---|
| Spatial Studio | `frontend/src/features/spatial-studio/SpatialStudioPage.tsx`, route `/hospital/command/spatial-studio` | Buildings, floors, floor-plan upload and calibration, graph editing, mapping links, validation, publish, rollback, route simulation, anchors |
| AR Pencil PWA | `MobileSpatialMappingPage.tsx`, `PencilWorkspace.tsx`, `QuickDeploy.tsx`, route `/spatial-map/:sessionToken` | WebXR hit-test drawing where supported, otherwise a floor-plan mode that is labelled as not AR. Save and resume, QR anchors, submit |
| NAVIX | `services/spatial-service/src/services/navigation` | Deterministic Dijkstra over the published map. Accessible and stair-free routing, restricted-area avoidance, blocked-edge recalculation, structured directions |
| Validation | `services/spatial-service/src/services/validation` | Disconnected destinations, invalid floor transitions, restricted-only reachability, unverified exits, non-floor coordinate frames |
| Service | `services/spatial-service` | Express, Zod, Firestore, Cloud Storage. Stateless. Own API keys and mapping-session tokens |

Boundaries: the spatial service never writes core collections, runs no Socket.IO server, and never calls a language model. The core app owns the patient journey and decides when to ask NAVIX for a route.

Accuracy: AR mode places points on the floor plane found by the device's hit test, and positions are only as good as device tracking. No centimetre accuracy is claimed or measured. Persistence across sessions comes only from QR anchors and the stored floor-relative map, not from AR tracking.

Details: `docs/SPATIAL_API_CONTRACT.md`, `docs/spatial/IMPLEMENTATION_PLAN.md`.
