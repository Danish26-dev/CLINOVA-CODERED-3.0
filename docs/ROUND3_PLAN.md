# Round 3 — Planned Work

This is a plan, not a promise with dates attached — hackathon follow-on
scope depends on what the judges actually want to see next. Each item
below states the real complexity involved, so priority can be chosen with
that in mind rather than assuming everything is equally quick.

## Priority 1 — Close the loop on the real phone call

Before anything else: run the real phone test end to end (see
[`ROUND2_DEMO_RUNBOOK.md`](./ROUND2_DEMO_RUNBOOK.md)) once the existing
Vapi assistant's Server URL is pointed at this deployment. Everything in
Round 2 is built and automated-tested, but a dashboard configuration step
only the project owner can perform, and the real call itself, are the only
remaining unverified parts of the core flow. This should happen before any
new Round 3 feature work, since it may surface integration issues (timing,
payload shape differences from the documented Vapi API) that are cheaper
to fix now than to discover after building on top of them.

## Priority 2 — AirGent Deployment: photo-based, not floor-plan-first

**Current state:** onboarding's AirGent step only supports enabling an
agent and picking its languages. The data model already has
`assignedDepartmentIds`/`assignedZoneIds` fields with no UI to set them.

**Planned:** replace (or add alongside) the current flow with photo-based
deployment — a hospital admin uploads photos of each physical zone
(reception desk, OPD corridor, diagnostics entrance, etc.), tags each photo
with a department/zone and caption, and assigns AirGents to those zones
directly, instead of requiring a floor-plan drawing first.

**Real complexity:** this needs a storage decision (object URLs /
IndexedDB for photos — never base64 strings stuffed into `localStorage`,
which doesn't scale to image data), a new onboarding step UI, and probably
a rethink of how `SpatialStep` and this new step relate (are zones defined
once and shared, or duplicated?). Estimated as a multi-day feature, not an
afternoon's work.

## Priority 3 — AR Pathway Studio

**Current state:** `/spatial-map/:mappingToken` exists as a manual-
waypoint + camera-preview page, but nothing in the desktop Spatial Studio
generates a link or QR code to it, so it's currently unreachable in
practice.

**Planned, in order:**
1. QR code / shareable link generation from the desktop Spatial Studio
   (smallest piece — unblocks actually using the existing mobile page).
2. WebXR feature detection (`navigator.xr`) with graceful fallback to the
   current manual-waypoint + camera-preview mode on devices/browsers
   without WebXR support.
3. JSON export from the mobile page / import on the desktop Spatial
   Studio, so a mapping session done on a phone can be brought back without
   a live backend round-trip — this stays frontend-only per the original
   constraint ("no fake live sync").

**Real complexity:** WebXR support varies significantly across devices and
browsers; the honest approach is to treat it as a progressive enhancement
over the existing manual mode, not a replacement for it. This is the
largest single piece of remaining scope — realistically multi-day, and the
weakest-signal item to commit to without first checking which devices the
judges/demo audience will actually use.

## Priority 4 — Multi-instance realtime (if usage requires it)

**Current state:** Cloud Run is deployed with `--max-instances=1` so
Socket.IO broadcasts reliably reach every connected dashboard from the one
instance holding them in memory. Firestore is already the real persistent
source of truth — this limitation is specifically about live broadcast
fan-out, not data durability.

**Planned, only if real usage demands it:** introduce a shared pub/sub
layer (Redis, or a Firestore listener per instance) so Socket.IO events can
fan out correctly across multiple Cloud Run instances, then raise
`--max-instances`. Not worth doing speculatively — a single hospital demo
scenario doesn't need it yet.

## Priority 5 — Backend-executed Vapi tools

**Current state:** `tool-calls` webhook messages are received but
intentionally unhandled, because no tools are registered on the current
assistant.

**Planned, if the product direction calls for it:** if CLINOVA Reception
is given real tools in Vapi (e.g. "check appointment availability" backed
by real data instead of the demo seed), implement the specific tool
handler(s) first, register them in Vapi, *then* enable that handling here
— never add speculative handling for a tool that doesn't exist yet.

## Explicitly not planned

- Replacing Vapi or Twilio with anything else — not under consideration.
- A general-purpose hospital management backend beyond what each specific
  real flow needs. The scoping discipline from Round 2 ("minimum necessary
  backend, not the entire HMS") carries forward.
- Real patient health data of any kind in any test/demo call.
