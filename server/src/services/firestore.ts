import { Firestore, FieldValue } from "@google-cloud/firestore";
import type { CallSessionRecord, CallEventRecord, CallStatus } from "../types/call.js";
import { isTerminalStatus } from "../types/call.js";

const SESSIONS_COLLECTION = "clinova_call_sessions";
const EVENTS_COLLECTION = "clinova_call_events";

// Lazily constructed so a missing/misconfigured Firestore doesn't crash the
// whole process at import time — it surfaces as a clear, logged error on the
// first actual read/write instead, per the "visible failure, not a silent
// fallback to memory" requirement.
let firestoreClient: Firestore | null = null;
let firestoreInitError: Error | null = null;

function getFirestore(): Firestore {
  if (firestoreClient) return firestoreClient;
  if (firestoreInitError) throw firestoreInitError;
  try {
    // Application Default Credentials — on Cloud Run this is the runtime
    // service account automatically. Locally, `gcloud auth application-default
    // login` or GOOGLE_APPLICATION_CREDENTIALS must be set (see docs/DOCKER.md).
    // Vapi payloads are sparse by nature (many optional fields genuinely
    // absent depending on message type) — ignore `undefined` rather than
    // rejecting the whole write, instead of hand-stripping every object.
    firestoreClient = new Firestore({ ignoreUndefinedProperties: true });
    return firestoreClient;
  } catch (err) {
    firestoreInitError = err instanceof Error ? err : new Error(String(err));
    throw firestoreInitError;
  }
}

export function isFirestoreConfigured(): boolean {
  try {
    getFirestore();
    return true;
  } catch {
    return false;
  }
}

/**
 * Idempotent upsert for a call session. Uses the Vapi call ID as the Firestore
 * document ID directly, so repeated webhook deliveries for the same call never
 * create duplicate sessions. Out-of-order protection: once a call has reached
 * a terminal status (completed/failed), a later event claiming a non-terminal
 * status (e.g. a delayed "ringing") is ignored for the `status` field only —
 * other fields (transcript, summary) can still be merged in.
 */
export async function upsertCallSession(
  callId: string,
  patch: Partial<CallSessionRecord>,
  options: { protectTerminalStatus?: boolean } = {}
): Promise<void> {
  const db = getFirestore();
  const ref = db.collection(SESSIONS_COLLECTION).doc(callId);

  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as CallSessionRecord) : null;

    const next: Partial<CallSessionRecord> = { ...patch };

    if (options.protectTerminalStatus && existing && isTerminalStatus(existing.status) && patch.status && !isTerminalStatus(patch.status)) {
      // Drop the stale status change — keep everything else in the patch.
      delete next.status;
    }

    next.updatedAt = FieldValue.serverTimestamp();
    if (!existing) {
      next.createdAt = FieldValue.serverTimestamp();
    }

    tx.set(ref, next, { merge: true });
  });
}

export async function getCallSession(callId: string): Promise<CallSessionRecord | null> {
  const db = getFirestore();
  const snap = await db.collection(SESSIONS_COLLECTION).doc(callId).get();
  if (!snap.exists) return null;
  return { ...(snap.data() as CallSessionRecord), callId };
}

export async function listRecentCallSessions(limit = 25): Promise<CallSessionRecord[]> {
  const db = getFirestore();
  const snap = await db
    .collection(SESSIONS_COLLECTION)
    .orderBy("updatedAt", "desc")
    .limit(limit)
    .get();
  return snap.docs.map((d) => ({ ...(d.data() as CallSessionRecord), callId: d.id }));
}

export async function listActiveCallSessions(hospitalId?: string): Promise<CallSessionRecord[]> {
  const db = getFirestore();
  let q = db.collection(SESSIONS_COLLECTION).where("status", "in", ["ringing", "in-progress"]);
  if (hospitalId) q = q.where("hospitalId", "==", hospitalId);
  const snap = await q.get();
  return snap.docs.map((d) => ({ ...(d.data() as CallSessionRecord), callId: d.id }));
}

