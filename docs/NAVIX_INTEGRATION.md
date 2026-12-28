# NAVIX integration (core backend ↔ spatial service)

Core-side counterpart to `docs/SPATIAL_API_CONTRACT.md` (v1.1) and
`docs/spatial/INTEGRATION_NOTES.md`. The spatial service is owned and
deployed separately (`clinova-spatial-service`); the core backend talks to it
over HTTP only.

## On-site journey

```
ARRIVA ─────► NAVIX ─────► CONSULTA ─────► SERVIX ─────► CONTINUA
geofence      route from    patient at       Diagnostics    Billing / Pharmacy,
(not arrival) arrival QR    department QR    (staff hand-   follow-up
QR check-in   to appointment (or staff)      off + route)   (staff hand-off + route)
```

| Step | Who | How it is confirmed |
|---|---|---|
| Near the hospital | ARRIVA | Geofence signal (`DEVICE_GEOLOCATION` or `DEMO_SIMULATION`). Recorded as `NEAR_HOSPITAL` only — **never** treated as arrival. |
| Arrived | ARRIVA | Scan of a QR marker at an ARRIVA point (entrance/reception), or staff check-in. |
| Destination | NAVIX | Appointment department matched to a **published** destination (name, then alias). Restricted places are never returned by the spatial service. |
| Route | NAVIX | `POST /api/v1/routes/calculate` with the NAVIX key, from the confirmed waypoint, with the patient's wheelchair preference. |
| Reached | CONSULTA / SERVIX / CONTINUA | Scan of the destination's own QR marker, or staff confirmation. A wrong marker re-routes from where the patient actually is. |

Anything other than `AVAILABLE` (`NO_ROUTE`, `RESTRICTED`, `NOT_PUBLISHED`,
`NOT_FOUND`, `AMBIGUOUS`, `BUILDING_REQUIRED`, or a failed request) is never
shown as a route: the journey records `UNAVAILABLE` and a staff escalation is
raised. When `estimateComplete` is false the patient page does not state a
total distance or time.

### QR markers with the NAVIX key

The v1.1 `service` key cannot call `/anchors/resolve`. A scanned marker is
located by routing **from** it (`sourceAnchorCode`) to an arrival point; the
response's `start` is the marker's waypoint. Another hospital's code returns
404 (indistinguishable from an unknown code), a revoked or unmapped marker
returns `NOT_FOUND`, a staff-only marker returns `RESTRICTED`.

## Endpoints (core backend)

Staff (dashboard gate + hospital scope): `GET /api/navix/status`,
`GET /api/journeys`, `POST /api/journeys/:patientId/navigation-link`,
`/check-in`, `/destination-reached`, `/handoff {to: SERVIX|CONTINUA|COMPLETE}`,
`/reroute {blockedNodeIds, blockedEdgeIds}`.

Patient phone (`x-journey-token`, hashed at rest, 12 h expiry, 30 req/min):
`GET /api/patient-journey`, `POST /api/patient-journey/geofence`, `/arrive`,
`/accessibility`, `/reached`. Page: `/patient/navigate/:token`.

Spatial events: `POST /api/spatial/events` (§ Events).

## Configuration

| Core (`clinova`) | Source |
|---|---|
| `SPATIAL_SERVICE_URL` | env, `https://clinova-spatial-service-501587788016.asia-south1.run.app` |
| `SPATIAL_SERVICE_KEY` | Secret Manager `clinova-navix-service-key` (only the `navix-service` key, role `service`) |
| `SPATIAL_WEBHOOK_SECRET` | Secret Manager `clinova-spatial-webhook-secret` (HMAC) |
| `VITE_SPATIAL_API_URL` | Docker build arg default (public URL only; no key is ever a `VITE_` variable) |

| Spatial (`clinova-spatial-service`) | Source |
|---|---|
| `SPATIAL_EVENT_WEBHOOK_URL` | `https://clinova-501587788016.asia-south1.run.app/api/spatial/events` |
| `SPATIAL_EVENT_WEBHOOK_SECRET` | Secret Manager `clinova-spatial-webhook-secret` |

> **Coordination note for the spatial owner:** `services/spatial-service/scripts/deploy.ps1`
> deploys with `--set-env-vars` / `--set-secrets`, which replaces the whole
> environment. Redeploying with it removes the two webhook settings above
> and live spatial events stop reaching CLINOVA Command (routing keeps
> working). Add the two values to the script, or redeploy with
> `--update-env-vars` / `--update-secrets`.

## Events

`POST /api/spatial/events` follows contract §9: `x-clinova-signature`
(`v1=` HMAC-SHA256 of `"<x-clinova-timestamp>.<raw body>"`) verified on the
raw bytes before JSON parsing, timestamps older than 5 minutes rejected,
durable de-duplication on `eventId` (`spatial_events_seen` in Firestore),
any `spatial.*` type accepted. 2xx = delivered or duplicate (or a hospital
this deployment doesn't serve), 401/400 = permanent rejection, 503 = retry.
Accepted events are re-emitted as `clinova:spatial:event` on the existing
Socket.IO server's `hospital:<id>` room; only scalar, non-secret payload
fields are forwarded.

## Answers to the open questions in INTEGRATION_NOTES.md

1. **Receiver path and secret:** `/api/spatial/events`, secret `clinova-spatial-webhook-secret`; no bearer token.
2. **Destination ids:** not stored on appointments. The core app matches the appointment's department name to the published destinations and then routes by `destinationId`.
3. **Real hospital ids:** `CLN-HOSP-0001` (demonstration map, published through the spatial API by `backend/scripts/publish-demo-hospital-map.mjs`). `SPATIAL-DEMO-HOSPITAL` events are acknowledged but not broadcast.
4. **Cloud Scheduler sweep:** not set up yet (open). The first delivery attempt is made inline, so it only affects retries after a failure.

## Tests

| Script | What |
|---|---|
| `backend/scripts/navix-spatial-integration-test.mjs` | Deployed spatial service with the NAVIX key: auth, default-deny, tenant isolation, destinations, wheelchair vs stairs, restricted, closures, QR routing. |
| `backend/scripts/navix-journey-e2e-test.mjs` | Full ARRIVA→CONTINUA journey through the core backend; signed/unsigned/replayed/duplicate webhooks; Socket.IO delivery. |
| `backend/scripts/spatial-webhook-live-test.mjs` | Real events from the spatial service reaching a dashboard client. |
| `frontend/tests/e2e-navix-production.mjs` | Browser: sidebar → Studio, mapping link, validation, publishing, simulation, live feed, patient navigation page. |
