# Spatial Service: Build, Run and Deploy

Project `voyagehack-2`, region `asia-south1`, service `clinova-spatial-service`. The commands pass `--project` explicitly. They never run `gcloud config set`. The `clinova` service is never touched.

## Local development (no cloud needed)
```powershell
cd services/spatial-service
npm ci
$env:SPATIAL_PERSISTENCE="memory"; $env:SPATIAL_OBJECT_STORE="memory"; $env:SPATIAL_DEV_AUTH="true"
npm run dev                      # http://localhost:8080
# seed the demo hospital
Invoke-RestMethod -Method Post http://localhost:8080/api/v1/demo/seed -Headers @{Authorization="Bearer dev-admin-key"}
```
Dev keys exist only outside production: `dev-admin-key`, `dev-viewer-key`, `dev-service-key`, all limited to `SPATIAL-DEMO-HOSPITAL` and `CLN-HOSP-0001`. Memory storage loses data on restart.

With real cloud data from a workstation: `gcloud auth application-default login`, then `SPATIAL_PERSISTENCE=firestore SPATIAL_OBJECT_STORE=gcs FIREBASE_STORAGE_BUCKET=<bucket> GOOGLE_CLOUD_PROJECT=voyagehack-2 npm run dev`.

Frontend: `VITE_SPATIAL_API_URL=http://localhost:8080 npm run dev` in `frontend/`.

## Tests
```powershell
cd services/spatial-service
npm run typecheck
npm test
```
Tests use the in-memory store and object store. There are no automated tests against real Firestore, Cloud Storage or a deployed Cloud Run service. Verify those with `scripts/deploy.ps1 -Action verify` and the smoke list below.

## One-time cloud prerequisites
Already present in `voyagehack-2` (verified read-only): Cloud Run, Cloud Build, Artifact Registry repo `clinova-images`, Firestore `(default)` in `asia-south1`, Secret Manager, runtime service account `clinova-run-sa` (`roles/datastore.user`, `roles/aiplatform.user`).

Still needed, each a small resource-scoped change:

```powershell
$P="--project=voyagehack-2"
# 1. Bucket for photos and floor plans (uniform access, no public access)
gcloud storage buckets create gs://voyagehack-2-clinova-spatial $P --location=asia-south1 --uniform-bucket-level-access --public-access-prevention
# 2. Let the runtime identity use ONLY that bucket (bucket-level binding, not project-level)
gcloud storage buckets add-iam-policy-binding gs://voyagehack-2-clinova-spatial $P --member="serviceAccount:clinova-run-sa@voyagehack-2.iam.gserviceaccount.com" --role="roles/storage.objectAdmin"
# 3. API keys secret (generate your own long random keys; example shape only)
'[{"name":"studio-admin","key":"<48+ random chars>","role":"admin","hospitalIds":["CLN-HOSP-0001"]},{"name":"navix","key":"<48+ random chars>","role":"service","hospitalIds":["CLN-HOSP-0001"]}]' | gcloud secrets create clinova-spatial-api-keys $P --data-file=-
gcloud secrets add-iam-policy-binding clinova-spatial-api-keys $P --member="serviceAccount:clinova-run-sa@voyagehack-2.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"
```
Steps 2 and 3 grant access on single resources. They change IAM and need explicit approval from the project owner.

## Build, deploy, verify, roll back
```powershell
cd services/spatial-service
.\scripts\deploy.ps1 -Action check
.\scripts\deploy.ps1 -Action build                       # Cloud Build -> Artifact Registry, no local Docker needed
.\scripts\deploy.ps1 -Action deploy -FrontendOrigin https://<clinova frontend url>
.\scripts\deploy.ps1 -Action verify                      # /health, /ready, unauthenticated call is rejected
.\scripts\deploy.ps1 -Action rollback -Revision <revision-name>
```
The service is deployed with `--allow-unauthenticated` at the Cloud Run layer because browsers call it directly. Every `/api/v1` route still requires an API key or mapping token inside the app.

## Smoke checks after deploy
1. `GET /health` → 200. `GET /ready` → 200 with `store: ok` and `objects: ok`.
2. `GET /api/v1/hospitals/<id>/buildings` with no key → 401.
3. With the admin key: create a building and floor, upload a photo, confirm the object exists in the bucket, confirm `spatial_*` documents in Firestore.
4. `POST /routes/calculate` with the NAVIX key against a published map.

## Frontend
The frontend stays in the existing `clinova` service. Rebuild it with `VITE_SPATIAL_API_URL=https://<spatial service url>` and redeploy it through the core team's normal process. This work does not redeploy `clinova`.
