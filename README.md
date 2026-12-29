# CLINOVA

**Beyond Reception. Into Every Patient Journey.**
CODE RED '26 · Cassette Labs track · PS 01 (voice-first autonomous hospital receptionist) · Team Corsair Devs

A patient calls the hospital. **CLINOVA Reception** (Vapi + Twilio) answers in English, Hindi or Kannada. It books, reschedules and cancels appointments through real hospital tools, and it transfers emergencies to the hospital's escalation desk. At the hospital, the patient opens the **CLINOVA patient app**. **ARRIVA** checks them in and asks which booking they're here for, then four more AirGents talk them along a path drawn by staff: **NAVIX**, **CONSULTA**, **SERVIX** and **CONTINUA**. Staff watch all of it live in **CLINOVA Command**.

**Live:** https://clinova-501587788016.asia-south1.run.app (Google Cloud Run, `asia-south1`)

| Who | Where |
|---|---|
| Hospital staff | `/login` → Hospital → **CLINOVA Command** |
| Patients | Landing page → **Patient Login** (the phone number you booked with + its last 4 digits as PIN) |
| Patient visit (AirGents) | `/app/visit/CLN-HOSP-0001`, or **I'm at the hospital** in the patient app |
| Staff on site (draw paths) | `/app/` → paste a deployment link from Command → Deploy AirGents |

---

## What it does

### 1. CLINOVA Reception (phone)
- Real calls through **Twilio → Vapi → `POST /api/vapi/webhook`**. The caller's verified phone number is their identity; a spoken name alone never identifies anyone.
- **Hospital tools** (Zod-validated, idempotent, hospital-scoped):
  - `lookup_patient`
  - `check_appointment_availability`
  - `book_appointment`
  - `reschedule_appointment`
  - `cancel_appointment`
  - `get_department_information` (grounded in approved documents with **Vertex AI `gemini-3.8-flash`**)
  - `get_queue_status`
  - `get_administrative_status`
  - `escalate_to_staff`
- **Several bookings on one number:** reschedule and cancel ask *which* booking (department, date, time or reference) before changing anything.
- **CLINOVA Guard:** deterministic emergency-language rules, including Hindi transliterations, run on every caller line.
- **Emergency transfer:** Guard or an emergency/high-urgency escalation transfers the **live call** to the hospital's escalation number, via Vapi live call control.
- **Post-call intelligence:** a Vertex AI summary and structured extraction for every call.

### 2. CLINOVA patient app (PWA, installable)
- **Login:** the phone number used to book + its last 4 digits as PIN. Brute force is limited per IP and per number.
- **Pages:**
  - Real appointments, with a **Cancel** button.
  - Live journey: which AirGents you've met and what you answered.
  - Reception numbers.
- **I'm at the hospital** hands you over to ARRIVA.

### 3. AirGents on site (`/app`, Android Chrome)
- **Operator** (hospital staff):
  1. Paste a deployment link and photograph each agent's spot.
  2. Open the camera and walk (or use the joystick) to **draw the path**, placing the five agents along it.
  3. Deploy.
  - **Compass mode** works on any phone (live camera + steps + compass, plus an on-screen compass dial and joystick for demos). **AR mode** uses ARCore (WebXR) where available.
- **Patient:**
  - **ARRIVA** lists every booking on the number, asks which one, and verifies the first letter of the name. It then lights **Path to {department}**.
  - Each AirGent greets the patient within **200 inches (5.08 m)**, by voice or with tap answers:
    - **NAVIX:** which way to turn, and whether to use the step-free route.
    - **CONSULTA:** verifies the appointment time.
    - **SERVIX:** lab or pharmacy.
    - **CONTINUA:** payment, then offers the path to the next booking.
- **Demo paths:** Command can create ready-made paths (Orthopaedics turns right, Gynaecology turns left) to demonstrate with the joystick.

### 4. CLINOVA Command (hospital dashboard)
Every page reads the real system (Firestore), updated live over Socket.IO:

