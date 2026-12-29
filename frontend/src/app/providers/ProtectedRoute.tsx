import { Navigate } from "react-router-dom";
import type { ReactNode } from "react";
import { useAppStore, type UserRole } from "../../store/useAppStore";
import { patientToken } from "../../services/patientPortalApi";

/**
 * Client-side role gate for this frontend-only prototype. This is NOT real
 * authentication or access control — it only prevents accidentally landing
 * on the wrong experience during a demo. A real deployment needs a backend
 * auth service before any of these routes could be considered protected.
 */
export function ProtectedRoute({ role, children }: { role: UserRole; children: ReactNode }) {
  const session = useAppStore((s) => s.session);

  // Patients also need a real session from /api/patient/login (phone + PIN);
  // the backend checks that token on every request.
  if (role === "patient" && !patientToken.get()) {
    return <Navigate to="/patient/connect" replace />;
  }
  if (session.role !== role) {
    return <Navigate to={role === "patient" ? "/patient/connect" : "/login"} replace />;
  }

  return <>{children}</>;
}
