# CLINOVA Spatial Service: API Contract (v1)

Base path: `/api/v1`. JSON unless stated. The core application integrates over HTTP only and never imports spatial source code.

Service: `clinova-spatial-service` (Cloud Run). Source: `services/spatial-service`.

## 1. Authentication

Every `/api/v1` call is authenticated. Only `GET /health`, `GET /api/spatial/health` and `GET /ready` are public and return no data.

| Credential | Header | Who | Scope |
|---|---|---|---|
| API key | `Authorization: Bearer <key>` | Spatial Studio operators, NAVIX/orchestrator | Role and a list of `hospitalIds` bound to the key |
| Mapping session token | `x-mapping-token: <sessionId>.<secret>` | The phone running AR Pencil | One hospital, building, floor and map; short lived; revocable |

Roles: `admin` (everything, including approve/publish/rollback/demo), `editor` (author and submit), `viewer` (read), `service` (the NAVIX key: **only** `POST /routes/calculate`, `GET /destinations`, `GET /hospitals/:id/buildings`, `GET /buildings/:id/floors`, `GET /events` and `GET /me`. Every other path returns 403, see section 8).

Keys are configured in `SPATIAL_API_KEYS` (JSON array, Secret Manager in production). Hospital ids in a request body or path are never trusted: the caller's key decides which hospitals are reachable, and every record carries `hospitalId`.

> The repository had no real authentication when this service was written (the frontend role gate is client-side only and the backend has no user model). Firebase ID-token verification is **not implemented**. It can be added as another resolver in `src/middleware/auth.ts` once the core app issues tokens. Until then the frontend asks the operator for a Spatial Studio key.

Mapping session tokens are 256-bit random values. Only a SHA-256 hash is stored. The token is returned once at creation. A session may call only the endpoints marked **S** below and only for its own floor.

## 2. Errors

```json
{ "error": { "code": "validation_failed", "message": "Request validation failed", "details": [ { "path": "name", "message": "..." } ] } }
```

| Status | `code` | Meaning |
|---|---|---|
| 400 | `validation_failed`, `invalid_json`, `bad_request` | Body or query failed validation |
| 401 | `unauthorized` | Missing or wrong credential |
| 403 | `forbidden` | Wrong role, wrong hospital, session outside its floor |
| 404 | `not_found` | Unknown id, or an id owned by another hospital |
| 409 | `conflict` | State machine violation, draft revision mismatch, replace not confirmed |
| 410 | `session_expired`, `session_revoked`, `gone` | Link expired or revoked; anchor revoked |
| 413 / 415 | `payload_too_large`, `unsupported_media_type` | Upload limits |
| 422 | `unprocessable` | Semantic error (bad reference, validation failures when approving or publishing; `details` holds the report) |
| 429 | `rate_limited` | Too many requests |

## 3. Units and coordinates

Metres everywhere. Graph coordinates are **floor-relative**: `x` east, `y` north, optional `z` up. Heading is degrees clockwise from `+y`. Floors carry `elevationM` and optional `floorHeightM`, `ceilingHeightM`. Feet and inches are a display preference only.

Coordinate frames: `FLOOR`, `BUILDING`, `AR_SESSION`, `SCREEN`, `GPS`. Only `FLOOR` waypoints can be published. Validation rejects the rest.

## 4. Endpoints

**S** = also callable with a mapping session token (limited to its own floor).

### Health
| Method | Path | Notes |
|---|---|---|
| GET | `/health`, `/api/spatial/health` | `{status:"ok",service,version}` |
| GET | `/ready` | Real reads against Firestore and the bucket. 503 if either fails |

### Hierarchy
| Method | Path | Role |
|---|---|---|
| GET | `/hospitals/:hospitalId/buildings` | any |
| POST | `/hospitals/:hospitalId/buildings` `{buildingId?, name, address?, gps?}` | editor |
| GET | `/buildings/:buildingId/floors` | any |
| POST | `/buildings/:buildingId/floors` `{floorId?, level, name, elevationM, floorHeightM?, ceilingHeightM?, plan?}` | editor |
| PATCH | `/floors/:floorId` | editor |
| GET | `/floors/:floorId/map` **S** | `{floor, map, nodes, edges, destinations, anchors}` for that floor |

