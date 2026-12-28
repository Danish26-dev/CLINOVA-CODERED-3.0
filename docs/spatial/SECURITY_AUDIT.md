# Spatial Service: Security Audit

Scope: `clinova-spatial-service` (code at `main` `518961a`, revision `00002-nvh` when the audit began) and its use of Firestore and Cloud Storage. Method: code review of every route, a generated permission matrix test, and live checks against the deployed service. This is an engineering review by the implementer, not an independent penetration test.

## Results

| # | Area | Finding | Action |
|---|---|---|---|
| 1 | NAVIX key restrictions | The `service` role was allowed by default on any read endpoint that did not demand a staff key, including map graphs, version snapshots, session lists, anchors and assets. It could not write, but it could read far more than routing needs. | **Changed.** Default-deny allowlist in `middleware/auth.ts`: the key may call only `POST /routes/calculate`, `GET /destinations`, `GET /hospitals/:id/buildings`, `GET /buildings/:id/floors`, `GET /events` and `GET /me`. Everything else is `403` before the handler runs. Reason: least privilege for a key that will live in the core backend. |
| 2 | Mapping-token scope | A mapping-session token could list maps, versions, destinations, anchors, floors and buildings of its hospital. | **Changed.** Those reads now need an API key. A token keeps only: its own session, its floor's map, its map's graph, photo upload, location create, anchor create and resolve. Reason: a link handed to a phone should not read administrative data. |
| 3 | Order of checks on upload | `POST /assets` rejected a missing or wrong body type (`415`) before authorising the caller. | **Changed.** Authorisation first, then body checks. |
| 4 | Credential guessing | No throttle on failed authentication beyond the general limit. | **Added.** 20 failed attempts per IP per minute, then `429`. Keys are 48+ characters and mapping tokens are 256-bit, so guessing is impractical either way. |
| 5 | Response headers | No explicit headers. | **Added.** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, HSTS. Image downloads override cache control to `private`. |
| 6 | Hospital isolation | Every route calls `assertHospital` or `assertWriteScope` with the hospital from the stored record or the key, never from the client alone. Graph documents are keyed by map, so ids cannot collide across hospitals. Another hospital's QR anchor resolves as `404`. | **Verified** by a test that sends every endpoint with another hospital's admin key (all `403` or `404`). |
| 7 | Role enforcement | Viewer keys cannot write. Only admin keys approve, reject, publish, roll back, seed, reset, sweep events. | **Verified** by the same matrix (viewer on every write route is `403`). |
| 8 | NAVIX key cannot create, modify, seed or publish | | **Verified** by a test that sends all 37 non-routing requests with the service key (all `403`) and checks no map version or waypoint was created. **Verified live** on the deployed service for seed (see below). |
| 9 | Restricted areas | Restricted waypoints and segments are never traversed. Restricted destinations return `RESTRICTED` and are invisible to name search and to the destination list. A destination reachable only through a restricted area fails validation, so the map cannot be published. | **Verified** by engine and API tests. |
| 10 | Input validation | Zod schemas on every body and query. Ids are restricted to a safe character set. JSON body limit 2 MB. Graph patches are capped (5,000 nodes, 10,000 edges). | Reviewed. |
| 11 | Uploads | JPEG, PNG, WebP only, by file signature and declared type. 8 MB limit. Stored at server-chosen paths. Served only through an authenticated route with `nosniff`. No SVG or HTML is accepted. | Verified by tests. **Residual:** photographs keep their EXIF data (including GPS) in the stored file. See below. |
| 12 | Cloud Storage | Bucket `voyagehack-2-clinova-spatial`: uniform access, public access prevention, private. `clinova-run-sa` has `objectAdmin` on this bucket only. | Verified at deployment. |
| 13 | Firestore | Server-side access only with Application Default Credentials. Only `spatial_*` collections are written (audited by search: no other collection name appears in the service). | Reviewed. **Residual:** see "shared identity". |
| 14 | Error handling | Unknown errors return a generic `500` with no message. Validation errors list field paths only. | Verified by a test that forces an internal error containing a fake secret. |
| 15 | Health | `/health` returns no data. `/ready` performs a real read of Firestore and the bucket and returns `503` with a reason when either fails. | Verified live. |
| 16 | Dev keys | Built-in dev keys exist only outside production. Startup refuses `SPATIAL_DEV_AUTH=true` and the memory store in production. | Verified by tests and live (dev key returns `401`). |
| 17 | Webhook | URL comes only from operator configuration. Production requires `https` and a signing secret. Redirects are refused. Bodies are HMAC-signed with a timestamp. | Verified by tests. |

## Residual risks (not fixed)

1. **API keys are bearer secrets with no user identity.** Studio keeps one in `sessionStorage` for the tab. A script injected into the page could read it. Audit entries record the key name, not a person. There is no per-user revocation, only rotating the secret. The repo has no real login to build on. Fix: verify Firebase ID tokens once the core app issues them.
2. **Shared service identity.** The spatial service runs as `clinova-run-sa`, which also has Firestore access to the core app's collections and Vertex AI. The spatial code touches only `spatial_*`, but a bug could reach more. Fix: a dedicated service account with `datastore.user`. Not created, because you asked that IAM not change beyond what was needed.
3. **Rate limits are per instance and in memory.** With up to 3 instances the effective limit is up to 3 times the stated one. There is no Cloud Armor in front of the public service.
4. **Mapping token in the page URL.** `/spatial-map/<token>` is a page on the main `clinova` host, so the token can appear in that service's request logs and in browser history. Mitigations: 60-minute default lifetime (480 maximum), single floor, revocable, closed after submit. Recommended: move the token to the URL fragment so it never reaches a server.
5. **Photo EXIF.** Location photos may carry GPS and device data. Strip EXIF on upload if photos could be shared outside the hospital.
6. **Webhook not enabled.** Delivery is implemented and tested against a local receiver, not against the core backend.
7. **No dependency audit gate.** `npm audit` was not part of this review.

## Live checks on the deployed service

Run after the redeploy (results in the delivery report): dev key refused, NAVIX key refused for seed and for graph read, NAVIX key allowed to route, `/ready` healthy, unauthenticated requests refused, security headers present, disallowed CORS origin gets no CORS headers.