/**
 * Records a webhook event for audit/debug history. Deduplicates on
 * (callId + eventId) where an eventId is derivable (Vapi doesn't always send
 * one — we synthesise a stable key from type+timestamp when absent, so exact
 * duplicate deliveries from Vapi's own retry behaviour don't create two rows).
 */
export async function recordCallEvent(event: CallEventRecord): Promise<void> {
  const db = getFirestore();
  await db.collection(EVENTS_COLLECTION).doc(event.eventId).set(
    {
      ...event,
      receivedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

/**
 * Appends one FINAL transcript line to the session, transactionally.
 * Partials are never persisted (they're broadcast live only), so the stored
 * transcript has exactly one row per utterance. An identical final line
 * from the same speaker (a retried delivery) is ignored. Each final line is
 * also written to the `transcripts` collection under a deterministic ID.
 */
export async function appendFinalTranscriptLine(
  callId: string,
  hospitalId: string,
  line: { speaker: "caller" | "assistant"; text: string; timestamp: string }
): Promise<boolean> {
  const db = getFirestore();
  const ref = db.collection(SESSIONS_COLLECTION).doc(callId);
  const appended = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as CallSessionRecord) : null;
    const transcript = existing?.transcript ? [...existing.transcript] : [];
    const last = transcript[transcript.length - 1];
    if (last && last.speaker === line.speaker && last.text === line.text) return false;
    transcript.push({ ...line, isFinal: true });
    tx.set(
      ref,
      {
        hospitalId,
        transcript,
        updatedAt: FieldValue.serverTimestamp(),
        ...(existing ? {} : { createdAt: FieldValue.serverTimestamp() }),
      },
      { merge: true }
    );
    return true;
  });
  if (appended) {
    const transcriptId = `${callId}_${Buffer.from(`${line.speaker}|${line.text}`).toString("base64url").slice(0, 60)}`;
    await db.collection("transcripts").doc(transcriptId).set(
      { transcriptId, callId, hospitalId, speaker: line.speaker, text: line.text, timestamp: line.timestamp, isFinal: true },
      { merge: true }
    );
  }
  return appended;
}

/** Appends or updates a tool-activity entry on the session (by toolCallId). */
export async function recordToolActivity(
  callId: string,
  activity: { toolCallId: string; toolName: string; status: "started" | "completed" | "failed"; resultSummary: string | null; timestamp: string }
): Promise<void> {
  const db = getFirestore();
  const ref = db.collection(SESSIONS_COLLECTION).doc(callId);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const existing = snap.exists ? (snap.data() as CallSessionRecord) : null;
    const list = existing?.toolActivity ? [...existing.toolActivity] : [];
    const idx = list.findIndex((a) => a.toolCallId === activity.toolCallId);
    if (idx >= 0) list[idx] = activity;
    else list.push(activity);
    tx.set(ref, { toolActivity: list, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  });
}

/** Paginated, hospital-scoped call history. `cursor` is the callId of the
 *  last item from the previous page. */
export async function listCallSessionsPage(hospitalId: string, limit: number, cursor?: string): Promise<{ sessions: CallSessionRecord[]; nextCursor: string | null }> {
  const db = getFirestore();
  let q = db.collection(SESSIONS_COLLECTION).where("hospitalId", "==", hospitalId).orderBy("updatedAt", "desc").limit(limit);
  if (cursor) {
    const cursorSnap = await db.collection(SESSIONS_COLLECTION).doc(cursor).get();
    if (cursorSnap.exists) q = q.startAfter(cursorSnap);
  }
  const snap = await q.get();
  const sessions = snap.docs.map((d) => ({ ...(d.data() as CallSessionRecord), callId: d.id }));
  return { sessions, nextCursor: snap.docs.length === limit ? snap.docs[snap.docs.length - 1].id : null };
}

export async function listCallEvents(callId: string, limit = 200): Promise<Record<string, unknown>[]> {
  const db = getFirestore();
  const snap = await db.collection(EVENTS_COLLECTION).where("callId", "==", callId).limit(limit).get();
  return snap.docs.map((d) => d.data());
}

export type { CallStatus };