`plan` = `{assetId, widthPx, heightPx, metersPerPixel?, orientationDeg}`. `plan.calibrated` is true only when `metersPerPixel` is set.

### Maps and workflow
One working map per building (`map_<buildingId>`), created with the building.

| Method | Path | Role |
|---|---|---|
| POST | `/maps` `{hospitalId, buildingId, name?}` | editor (idempotent) |
| GET | `/maps?hospitalId=&buildingId=` ; `/maps/:mapId` | any |
| GET | `/maps/:mapId/graph` **S** | `{map, floors, nodes, edges, destinations, anchors}` |
| POST | `/maps/:mapId/graph/patch` `GraphPatch` | editor |
| POST | `/maps/:mapId/validate` ; `/pathways/validate {mapId}` | editor. Returns `{validation}` |
| POST | `/maps/:mapId/submit` | editor |
| POST | `/maps/:mapId/approve` | admin. Runs validation, 422 on errors |
| POST | `/maps/:mapId/reject` `{reason}` | admin |
| POST | `/maps/:mapId/publish` `{note?, confirmReplace?}` | admin. 409 if a version is published and `confirmReplace` is not true |
| POST | `/maps/:mapId/archive` | admin |
| POST | `/maps/:mapId/rollback` `{toVersion, confirmReplace:true}` | admin. Republishes an old snapshot as a new version |
| GET | `/maps/:mapId/versions`, `/maps/:mapId/versions/:n` | any / any key |

Map `status`: `DRAFT → SUBMITTED → APPROVED` (or `REJECTED`), `ARCHIVED`. Any edit returns the map to `DRAFT`. Published snapshots are immutable documents in `spatial_map_versions` (`PUBLISHED` or `ARCHIVED`). Version numbers only increase; rollback creates a new version with `rolledBackFrom`.

`GraphPatch`:
```json
{
  "nodes": [{ "id": "G-RECEPTION", "floorId": "…", "type": "RECEPTION", "label": "Reception", "position": {"x":0,"y":12}, "coordinateFrame": "FLOOR", "anchorId": "…", "restricted": false, "verified": true, "positionKnown": true }],
  "edges": [{ "id": "E-1", "fromNodeId": "A", "toNodeId": "B", "bidirectional": true, "traversal": "WALK", "accessible": true, "restricted": false, "distanceM": null }],
  "destinations": [{ "id": "DST-1", "nodeId": "G-RECEPTION", "name": "Reception", "aliases": ["Front desk"], "airgents": ["ARRIVA","NAVIX"] }],
  "anchors": [], "deletedNodeIds": [], "deletedEdgeIds": [], "deletedDestinationIds": []
}
```
Node types: `WAYPOINT JUNCTION DOOR TURN CORRIDOR ENTRANCE EXIT RECEPTION WAITING_AREA CONSULTATION_ROOM OPD LABORATORY RADIOLOGY PHARMACY BILLING EMERGENCY RESTROOM OTHER ELEVATOR STAIRS RAMP RESTRICTED`. Traversal: `WALK ELEVATOR STAIRS RAMP`.

Server rules on write: same-floor `WALK` distance and direction are computed from node positions (client values ignored). Vertical transitions keep only a distance the hospital supplied; otherwise `null`. Stairs are always `accessible:false`. Edges touching a restricted node become restricted. Ids are scoped to the map.

### Authoring helpers (editor)
| Method | Path | Notes |
|---|---|---|
| POST | `/waypoints` `{mapId, floorId, type, label, position, …}` | one node |
| POST | `/edges` `{mapId, fromNodeId, toNodeId, …}` | one edge |
| POST | `/pathways` `{mapId, floorId, points:[{position,type?,label?}], accessible, restricted, bidirectional}` | polyline → nodes + edges |
| POST | `/destinations` `{mapId, nodeId, name, aliases?, airgents?}` | |
| GET | `/destinations?hospitalId=&buildingId=&q=` | **Published** destinations only, restricted ones excluded |

