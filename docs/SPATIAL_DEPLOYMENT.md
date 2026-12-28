# Spatial Service: Deployment State and Integration

Runbook (commands, scripts, rollback): `docs/spatial/DEPLOYMENT.md`.

## Deployed

| Item | Value |
|---|---|
| GCP project / region | `voyagehack-2` / `asia-south1` |
| Service | `clinova-spatial-service` (separate from `clinova`) |
| URL | `https://clinova-spatial-service-501587788016.asia-south1.run.app` |
| Revision at hand-over | `clinova-spatial-service-00002-nvh` |
| Runtime identity | existing `clinova-run-sa` |
| Image | `asia-south1-docker.pkg.dev/voyagehack-2/clinova-images/clinova-spatial-service` (existing Artifact Registry repo) |
| Firestore | existing `(default)` database, `spatial_*` collections only |
| Bucket | `gs://voyagehack-2-clinova-spatial` (new, private, uniform access, public access prevented) |
| Secret | `clinova-spatial-api-keys` (new). Holds a JSON array of API keys |

Resource changes made, all scoped to new resources: the bucket, the secret, `roles/storage.objectAdmin` on that bucket for `clinova-run-sa`, `roles/secretmanager.secretAccessor` on that secret for `clinova-run-sa`, and public invoker access on the new Cloud Run service (the app authenticates every `/api/v1` call). No project-level IAM, billing or organisation setting was changed. The `clinova` service was not redeployed.

## Health

`GET /health`, `GET /api/spatial/health` (liveness), `GET /ready` (reads Firestore and the bucket). At hand-over `/ready` returned `store: ok`, `objects: ok`.

## Environment for the core CLINOVA backend

```
SPATIAL_SERVICE_URL=https://clinova-spatial-service-501587788016.asia-south1.run.app
SPATIAL_SERVICE_KEY=<navix-service key>      # role "service", hospitals CLN-HOSP-0001 and SPATIAL-DEMO-HOSPITAL
```
Store `SPATIAL_SERVICE_KEY` in Secret Manager. The generated keys are in the secret `clinova-spatial-api-keys` and in `%USERPROFILE%\clinova-spatial-keys.txt` on the deploying machine. Neither is in Git. Call `POST {SPATIAL_SERVICE_URL}/api/v1/routes/calculate` with `Authorization: Bearer $SPATIAL_SERVICE_KEY`. Optional: set `SPATIAL_EVENT_WEBHOOK_URL` on the spatial service to a core-backend route that re-emits events on `hospital:<id>`.

## Frontend

Build the frontend with `VITE_SPATIAL_API_URL=https://clinova-spatial-service-501587788016.asia-south1.run.app`. The spatial service allows the origins in `CLINOVA_ALLOWED_ORIGINS` (the two `clinova` service URLs). Redeploying the `clinova` frontend is the core team's step. Operators paste a Spatial Studio key in the Studio page. Mapping links are issued on the phone's origin and need HTTPS.

## Rotating keys

Add a new version of `clinova-spatial-api-keys`, then `gcloud run services update clinova-spatial-service --region asia-south1 --project voyagehack-2` (new revision picks up `latest`).
