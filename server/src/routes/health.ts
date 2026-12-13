import { Router, type Request, type Response } from "express";
import { isFirestoreConfigured } from "../services/firestore.js";

export const healthRouter = Router();

// Liveness: process is up and serving requests. Must never depend on
// external services, so Cloud Run doesn't kill a healthy container just
// because Firestore is briefly unreachable.
healthRouter.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Readiness: process is up AND its real dependencies are reachable.
healthRouter.get("/ready", (_req: Request, res: Response) => {
  const firestoreOk = isFirestoreConfigured();
  const ready = firestoreOk;
  res.status(ready ? 200 : 503).json({
    status: ready ? "ready" : "not_ready",
    firestore: firestoreOk ? "connected" : "unavailable",
    timestamp: new Date().toISOString(),
  });
});

// Public, non-secret config the frontend may need at runtime. Must never
// return API keys, webhook tokens, or any GCP/service-account credentials.
healthRouter.get("/config/public", (_req: Request, res: Response) => {
  res.json({
    appName: "CLINOVA",
    mode: "production",
    hospitalId: process.env.DEMO_HOSPITAL_ID || "CLN-HOSP-0001",
  });
});