### Quick Deployment
`POST /locations` **S** `{hospitalId, buildingId, floorId, name, description?, zoneType, assetId?, gps?, gpsStatus, locationConfirmed:true, position?, airgents?}`.
`locationConfirmed` must be `true`: the administrator confirms the indoor location and floor. GPS is stored as metadata only and never used to choose a floor or room. Creates a waypoint, a destination (not for `CORRIDOR`) and a QR anchor. Without `position`, the waypoint has `positionKnown:false` and gets no computed distances. Returns `{nodeId, destinationId, anchor, qrPayload, gpsStatus, positionKnown}`.

### Assets (Cloud Storage)
`POST /assets?hospitalId=&buildingId=&floorId=&kind=FLOOR_PLAN|LOCATION_PHOTO|MAPPING_EVIDENCE` **S** (sessions cannot upload floor plans). Body is the raw image, `Content-Type: image/jpeg|png|webp`. Bytes are sniffed and must match the declared type. Default limit 8 MB. Bytes go to `hospitals/<hospitalId>/buildings/<buildingId>/<folder>/<assetId>.<ext>` in the bucket. Firestore holds only metadata. `GET /assets/:id` **S** streams the image for callers of the same hospital.

### Anchors
| Method | Path | Notes |
|---|---|---|
| POST | `/anchors` **S** `{hospitalId, buildingId, floorId, type, label, transform?, gps?, provider?, nodeId?}` | `type` is `QR FLOOR_RELATIVE BUILDING_RELATIVE CAMERA_SESSION GPS AR_PROVIDER` |
| GET | `/anchors?hospitalId=&buildingId=&floorId=` | |
| POST | `/anchors/resolve` **S** `{payload}` | `payload` is the scanned `clinova://anchor/cla_…` string. Returns floor, pose (`transform`, or `null` with `referenceLevel:"FLOOR"`), `persistent`. 404 for another hospital's anchor. 410 for a revoked one, with instructions to re-establish the reference |
| POST | `/anchors/:id/revoke` | editor |

Only `QR` anchors are `persistent:true`. `AR_PROVIDER` is stored but **not** persistent until a provider adapter exists. QR payloads contain an opaque code only.

### Mapping sessions
| Method | Path | Who |
|---|---|---|
| POST | `/mapping-sessions` `{hospitalId, buildingId, floorId, mode:"QUICK"\|"AR_PENCIL", area?, ttlMinutes?, capabilities?}` | editor. Returns `{sessionId, token, url, qrData, expiresAt, status, mapId}`. `token` appears only here |
| GET | `/mapping-sessions?hospitalId=&buildingId=` | any key |
| GET | `/mapping-sessions/:id` **S** (own) | includes `draft` |
| GET | `/mapping-sessions/:id/context` **S** (own) | hospital/building names, floor, all building floors |
| POST | `/mapping-sessions/:id/connect` **S** `{clientCapabilities?}` | |
| PUT | `/mapping-sessions/:id/draft` **S** `{baseRevision, data: GraphPatch}` | 409 with the server draft if `baseRevision` is stale |
| POST | `/mapping-sessions/:id/submit` **S** | Applies the draft to the map, sets `SUBMITTED`, validates. Cross-floor edges are refused |
| POST | `/mapping-sessions/:id/revoke` | editor |

Default TTL 60 minutes, capped at 480. Mapping URL: `<frontend>/spatial-map/<token>`. It carries no patient data.

### Navigation (NAVIX)
`POST /routes/calculate` (any key, including `service`):
```json
{
  "hospitalId": "CLN-HOSP-0001", "buildingId": "MAIN-BLOCK",
  "sourceNodeId": "RECEPTION", "destinationNodeId": "CARDIOLOGY",
  "sourceDestinationId": null, "destinationId": null,
  "journeyRef": "opaque journey id from the core app",
  "accessibility": { "wheelchairAccessible": false, "avoidStairs": false },
  "blockedNodeIds": [], "blockedEdgeIds": [], "alternatives": 0, "version": null
}
```
Give a start and a destination, each as a node id, a destination id or a name (`sourceName`/`destinationName`; the start may also be `sourceAnchorCode`, a scanned QR payload). `buildingId` is optional (section 8). The route runs on the **published** version (or the pinned `version`). Draft data is never routed.

