import { createServer } from "node:http";
import { buildDeps, createApp } from "./app.js";
import { loadConfig } from "./config/env.js";
import { log } from "./utils/util.js";

const cfg = loadConfig();
const { app } = createApp(buildDeps(cfg));
const server = createServer(app);

// Cloud Run: listen on $PORT, bind all interfaces.
server.listen(cfg.port, "0.0.0.0", () => {
  log("INFO", "listening", { port: cfg.port, persistence: cfg.persistence, objectStore: cfg.objectStore, version: cfg.version, nodeEnv: cfg.nodeEnv });
  if (cfg.devAuth) log("WARNING", "dev_auth_enabled", { note: "Built-in development API keys are active. Never enable in production." });
});

function shutdown(signal: string) {
  log("INFO", "shutdown", { signal });
  server.close((err) => process.exit(err ? 1 : 0));
  setTimeout(() => process.exit(1), 8000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
