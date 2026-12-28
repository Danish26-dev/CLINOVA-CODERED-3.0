# Docker

## Build

```bash
docker build -t clinova:local .
# equivalent to: docker build -t clinova:local .
```

This is a three-stage build:

1. **frontend-build** — installs frontend deps, runs `npm run build` (tsc +
   vite build) into `dist/`.
2. **backend-build** — installs `backend/`'s deps, runs `npm run build` (tsc)
   into `backend/dist/`.
3. **runtime** — Alpine Node image, production-only backend dependencies,
   the compiled backend at `/app/dist`, the built frontend at `/app/public`,
   running as a non-root user.

## Run locally

```bash
cp .env.example .env
# edit .env — set VAPI_WEBHOOK_BEARER_TOKEN to any value for local testing

docker run --rm -p 8080:8080 --env-file .env clinova:local
# equivalent to: docker run --rm -p 8080:8080 --env-file .env clinova:local
```

For the container to reach a real Firestore database locally, mount your
gcloud Application Default Credentials into it, e.g.:

```bash
docker run --rm -p 8080:8080 --env-file .env \
  -e GOOGLE_APPLICATION_CREDENTIALS=/tmp/adc.json \
  -v "$HOME/.config/gcloud/application_default_credentials.json:/tmp/adc.json:ro" \
  clinova:local
```

(On Windows, substitute `%APPDATA%\gcloud\application_default_credentials.json`.)

Without this, `/api/ready` will report `firestore: unavailable` and
`/api/calls` will return `503` — the webhook endpoint will still accept and
acknowledge requests, but nothing will be persisted. This is intentional:
a Firestore misconfiguration is surfaced, never silently swapped for an
in-memory fallback in a way that looks like success.

## Verify

With the container running:

```bash
node backend/scripts/smoke-test.mjs
# equivalent to: node backend/scripts/smoke-test.mjs
```

This checks, against the running container:
- `GET /api/health` responds
- The frontend's `index.html` loads with a real `<div id="root">`
- A deep client-side route (`/hospital/command`) returns 200 via the SPA
  fallback instead of a 404
- The webhook rejects a request with no `Authorization` header
- If `VAPI_WEBHOOK_BEARER_TOKEN` is set in your shell when you run the test,
  it also sends one valid test webhook fixture and confirms it's accepted

For a full call-lifecycle check (status transitions, transcript
deduplication, out-of-order protection) against a running instance:

```bash
VAPI_WEBHOOK_BEARER_TOKEN=<your-token> node backend/scripts/full-lifecycle-test.mjs
```

And for real-time broadcast delivery over an actual Socket.IO connection:

```bash
VAPI_WEBHOOK_BEARER_TOKEN=<your-token> node backend/scripts/socket-test.mjs
```

## What NOT to do

- Never commit a real `.env` file (`.gitignore` already excludes it).
- Never bake a real `VAPI_WEBHOOK_BEARER_TOKEN` or a service-account JSON
  key into the image — production uses Secret Manager and the Cloud Run
  runtime service account's Application Default Credentials instead (see
  [`GCP_DEPLOYMENT.md`](./GCP_DEPLOYMENT.md)).
