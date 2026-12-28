# Google Cloud Run Deployment

All commands below use placeholders — `<PROJECT_ID>` and `<REGION>` — on
purpose. Substitute your own project ID; never commit a real one into this
repository.

## 0. Prerequisites

```bash
gcloud auth list
gcloud config set project <PROJECT_ID>
gcloud projects describe <PROJECT_ID>
gcloud billing projects describe <PROJECT_ID>   # confirm billing is enabled
```

## 1. Enable required APIs

```bash
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  aiplatform.googleapis.com \
  --project <PROJECT_ID>
```

Before choosing `VERTEX_AI_MODEL`, confirm the model actually answers in
your project and location (model availability differs by location):

```bash
cd backend && GOOGLE_CLOUD_PROJECT=<PROJECT_ID> GOOGLE_CLOUD_LOCATION=global \
  node scripts/check-vertex-model.mjs gemini-3.8-flash
```

At the time of writing, `gemini-3.8-flash` answered from `global` and
returned 404 from `asia-south1` and `us-central1`, so the service uses
`GOOGLE_CLOUD_LOCATION=global` even though it runs in `asia-south1`.

## 2. Create a Firestore database (Native mode), if one doesn't exist

```bash
gcloud firestore databases list --project <PROJECT_ID>
# if empty:
gcloud firestore databases create --location=<REGION> --type=firestore-native --project <PROJECT_ID>
```

### Composite indexes

History, appointment, escalation and audit queries filter by `hospitalId`
and sort, which needs the indexes in `backend/firestore.indexes.json`:

```bash
P=--project=<PROJECT_ID>
gcloud firestore indexes composite create $P --collection-group=clinova_call_sessions --field-config="field-path=hospitalId,order=ascending" --field-config="field-path=updatedAt,order=descending" --async
gcloud firestore indexes composite create $P --collection-group=appointments --field-config="field-path=hospitalId,order=ascending" --field-config="field-path=patientId,order=ascending" --field-config="field-path=status,order=ascending" --field-config="field-path=appointmentDate,order=descending" --async
gcloud firestore indexes composite create $P --collection-group=escalations --field-config="field-path=hospitalId,order=ascending" --field-config="field-path=createdAt,order=descending" --async
gcloud firestore indexes composite create $P --collection-group=audit_logs --field-config="field-path=hospitalId,order=ascending" --field-config="field-path=timestamp,order=descending" --async
gcloud firestore indexes composite list $P   # wait until all are READY
```

The demo hospital document and its approved knowledge documents are
created on first startup if they don't exist; existing documents are never
overwritten.

## 3. Create the Artifact Registry repository

```bash
gcloud artifacts repositories create clinova-images \
  --repository-format=docker \
  --location=<REGION> \
  --description="CLINOVA production container images" \
  --project <PROJECT_ID>
```

## 4. Generate and store the webhook secret

```bash
# generate a high-entropy token (example using openssl; any secure method works)
openssl rand -base64 32 | tr -d '+/=' > /tmp/clinova-token.txt

gcloud secrets create clinova-vapi-webhook-token \
  --project <PROJECT_ID> \
  --replication-policy=automatic \
  --data-file=/tmp/clinova-token.txt

rm /tmp/clinova-token.txt   # don't leave the plaintext token on disk
```

### Retrieving the webhook token

Whoever configures the Vapi Custom Credential needs this value. Retrieve it
with:

```bash
gcloud secrets versions access latest --secret=clinova-vapi-webhook-token --project <PROJECT_ID>
```

Never print this in CI logs, commit it, or paste it anywhere public.

## 5. Create a dedicated runtime service account (least privilege)

```bash
gcloud iam service-accounts create clinova-run-sa \
  --display-name="CLINOVA Cloud Run runtime" \
  --project <PROJECT_ID>

# Firestore access only
gcloud projects add-iam-policy-binding <PROJECT_ID> \
  --member="serviceAccount:clinova-run-sa@<PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/datastore.user"

# Vertex AI model requests only
gcloud projects add-iam-policy-binding <PROJECT_ID> \
  --member="serviceAccount:clinova-run-sa@<PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/aiplatform.user"

# Access to exactly this one secret, not all of Secret Manager
gcloud secrets add-iam-policy-binding clinova-vapi-webhook-token \
  --project <PROJECT_ID> \
  --member="serviceAccount:clinova-run-sa@<PROJECT_ID>.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

Deliberately **not** granted: Owner, Editor, or any broad project-level
role. The runtime account can only read/write Firestore, call Vertex AI
models, and read this one secret.

## 6. Build and push the image via Cloud Build

```bash
gcloud builds submit \
  --tag=<REGION>-docker.pkg.dev/<PROJECT_ID>/clinova-images/clinova:v1 \
  --project=<PROJECT_ID>
