import { io, type Socket } from "socket.io-client";

// Single shared Socket.IO connection to the CLINOVA backend. Same-origin in
// production (the backend serves the built frontend from the same Cloud Run
// service), so no explicit URL is needed there. In local dev (`vite dev` on
// :5173 talking to the backend on :8080), set VITE_BACKEND_URL.
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || undefined;

let socket: Socket | null = null;

export function getRealtimeSocket(): Socket {
  if (socket) return socket;
  socket = io(BACKEND_URL, {
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });
  return socket;
}
