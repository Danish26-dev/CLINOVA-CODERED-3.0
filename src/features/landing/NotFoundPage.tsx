import { Link } from "react-router-dom";

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-soft-white text-center">
      <p className="font-heading text-2xl font-bold text-midnight-navy">404</p>
      <p className="text-secondary-text">This page doesn't exist in the CLINOVA demonstration.</p>
      <Link to="/" className="text-sm font-semibold text-cobalt-blue">
        Return home
      </Link>
    </div>
  );
}