```

Use a real version tag (e.g. `v1`, a git short-SHA, or a timestamp) — not
only `latest` — so you always know which build is actually running.

## 7. Deploy to Cloud Run

```bash
gcloud run deploy clinova \
  --image=<REGION>-docker.pkg.dev/<PROJECT_ID>/clinova-images/clinova:v1 \
  --region=<REGION> \
  --project=<PROJECT_ID> \
  --service-account=clinova-run-sa@<PROJECT_ID>.iam.gserviceaccount.com \
  --allow-unauthenticated \
  --port=8080 \
  --min-instances=0 \
  --max-instances=1 \
  --session-affinity \
  --timeout=3600 \
  --cpu=1 \
  --memory=512Mi \
  --no-cpu-throttling \
  --set-env-vars="NODE_ENV=production,DEMO_HOSPITAL_ID=CLN-HOSP-0001,GOOGLE_CLOUD_PROJECT=<PROJECT_ID>,GOOGLE_CLOUD_LOCATION=global,GOOGLE_GENAI_USE_VERTEXAI=true,VERTEX_AI_MODEL=gemini-3.8-flash,FRONTEND_ORIGIN=<SERVICE_URL>" \
  --set-secrets="VAPI_WEBHOOK_BEARER_TOKEN=clinova-vapi-webhook-token:latest"
```

For an existing service, use `--update-env-vars` / `--update-secrets`
instead of `--set-*` so unrelated variables are kept.

Notes on these flags:

- **`--no-cpu-throttling`**: the webhook acknowledges `end-of-call-report`
  immediately and then runs Vertex AI analysis in the background. Without
  always-allocated CPU, Cloud Run throttles the instance after the response
  and that background work stalls.

- **`--max-instances=1`**: this MVP keeps Socket.IO state in a single
  instance's memory. Firestore is the real persistent source of truth, but
  realtime broadcast delivery to connected dashboards only works reliably
  within one instance. Raising this later requires a shared pub/sub layer
  (e.g. Redis or a Firestore listener per instance) — out of scope for this
  MVP.
- **`--min-instances=0`**: the service scales to zero when idle, so it costs
  nothing between demos/calls. The tradeoff is a cold start (a few seconds)
  on the first request after idling — acceptable for a hackathon demo, not
  for a latency-sensitive production deployment.
- **`--session-affinity`**: helps route a given browser's requests back to
  the same instance, but does **not** by itself guarantee shared state
  across multiple instances — that's why `--max-instances=1` matters here,
  not session affinity alone.
- **`--timeout=3600`**: Cloud Run's actual maximum request duration is 60
  minutes regardless of this flag; the frontend's Socket.IO client is
  configured to reconnect automatically when a connection is cut.
- No end-to-end HTTP/2 is enabled — standard Cloud Run HTTP/1.1 + WebSocket
  upgrade is used, which is what Socket.IO expects here.

## 8. Get the actual service URL

```bash
gcloud run services describe clinova --region=<REGION> --project=<PROJECT_ID> --format="value(status.url)"
```

Use this real URL — never a guessed or invented one — everywhere you need
it (Vapi's Server URL, this project's own documentation, demo materials).

## Cost considerations

- `min-instances=0` + Cloud Run's free tier covers light, intermittent
  hackathon-demo usage at effectively no cost.
- Setting `min-instances=1` removes cold starts but keeps a container
  warm (and billed) continuously — only do this if you specifically need
  zero-cold-start latency during a live judged demo, and remember to scale
  back to 0 afterward.
- Firestore Native mode has its own free tier (50k reads / 20k writes per
  day as of this writing) — more than sufficient for a hackathon's worth
  of test calls.

## Validating the deployment

See [`ROUND2_DEMO_RUNBOOK.md`](./ROUND2_DEMO_RUNBOOK.md) for the full
checklist (health, readiness, SPA routing, webhook auth, Firestore
persistence, Socket.IO, and the real phone-call test).