Response (`200` in all of these cases, check `status`):
```json
{
  "status": "AVAILABLE",
  "hospitalId": "…", "buildingId": "…", "mapId": "…", "mapVersion": 3, "journeyRef": null,
  "routeId": "RT-…",
  "nodes": [{ "id":"…","label":"…","type":"…","floorId":"…","floorName":"…","position":{"x":0,"y":0},"verified":true }],
  "edges": [{ "id":"…","from":"…","to":"…","traversal":"WALK","distanceM":12,"accessible":true }],
  "directions": [{ "step":1,"kind":"START","text":"Start at Reception (Ground Floor).","nodeId":"…","floorId":"…","distanceM":null }],
  "floorTransitions": [{ "fromFloorId":"…","toFloorId":"…","traversal":"ELEVATOR","viaNodeId":"…","edgeId":"…" }],
  "restrictions": [],
  "distanceMetres": null,
  "knownWalkingDistanceMetres": 31.5,
  "estimatedWalkingSeconds": 26,
  "estimateBasis": "walking distance at 1.2 m/s; excludes lifts, stairs and waiting",
  "alternatives": [],
  "verification": { "validated": true, "validatedAt": "…", "warnings": 0, "unverifiedWaypoints": 0 }
}
```
`status` values: `AVAILABLE`, `NO_ROUTE` (with `reason`), `RESTRICTED`, `NOT_PUBLISHED`, `AMBIGUOUS`, `NOT_FOUND`, `BUILDING_REQUIRED` (section 8). `distanceMetres` is `null` when any segment, for example a lift ride, was never measured. The service does not guess it. `estimatedWalkingSeconds` covers measured walking only. Direction `kind`: `START WALK TURN FLOOR_TRANSITION ARRIVE`.

**Recalculation:** when a corridor closes, call again with `blockedNodeIds` or `blockedEdgeIds`. A `NO_ROUTE` result tells the core app to escalate to staff.

Routing is Dijkstra with deterministic tie breaking. Alternatives are produced by banning each edge of the best path in turn, which is simple and not a full k-shortest-paths guarantee. No language model is involved.

### Events
`GET /events?hospitalId=&since=<seq>` returns buffered events (last 500, in memory per instance). The core app should prefer the push webhook below.

### Demo data
`POST /demo/seed` (admin) creates hospital `SPATIAL-DEMO-HOSPITAL`, building `MAIN-BLOCK`, three floors, published. `POST /demo/reset` (admin) deletes only that hospital's data; any other hospital id returns 403. The audit trail is kept.

## 5. Real-time events

The core backend owns Socket.IO. This service does not run a second server. Webhook delivery is specified in section 9, which replaces the earlier token-only description: events are HMAC signed, retried and deduplicated by `eventId`. Re-emit each event on the room `hospital:<hospitalId>`.

```json
{ "seq": 12, "eventId": "evt_…", "type": "spatial.mapping.submitted", "hospitalId": "…", "buildingId": "…", "floorId": "…", "timestamp": "ISO-8601", "payload": { "sessionId": "…", "mapId": "…", "status": "SUBMITTED", "valid": true, "errors": 0 } }
```
Types: `spatial.mapping.session.created|connected|revoked|expired`, `spatial.mapping.progress`, `spatial.mapping.submitted`, `spatial.route.validated|approved|rejected|published|rolledback|blocked`, `spatial.anchor.registered`. Payloads never contain tokens, keys or patient data.

The core app does not yet consume these. That wiring is a change in the core backend and is left to its owner.

## 6. Firestore ownership

All collections are in the existing project's `(default)` database and are written only by this service. Core collections are never written.

