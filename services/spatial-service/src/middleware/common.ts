import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { HttpError } from "../utils/errors.js";
import { log, newId } from "../utils/util.js";

export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = Date.now();
  const requestId = req.header("x-request-id") || newId("req");
  res.setHeader("x-request-id", requestId);
  res.on("finish", () => {
    if (req.path === "/health") return;
    log("INFO", "request", { requestId, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start });
  });
  next();
}

/** In-memory sliding window per client IP. Per-instance; Cloud Run max-instances bounds the total. */
export function rateLimit(opts: { windowMs: number; max: number }) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || "unknown";
    const now = Date.now();
    const recent = (hits.get(key) || []).filter((t) => now - t < opts.windowMs);
    if (recent.length >= opts.max) {
      res.setHeader("retry-after", Math.ceil(opts.windowMs / 1000));
      res.status(429).json({ error: { code: "rate_limited", message: "Too many requests" } });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10000) for (const [k, v] of hits) if (!v.some((t) => now - t < opts.windowMs)) hits.delete(k);
    next();
  };
}

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: "not_found", message: "Route not found" } });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: { code: "validation_failed", message: "Request validation failed", details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
    });
    return;
  }
  const e = err as { type?: string; status?: number; message?: string };
  if (e?.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "invalid_json", message: "Malformed JSON body" } });
    return;
  }
  if (e?.type === "entity.too.large") {
    res.status(413).json({ error: { code: "payload_too_large", message: "Request body too large" } });
    return;
  }
  log("ERROR", "unhandled", { path: req.path, error: err instanceof Error ? err.message : String(err) });
  res.status(500).json({ error: { code: "internal_error", message: "Internal error" } });
}
