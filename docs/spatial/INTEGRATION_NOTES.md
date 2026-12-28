# Integration Notes for the Core CLINOVA Backend

Status: **proposal.** Nothing here has been agreed with or implemented by the core backend owner. The spatial service does not require any change to its architecture to be consumed this way.

## 1. Environment variables for the core backend

```
SPATIAL_SERVICE_URL=https://clinova-spatial-service-501587788016.asia-south1.run.app
SPATIAL_SERVICE_KEY=<navix-service key from Secret Manager>   # role "service": routing and destination lookup only
# Only when the webhook receiver exists:
SPATIAL_WEBHOOK_SECRET=<shared signing secret>
SPATIAL_WEBHOOK_TOKEN=<optional bearer token>
```
Put the key in Secret Manager and mount it on the `clinova` service as a secret. It is currently stored as part of the JSON secret `clinova-spatial-api-keys` (entry `navix-service`). Ask the project owner to copy that one value into a separate secret for the core backend so the core service never has to read the admin key.

## 2. Calling NAVIX (TypeScript, no extra dependencies)

```ts
type RouteStatus = "AVAILABLE" | "NO_ROUTE" | "RESTRICTED" | "NOT_PUBLISHED" | "AMBIGUOUS" | "NOT_FOUND" | "BUILDING_REQUIRED";
interface NavixRoute {
  status: RouteStatus; reason?: string; needsStaff?: boolean;
  directions?: Array<{ step: number; kind: string; text: string }>;
  candidates?: Array<{ destinationId: string; name: string; floorName: string | null }>;
  accessible?: boolean; distanceMetres?: number | null; estimatedDurationSeconds?: number | null; estimateComplete?: boolean;
  mapVersion?: number; routeId?: string;
}

export async function navixRoute(body: Record<string, unknown>): Promise<NavixRoute> {
  const res = await fetch(`${process.env.SPATIAL_SERVICE_URL}/api/v1/routes/calculate`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.SPATIAL_SERVICE_KEY}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`NAVIX ${res.status}`);   // 4xx/5xx are failures. Routing outcomes are always 200.
  return (await res.json()) as NavixRoute;
}
```

Voice flow:

1. The journey engine knows the hospital and the department the patient needs. Send `hospitalId`, `destinationName` (or `destinationId` if the core app stores spatial destination ids), and a start (`sourceName: "Reception"`, a node id, or a scanned `sourceAnchorCode`). Pass `accessibility.wheelchairAccessible` when the patient said so. Pass `journeyRef` as the journey id.
2. `AVAILABLE`: read `directions[].text` in order. If `estimateComplete` is false, do not state a total time or distance.
3. `AMBIGUOUS`: ask the patient to choose from `candidates[].name`, then resend with `destinationId`.
4. `NO_ROUTE`, `RESTRICTED`, `NOT_PUBLISHED`: do not improvise directions. Hand over to staff using the existing escalation path, with `reason`.
5. A corridor or lift closes: resend the same request with `blockedNodeIds` or `blockedEdgeIds`.

A request that fails (timeout, 5xx) should be treated like `NOT_PUBLISHED`: no invented route.

## 3. Webhook receiver (when the core app is ready)

```ts
import { createHmac, timingSafeEqual } from "node:crypto";
import express from "express";

// Mount BEFORE express.json(), because the signature covers the raw bytes.
app.post("/api/spatial/events", express.raw({ type: "application/json", limit: "256kb" }), async (req, res) => {
  const ts = Number(req.header("x-clinova-timestamp"));
  const sig = req.header("x-clinova-signature") ?? "";
  const expected = `v1=${createHmac("sha256", process.env.SPATIAL_WEBHOOK_SECRET!).update(`${ts}.${req.body.toString()}`).digest("hex")}`;
  const ok = sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) && Math.abs(Date.now() / 1000 - ts) < 300;
  if (!ok) return res.status(401).end();

  const event = JSON.parse(req.body.toString());
  // Deduplicate: create() fails if the document exists. Replace with the app's own store.
  try { await firestore.collection("spatial_events_seen").doc(event.eventId).create({ at: new Date() }); }
  catch { return res.status(204).end(); }               // already handled

  broadcast(`spatial:${event.type}`, event.hospitalId, event);   // re-emit on hospital:<id> through the existing Socket.IO server
  res.status(204).end();
});
```
Then set `SPATIAL_EVENT_WEBHOOK_URL=https://<clinova host>/api/spatial/events` and the secret on the spatial service and redeploy it. Add a Cloud Scheduler job calling `POST /api/v1/events/sweep` with an admin key every minute.

## 4. Command dashboard

- A link to `/hospital/command/spatial-studio` in the sidebar is a one-line change in `CommandLayout.tsx` (owned by the core developer). Studio works at that URL today.
- To show map status in Command without embedding Studio, call `GET /api/v1/maps?hospitalId=` with a viewer key (map status, published version) and `GET /api/v1/destinations?hospitalId=`.

## 5. Open questions for the core backend owner

1. Receiver path and secret name for the webhook.
2. Are spatial destination ids stored on appointments or departments, or should the core app always send `destinationName`?
3. Which hospital ids are real at go-live, so the service keys list them and not the demo hospital?
4. Who owns the Cloud Scheduler job for event sweeping?
