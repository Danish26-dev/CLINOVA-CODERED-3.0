// =====================================================================
// Hospital resolution for the hackathon MVP.
//
// Phase 5 of the spec requires resolving the hospital from the configured
// Vapi receiving-number mapping, never trusting a caller-supplied hospital
// ID. For this demonstration there is exactly one hospital and one
// configured Vapi phone number, so the mapping is a single static entry —
// but it is still looked up by the inbound phoneNumberId/assistantId, not
// accepted as input, so the same code path is correct if a second hospital
// is added later.
// =====================================================================

export const DEMO_HOSPITAL_ID = process.env.DEMO_HOSPITAL_ID || "CLN-HOSP-0001";

interface HospitalMapping {
  hospitalId: string;
  vapiAssistantId?: string;
  vapiPhoneNumberId?: string;
}

const HOSPITAL_MAPPINGS: HospitalMapping[] = [
  {
    hospitalId: DEMO_HOSPITAL_ID,
    vapiAssistantId: process.env.VAPI_ASSISTANT_ID || undefined,
    vapiPhoneNumberId: process.env.VAPI_PHONE_NUMBER_ID || undefined,
  },
];

/**
 * Resolves which hospital an inbound Vapi call belongs to, using the
 * assistantId/phoneNumberId Vapi sends — never a caller-supplied value.
 * Falls back to the single demo hospital if no explicit mapping matches,
 * since this MVP deployment only has one hospital configured.
 */
export function resolveHospitalId(assistantId?: string | null, phoneNumberId?: string | null): string {
  const match = HOSPITAL_MAPPINGS.find(
    (m) =>
      (assistantId && m.vapiAssistantId && m.vapiAssistantId === assistantId) ||
      (phoneNumberId && m.vapiPhoneNumberId && m.vapiPhoneNumberId === phoneNumberId)
  );
  return match?.hospitalId ?? DEMO_HOSPITAL_ID;
}

/** True only for hospitals configured in this deployment's mapping. */
export function isKnownHospital(hospitalId: string): boolean {
  return HOSPITAL_MAPPINGS.some((m) => m.hospitalId === hospitalId);
}

/** Keeps only the country code and last 3 digits visible, matching the
 *  frontend simulator's existing masking convention (see useCallStore.ts). */
export function maskPhoneNumber(raw: string | undefined | null): string {
  if (!raw) return "+•• ••• •••";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 6) return "+•• ••• •••";
  const cc = digits.slice(0, 2);
  const last = digits.slice(-3);
  return `+${cc} XXXX XX${last}`;
}
