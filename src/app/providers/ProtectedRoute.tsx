import { Navigate } from "react-router-dom";
import type { ReactNode } from "react";
import { useAppStore, type UserRole } from "../../store/useAppStore";

/**
 * Client-side role gate for this frontend-only prototype. This is NOT real
 * authentication or access control — it only prevents accidentally landing
 * on the wrong experience during a demo. A real deployment needs a backend
 * auth service before any of these routes could be considered protected.
 */
export function ProtectedRoute({ role, children }: { role: UserRole; children: ReactNode }) {
  const session = useAppStore((s) => s.session);

  if (session.role !== role) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
}
