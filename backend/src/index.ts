import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

import { healthRouter } from "./routes/health.js";
import { callsRouter } from "./routes/calls.js";
import { vapiWebhookRouter, registerVapiWebhookRoute } from "./routes/vapiWebhook.js";
import { journeyNavigationRouter } from "./routes/journeyNavigation.js";
import { spatialEventsHandler } from "./routes/spatialEvents.js";
import { airgentAppRouter, uploadAgentPhoto } from "./routes/airgentApp.js";
import { patientPortalRouter } from "./routes/patientPortal.js";
import { commandDataRouter } from "./routes/commandData.js";
import { attachRealtimeServer } from "./services/realtime.js";
import { rateLimit } from "./middleware/rateLimit.js";
import { ensureHospitalSeed, ensureKnowledgeSeed } from "./services/domainStore.js";
import { DEMO_HOSPITAL_ID } from "./services/hospital.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Cloud Run injects PORT; never hardcode 3000/5173. Default only matters for
// local `npm run dev` outside any container.
const PORT = Number(process.env.PORT) || 8080;

// Production is same-origin (one Cloud Run service serves frontend + API),
// so CORS only needs to allow explicitly configured dev origins.
const ALLOWED_ORIGINS = (process.env.FRONTEND_ORIGIN || process.env.SOCKET_CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const app = express();
app.set("trust proxy", 1); // Cloud Run sits behind Google's front end; needed for correct req.ip in rate limiting
app.disable("x-powered-by");
app.use(cors({ origin: ALLOWED_ORIGINS }));
// Spatial-service webhook: HMAC over the raw bytes, so it must be mounted
// before express.json() consumes the body.
app.post("/api/spatial/events", rateLimit({ windowMs: 60_000, max: 600 }), express.raw({ type: "application/json", limit: "256kb" }), (req, res) => {
  spatialEventsHandler(req, res).catch((err) => {
    console.error("[spatial-events] handler error:", err instanceof Error ? err.message : err);
    if (!res.headersSent) res.status(500).json({ error: "internal_error" });
  });
});
// Operator PWA photo upload: raw image bytes (before express.json).
app.put("/api/deploy-session/photos/:agent", rateLimit({ windowMs: 60_000, max: 30 }), express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: "1mb" }), (req, res) => {
  uploadAgentPhoto(req, res).catch(() => !res.headersSent && res.status(500).json({ error: "internal_error" }));
});
// Path uploads can be a few thousand points.
app.use("/api/deploy-session/deploy", express.json({ limit: "2mb" }));
app.use(express.json({ limit: "1mb" }));

// ---- API routes ----
app.use("/api/vapi", rateLimit({ windowMs: 60_000, max: 600 })); // Vapi sends many events per call
const generalLimiter = rateLimit({ windowMs: 60_000, max: 240 });
// Machine-to-machine webhooks (Vapi, spatial service) have their own limiters.
app.use("/api", (req, res, next) => (req.path.startsWith("/vapi/") || req.path === "/spatial/events" ? next() : generalLimiter(req, res, next)));
app.use("/api", healthRouter);
app.use("/api", callsRouter);
app.use("/api", journeyNavigationRouter);
app.use("/api", airgentAppRouter);
app.use("/api", patientPortalRouter);
app.use("/api", commandDataRouter);
registerVapiWebhookRoute();
app.use("/api/vapi", vapiWebhookRouter);

// ---- Static frontend (built Vite app) ----
// The Docker image places the compiled backend at /app/dist/index.js and the
// built frontend at /app/public (siblings under /app — see Dockerfile), so
// from dist/ it's one level up then into public/. Locally without a build
// present, these routes simply won't match anything and the API still works
// on its own.
const FRONTEND_DIST = path.resolve(__dirname, "../public");
if (fs.existsSync(FRONTEND_DIST)) {
  app.use(express.static(FRONTEND_DIST));
  // SPA fallback: any non-API GET request that doesn't match a static file
  // returns index.html, so client-side routes (e.g. /hospital/command,
  // /patient/home) work on direct navigation and on refresh.
  app.get(/^\/(?!api\/).*/, (_req, res) => {
    res.sendFile(path.join(FRONTEND_DIST, "index.html"));
  });
} else {
  console.warn(`[startup] frontend build not found at ${FRONTEND_DIST} — serving API only.`);
}

const httpServer = createServer(app);

const io = new SocketIOServer(httpServer, {
  cors: { origin: ALLOWED_ORIGINS }, // same-origin in production needs no CORS; this only allows configured dev origins
  transports: ["websocket", "polling"],
});
attachRealtimeServer(io);

io.on("connection", (socket) => {
  console.log(`[socket.io] client connected: ${socket.id}`);

  // Hospital-room isolation: a dashboard client must explicitly join the
  // hospital it's viewing before it receives any clinova:* events for that
  // hospital. Falls back to the single demo hospital if the client doesn't
  // send one (keeps the existing frontend working without a client change,
  // though the frontend has been updated to send this explicitly).
  socket.on("hospital:subscribe", (hospitalId: unknown) => {
    const id = typeof hospitalId === "string" && hospitalId.trim() ? hospitalId.trim() : process.env.DEMO_HOSPITAL_ID || "CLN-HOSP-0001";
    socket.join(`hospital:${id}`);
    console.log(`[socket.io] ${socket.id} subscribed to hospital:${id}`);
  });
  // Default subscription so existing/updated frontend code that connects
  // without explicitly calling hospital:subscribe still receives events for
  // the single-hospital demo deployment.
  socket.join(`hospital:${process.env.DEMO_HOSPITAL_ID || "CLN-HOSP-0001"}`);

  socket.on("disconnect", (reason) => {
    console.log(`[socket.io] client disconnected: ${socket.id} (${reason})`);
  });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`[startup] CLINOVA server listening on 0.0.0.0:${PORT}`);
  // Idempotent: only creates the demo hospital/knowledge docs if absent,
  // never overwrites edited operational data.
  Promise.all([ensureHospitalSeed(DEMO_HOSPITAL_ID), ensureKnowledgeSeed(DEMO_HOSPITAL_ID)])
    .then(() => console.log(`[startup] hospital ${DEMO_HOSPITAL_ID} configuration verified in Firestore.`))
    .catch((err) => console.error("[startup] hospital seed failed (Firestore unavailable?):", err instanceof Error ? err.message : err));
});

// ---- Graceful shutdown ----
// Cloud Run sends SIGTERM before stopping a revision/instance; close
// Socket.IO and the HTTP server cleanly instead of dropping connections.
function shutdown(signal: string) {
  console.log(`[shutdown] received ${signal}, closing server...`);
  io.close();
  httpServer.close((err) => {
    if (err) {
      console.error("[shutdown] error during close:", err);
      process.exit(1);
    }
    console.log("[shutdown] closed cleanly.");
    process.exit(0);
  });
  // Force-exit if close hangs (e.g. a lingering keep-alive socket).
  setTimeout(() => process.exit(1), 8000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