| Page | Shows |
|---|---|
| Overview | Live calls, upcoming appointments, open escalations, patients on site, AirGent paths, recent calls, latest activity |
| Reception | Setup checks, calls today/week, what Reception did, languages heard |
| AirGents | Per-agent patients today, answers, who is with a patient now; deployed paths |
| Patient Journeys | Checked-in patients and the AirGents they've met |
| Deploy AirGents | Operator deployment links, demo paths, patient QR |
| Spatial Studio | Floor mapping with the spatial service |
| Appointments | Every booking: search, filters, **cancel** |
| Call Centre | Live transcripts, tool activity, summaries, escalations |
| Escalations | Guard + Reception escalations: acknowledge, resolve, record the responder |
| Staff | Staff directory: on duty, escalation responders |
| Settings | Departments, slots, working days, hours, **escalation number**, Reception numbers, languages; system status |

### Pricing (landing page)
| Plan | Price | Includes |
|---|---|---|
| Clinic | ₹9,999 / month | 500 calls, 2,000 voice minutes, AI receptionist, booking, follow-ups, live dashboard, escalation |
| **Professional** (most popular) | ₹19,999 / month | 1,500 calls, 6,000 minutes, five AirGents, journey tracking, NAVIX navigation, analytics |
| Enterprise | ₹39,999 / month | 4,000 calls, 16,000 minutes, Spatial Studio + AR navigation, access controls and audit trails, custom integrations |

---

## Architecture

```mermaid
flowchart TB
    Phone["Patient phone call"] --> Twilio["Twilio number"] --> Vapi["Vapi: CLINOVA Reception"]
    subgraph CloudRun["Google Cloud Run: service clinova"]
        Webhook["/api/vapi/webhook<br/>events + tool calls"]
        Tools["Hospital tools"]
        Guard["CLINOVA Guard"]
        Transfer["Emergency transfer<br/>(Vapi live call control)"]
        Post["Post-call intelligence"]
        API["REST + Socket.IO"]
        Static["Frontend: landing, Command,<br/>patient app, /app AirGents"]
        Webhook --> Tools & Guard & Post
        Guard --> Transfer
        Tools --> Transfer
    end
    Vapi <--> Webhook
    Transfer -- "transfer to escalation number" --> Vapi
    Tools & Guard & Post & API --> Firestore[("Firestore")]
    Tools & Post --> Vertex["Vertex AI gemini-3.8-flash"]
    API --> Command["CLINOVA Command"]
    API --> PatientApp["Patient app + AirGents PWA"]
    API <--> Spatial["clinova-spatial-service<br/>(Spatial Studio / NAVIX)"]
```

**Firestore collections:**
- `hospitals`, `patients`, `appointments`, `patient_journeys`
- `escalations`, `staff`
- `clinova_call_sessions`, `clinova_call_events`, `transcripts`
- `knowledge_documents`, `audit_logs`, `tool_executions`
- `airgent_deployments` (with `photos`), `patient_sessions`

## Repository layout

```
├── frontend/                 React + TypeScript (Vite)
│   ├── src/features/command/     CLINOVA Command pages
│   ├── src/features/patients/    patient app (login, appointments, journey, visit)
│   ├── src/features/airgent-app/ /app PWA: deploy paths, patient visit, AirGent dialogs,
│   │                             compass mode (walkMode.ts), AR (arScene.ts)
│   ├── src/components/           landing page sections (incl. pricing/)
│   └── tests/                    Puppeteer end-to-end tests
├── backend/                  Node.js + TypeScript (Express + Socket.IO)
│   ├── src/routes/               vapiWebhook, calls, commandData, patientPortal, airgentApp, journeyNavigation
│   ├── src/services/             tools, guard, callTransfer, vertexAi, postCall, domainStore, airgents, navix
│   └── scripts/                  tests, Vapi configuration, data maintenance
├── services/spatial-service/ spatial mapping service (separate Cloud Run service)
├── docs/                     architecture, Vapi, deployment, security, spatial
└── Dockerfile                one image: built frontend + backend
```

