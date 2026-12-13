import type { AirGentId } from "../../models";

// Distinct marker geometry per agent (not five unrelated icons — one shared
// visual language of a rounded square "operational chip" with a unique
// internal glyph), matching the brand's AirGent colour philosophy:
// ARRIVA = Navy, NAVIX = Cobalt, CONSULTA = Navy/Cobalt layered,
// SERVIX = Cobalt + red detail, CONTINUA = Navy + red endpoint detail.

export function AirGentIcon({ agentId, size = 36 }: { agentId: AirGentId; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 36 36" };

  switch (agentId) {
    case "arriva":
      return (
        <svg {...common}>
          <rect width="36" height="36" rx="9" fill="#021861" />
          <path d="M11 11 L18 18 L11 25" stroke="#F8F9FC" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M19 11 L26 18 L19 25" stroke="#F8F9FC" strokeWidth="2.5" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity="0.5" />
        </svg>
      );
    case "navix":
      return (
        <svg {...common}>
          <rect width="36" height="36" rx="9" fill="#255DCE" />
          <circle cx="18" cy="18" r="8" stroke="#F8F9FC" strokeWidth="2" fill="none" />
          <path d="M18 10 L21 18 L18 26 L15 18 Z" fill="#F8F9FC" />
        </svg>
      );
    case "consulta":
      return (
        <svg {...common}>
          <rect width="36" height="36" rx="9" fill="#021861" />
          <rect x="9" y="12" width="18" height="3" rx="1.5" fill="#255DCE" />
          <rect x="9" y="17" width="18" height="3" rx="1.5" fill="#F8F9FC" opacity="0.9" />
          <rect x="9" y="22" width="12" height="3" rx="1.5" fill="#255DCE" opacity="0.7" />
        </svg>
      );
    case "servix":
      return (
        <svg {...common}>
          <rect width="36" height="36" rx="9" fill="#255DCE" />
          <circle cx="18" cy="18" r="7" stroke="#F8F9FC" strokeWidth="2" fill="none" />
          <line x1="12" y1="12" x2="24" y2="24" stroke="#F8F9FC" strokeWidth="2" />
          <line x1="24" y1="12" x2="12" y2="24" stroke="#F8F9FC" strokeWidth="2" />
          <circle cx="18" cy="18" r="2.2" fill="#DE1110" />
        </svg>
      );
    case "continua":
      return (
        <svg {...common}>
          <rect width="36" height="36" rx="9" fill="#021861" />
          <path d="M10 18 A8 8 0 0 1 26 18" stroke="#F8F9FC" strokeWidth="2.5" fill="none" strokeLinecap="round" />
          <circle cx="26" cy="18" r="2.4" fill="#DE1110" />
          <circle cx="10" cy="18" r="2.4" fill="#255DCE" />
        </svg>
      );
  }
}