| Collection | Document id | Notes |
|---|---|---|
| `spatial_buildings`, `spatial_floors`, `spatial_maps` | generated or supplied | `hospitalId` on each |
| `spatial_waypoints`, `spatial_edges`, `spatial_destinations` | `<mapId>:<id>` | |
| `spatial_anchors` | id | `qrCode` is the opaque value in the QR |
| `spatial_map_versions` | `<mapId>_v<n>` | immutable snapshot incl. the graph |
| `spatial_mapping_sessions` | `msn_…` | `tokenHash` only |
| `spatial_assets` | `ast_…` | metadata, no image bytes |
| `spatial_audit_logs` | `aud_…` | append only |

`hospitalId` is the same identifier as the core `hospitals` document id. The spatial service does not copy or modify hospital records. Queries use equality filters only, so no composite indexes are required.

## 7. Versioning

The URL prefix is the contract version. Additive changes (new optional fields, new endpoints) stay in `v1`. Breaking changes go to `/api/v2`. `GET /health` returns the service version.


## 8. NAVIX route contract (v1.1, complete reference)

`POST /api/v1/routes/calculate`, header `Authorization: Bearer <service key>`. Always `200` for routing outcomes. Check `status`. `4xx` is only for malformed requests, bad credentials, wrong hospital, or an unknown node id.

### Request

| Field | Type | Notes |
|---|---|---|
| `hospitalId` | string, required | Must be one of the key's hospitals, else `403`. Never taken on trust. |
| `buildingId` | string, optional | If omitted the service uses the only published building that contains the places named. If several match: `BUILDING_REQUIRED`. |
| Start: one of `sourceNodeId`, `sourceDestinationId`, `sourceName`, `sourceAnchorCode` | string | `sourceAnchorCode` is a scanned `clinova://anchor/cla_…`. A start is required, else `400`. |
| Destination: one of `destinationNodeId`, `destinationId`, `destinationName` | string | Required, else `400`. |
| `accessibility.wheelchairAccessible` | bool | Only segments marked accessible, never stairs. |
| `accessibility.avoidStairs` | bool | Skips stairs only. |
| `blockedNodeIds`, `blockedEdgeIds` | string[] | Treat as closed. This is route recalculation: send the same request plus the closure. |
| `alternatives` | 0..3 | Up to that many different routes (simple edge-ban method, not a full k-shortest-paths guarantee). |
| `version` | int | Pin a published version. Default: the live one. |
| `journeyRef` | string | Opaque id echoed back so the core app can correlate. Do not put patient identifiers here. |

Names match destination names and aliases, ignoring case. An exact match wins. Otherwise a unique partial match is used. Several partial matches give `AMBIGUOUS`. Restricted rooms are invisible to name search.

### Response fields (when `status` is `AVAILABLE`)

| Field | Meaning |
|---|---|
| `hospitalId`, `buildingId`, `mapId`, `mapVersion` | Which published map answered. |
| `routeId` | Deterministic id of this path. |
| `start`, `destination` | Waypoint ids. |
| `accessible` | True only if every segment is wheelchair accessible and there are no stairs. |
| `nodes[]` | Ordered waypoints with `id, label, type, floorId, floorName, position (or null), verified`. |
| `edges[]` | Ordered segments with `traversal, distanceM (null if unmeasured), accessible`. |
| `directions[]` | `{step, kind, text, nodeId, floorId, distanceM}`. `kind` is `START WALK TURN FLOOR_TRANSITION ARRIVE`. |
| `route[]` | The same steps keyed by physical `anchorId` (or null) for an AR or QR guide. |
| `floorTransitions[]` | `{fromFloorId, toFloorId, traversal, viaNodeId, edgeId}`. |
| `distanceMetres`, `estimatedDistanceMeters` | Total, or `null` when any segment was never measured (for example a lift ride). Never guessed. |
| `knownWalkingDistanceMetres` | Sum of the measured walking segments. |
| `estimatedWalkingSeconds`, `estimatedDurationSeconds` | Walking only, at 1.2 m/s. Excludes lifts, stairs and waiting. |
| `estimateComplete` | False when anything was unmeasured. Say "about" and do not promise a time. |
| `alternatives[]` | Same shape without the envelope fields. |
| `verification` | `{validated, validatedAt, warnings, unverifiedWaypoints}` for the map version used. |
| `restrictions` | Reserved. Restricted places are avoided or refused rather than listed. |