## Running locally

```bash
# backend
cd backend && npm ci
gcloud auth application-default login          # Firestore + Vertex AI
PORT=8080 VAPI_WEBHOOK_BEARER_TOKEN=<token> GOOGLE_CLOUD_PROJECT=<project> \
GOOGLE_CLOUD_LOCATION=global GOOGLE_GENAI_USE_VERTEXAI=true npm run build && npm start

# frontend
cd frontend && npm ci
VITE_BACKEND_URL=http://localhost:8080 npm run dev       # http://localhost:5173
```

Configuration is environment variables only (see `.env.example`). Secrets come from Secret Manager in production and are never committed.

## Deployment

```bash
gcloud builds submit --region=asia-south1 --tag=asia-south1-docker.pkg.dev/<project>/clinova-images/clinova:<tag> .
gcloud run deploy clinova --region=asia-south1 --image=asia-south1-docker.pkg.dev/<project>/clinova-images/clinova:<tag>
```

**Vapi assistant setup** (each script backs up the assistant first and dry-runs by default; add `--apply` to change it):

| Script | Purpose |
|---|---|
| `backend/scripts/configure-vapi.mjs` | Server URL, server messages and the hospital tools |
| `backend/scripts/configure-vapi-transfer.mjs` | Live call control + the emergency-transfer prompt |
| `backend/scripts/configure-vapi-cancel.mjs` | The `cancel_appointment` tool; reschedule asks which booking |

More detail: [`docs/GCP_DEPLOYMENT.md`](./docs/GCP_DEPLOYMENT.md) and [`docs/VAPI_INTEGRATION.md`](./docs/VAPI_INTEGRATION.md).

## Verification

All suites below pass against the deployed Cloud Run service. They send the same JSON as Vapi and drive real browsers (Puppeteer). They don't replace a real phone call.

| Suite | Covers |
|---|---|
| `backend/scripts/receptionist-e2e-test.mjs` | booking, reschedule, Guard, escalation acknowledge/resolve, idempotency, masking, hospital isolation, Vertex AI summary |
| `backend/scripts/cancel-and-command-test.mjs` | cancel by phone (asks which booking), reschedule selection, staff cancel, Command endpoints |
| `backend/scripts/emergency-transfer-test.mjs` | Guard and emergency escalation transfer the live call (against a fake Vapi control endpoint) |
| `frontend/tests/e2e-patient-portal.mjs` | phone + PIN login, real bookings, hand-off to ARRIVA, multi-booking check-in, lockout |
| `frontend/tests/e2e-demo-journey.mjs` | two bookings, live and demo paths, talking AirGents, verification, path switch, spoken names, compass dial |
| `frontend/tests/e2e-command-pages.mjs` | every Command page on real data; patient-app cancellation |
| `frontend/tests/e2e-airgent-app.mjs`, `e2e-compass-mode.mjs` | operator deployment and patient visit (simulation and compass mode) |

`backend/scripts/cleanup-test-data.mjs --backup <dir> [--apply]` removes test records (it writes a backup first).

## Known limitations

- **Staff access:** CLINOVA Command has no staff login yet. Dashboard APIs are open unless `DASHBOARD_ACCESS_TOKEN` is set.
- **Patient PIN:** the patient PIN is the last 4 digits of the patient's own number. That's fine for a demo; production needs an SMS one-time code.
- **On-site positioning:**
  - Compass mode uses step counting and the compass, which drift about 1 m over 15 m.
  - AR mode needs an ARCore phone.
  - Indoor GPS is used only for the 150 m "you're near the hospital" alert.
- **Emergency transfer:** needs the Twilio account to allow calls to the escalation number's country (Geo permissions; on a trial account, verified numbers).
- **Socket.IO:** runs on a single Cloud Run instance. Firestore is the source of truth, and clients resync over REST.
- **Onboarding:** the hospital onboarding wizard is still browser-only.
