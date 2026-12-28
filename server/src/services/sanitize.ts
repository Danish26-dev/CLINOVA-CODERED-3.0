import type { CallSessionRecord } from "../types/call.js";

/** Removes server-only fields before a call session leaves the backend
 *  (REST responses, socket payloads). The dashboard only ever sees the
 *  masked caller number. */
export function toPublicCallSession(session: CallSessionRecord): Omit<CallSessionRecord, "callerNumberProtected" | "lastEventTimestamp"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { callerNumberProtected, lastEventTimestamp, ...rest } = session;
  return rest;
}