### Statuses

| `status` | When | What the core app should do |
|---|---|---|
| `AVAILABLE` | A route exists | Speak `directions[].text`. |
| `NO_ROUTE` | Disconnected, blocked, or no accessible path. Has `reason`, `needsStaff: true`, `recalculationHint` | Offer staff help. If `recalculationHint` says a stairs route exists, do not offer it to a wheelchair user. |
| `RESTRICTED` | The destination or start is a restricted area | Escalate to staff. Do not describe the area. |
| `NOT_PUBLISHED` | No live map for the building or hospital | Use the fallback process. Tell staff the map is missing. |
| `AMBIGUOUS` | A name matches several places. `candidates[]` | Ask the patient which one, then resend with `destinationId`. |
| `NOT_FOUND` | Name matches nothing, or a QR marker is revoked or unmapped. `reason` | Re-ask the patient. |
| `BUILDING_REQUIRED` | Several buildings fit. `buildings[]` | Resend with `buildingId`. |

### Examples

Accessible route by name (real service output, shortened):
```json
POST /api/v1/routes/calculate
{ "hospitalId": "SPATIAL-DEMO-HOSPITAL", "sourceName": "Reception", "destinationName": "Heart clinic",
  "accessibility": { "wheelchairAccessible": true }, "journeyRef": "journey-123" }

200
{ "status": "AVAILABLE", "hospitalId": "SPATIAL-DEMO-HOSPITAL", "buildingId": "MAIN-BLOCK", "mapVersion": 1,
  "journeyRef": "journey-123", "routeId": "RT-4E4BC50A83", "start": "G-RECEPTION", "destination": "F-CARDIOLOGY",
  "accessible": true,
  "directions": [
    { "step": 1, "kind": "START", "text": "Start at Reception (Ground Floor)." },
    { "step": 2, "kind": "WALK", "text": "Walk about 16 m towards Lift (Ground Floor).", "distanceM": 16 },
    { "step": 3, "kind": "FLOOR_TRANSITION", "text": "Take the elevator to First Floor.", "distanceM": null },
    { "step": 4, "kind": "WALK", "text": "Walk about 8 m towards First floor junction.", "distanceM": 8 },
    { "step": 5, "kind": "TURN", "text": "Turn right at First floor junction." },
    { "step": 6, "kind": "WALK", "text": "Walk about 10 m towards Cardiology.", "distanceM": 10 },
    { "step": 7, "kind": "ARRIVE", "text": "You have arrived at Cardiology." } ],
  "floorTransitions": [ { "fromFloorId": "MAIN-BLOCK-L0", "toFloorId": "MAIN-BLOCK-L1", "traversal": "ELEVATOR" } ],
  "distanceMetres": null, "knownWalkingDistanceMetres": 34, "estimatedWalkingSeconds": 28, "estimateComplete": false }
```
(`nodes`, `edges`, `route`, `verification` omitted here for length. They are present in the real response.)

Lift closed, wheelchair user (recalculation with a closure):
```json
{ "hospitalId": "SPATIAL-DEMO-HOSPITAL", "buildingId": "MAIN-BLOCK", "sourceNodeId": "G-RECEPTION", "destinationNodeId": "F-CARDIOLOGY",
  "accessibility": { "wheelchairAccessible": true }, "blockedEdgeIds": ["E-LIFT-01"] }

200
{ "status": "NO_ROUTE", "reason": "Every path is blocked by the closures supplied.", "needsStaff": true,
  "recalculationHint": "A route exists only with stairs or non-accessible segments. Staff assistance is needed.",
  "nodes": [], "directions": [], "distanceMetres": null }
```

Restricted room: `{ "status": "RESTRICTED", "reason": "The destination is in a restricted area and cannot be offered as a patient route.", "nodes": [], "directions": [] }`.

