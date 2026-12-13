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
import { attachRealtimeServer } from "./services/realtime.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Cloud Run injects PORT; never hardcode 3000/5173. Default only matters for
// local `npm run dev` outside any container.
const PORT = Number(process.env.PORT) || 8080;

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

// ---- API routes ----
app.use("/api", healthRouter);
app.use("/api", callsRouter);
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
  cors: { origin: "*" }, // same-origin in production (single Cloud Run service); permissive for local dev across ports
  transports: ["websocket", "polling"],
});
attachRealtimeServer(io);

io.on("connection", (socket) => {
  console.log(`[socket.io] client connected: ${socket.id}`);
  socket.on("disconnect", (reason) => {
    console.log(`[socket.io] client disconnected: ${socket.id} (${reason})`);
  });
});

httpServer.listen(PORT, "0.0.0.0", () => {
  console.log(`[startup] CLINOVA server listening on 0.0.0.0:${PORT}`);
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