Unknown name: `{ "status": "NOT_FOUND", "reason": "No destination matches \"Dermatology\" in any published building. Check the spelling or ask the patient which department they mean." }`.

Errors: `400 validation_failed` (missing start or destination), `401 unauthorized`, `403 forbidden` (wrong hospital, or a non-routing path with a service key), `404 not_found` (unknown node or destination **id**, or a QR code that does not exist), `429 rate_limited`.

## 9. Webhook delivery (v1.1)

Enabled when the spatial service has `SPATIAL_EVENT_WEBHOOK_URL`. Production requires `https` and `SPATIAL_EVENT_WEBHOOK_SECRET`. Not enabled in the current deployment because the core backend has no receiver yet.

### Request from the spatial service

```
POST <SPATIAL_EVENT_WEBHOOK_URL>
content-type: application/json
x-clinova-event-id: evt_…            same as body.eventId
x-clinova-event-type: spatial.route.published
x-clinova-delivery-attempt: 1        1 on first send, then 2, 3 …
x-clinova-timestamp: 1798456539      unix seconds
x-clinova-signature: v1=<hex>        HMAC-SHA256(secret, "<timestamp>.<raw body>")
authorization: Bearer <SPATIAL_EVENT_WEBHOOK_TOKEN>     only if a token is configured
```
Body:
```json
{ "seq": 1798456539123000, "eventId": "evt_8f2c…", "version": 1, "source": "clinova-spatial-service",
  "type": "spatial.route.published", "hospitalId": "CLN-HOSP-0001", "buildingId": "MAIN-BLOCK",
  "timestamp": "2026-12-28T11:15:43.000Z", "payload": { "mapId": "map_MAIN-BLOCK", "version": 3 } }
```

### Receiver rules
1. Verify the signature over the exact raw bytes and reject if the timestamp is more than 5 minutes old.
2. Deduplicate on `eventId`. Return `2xx` for a duplicate (it is already handled).
3. Return `2xx` quickly. Do the work after.
4. Do not return `4xx` for a temporary problem. A `4xx` other than `408` and `429` marks the event `FAILED` permanently. Use `5xx` or `429` to ask for a retry.

### Retry
`2xx` means delivered. `5xx`, `408`, `429`, timeouts and network errors are retried after 5 s, 30 s, 2 min, 10 min, 30 min, 2 h and 6 h, then marked `FAILED` (8 attempts in total). A request that times out after 4 s counts as failed. State is stored in Firestore (`spatial_event_outbox`), so it survives restarts.

Cloud Run can scale to zero, so a retry timer on a stopped instance does not fire. Call `POST /api/v1/events/sweep` (admin key) from Cloud Scheduler every minute to deliver anything due. `GET /api/v1/events/outbox?hospitalId=` shows delivery state per event.

### Event types and when they fire

| Request | Event |
|---|---|
| A hospital map is created | `spatial.map.created` |
| A mapping session is completed (submitted from the phone) | `spatial.mapping.submitted` |
| A map is validated | `spatial.route.validated` (`payload.valid`, `errors`, `warnings`) |
| A pathway is updated (graph edit, submitted draft, quick location) | `spatial.pathway.updated` |
| A map is approved, rejected, published, rolled back | `spatial.route.approved`, `.rejected`, `.published`, `.rolledback` |
| A route could not be offered | `spatial.route.blocked` (`payload.reason`) |
| Also | `spatial.mapping.session.created`, `.connected`, `.revoked`, `.expired`, `spatial.mapping.progress`, `spatial.anchor.registered` |

Ordering is not guaranteed across retries. Use `timestamp` and `seq`, and treat each event as a hint to re-read state through the API.

## 10. Other v1.1 changes

- `GET /me` returns the caller's role and hospital list. Studio uses it for the hospital selector.
- Read endpoints for maps, versions, anchors, destinations, floors and buildings now require an API key. A mapping-session token can no longer call them. It keeps only its own session, floor map, graph, photo upload, location, anchor create and resolve.
- Failed authentication is limited to 20 attempts per IP per minute (`429`).
- Responses carry `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and HSTS.
