import { useNavigate } from "react-router-dom";
import { Camera, MapPin } from "lucide-react";
import { usePortal } from "../../app/layouts/PatientLayout";
import { startHospitalVisit } from "../../services/patientPortalApi";
import { AgentAvatar } from "../airgent-app/AgentAvatar";

/** "Visit" tab: hands over to the AirGent visit (ARRIVA check-in, camera path). */
export function PatientVisitPage() {
  const navigate = useNavigate();
  const { me, error } = usePortal();
  if (!me) return <div className="px-4 py-6 text-sm text-secondary-text">{error ?? "Loading…"}</div>;
  const upcoming = me.visitBookings;

  return (
    <div className="px-4 py-6">
      <h1 className="text-xl font-semibold text-midnight-navy">Hospital visit</h1>
      <div className="mt-5 flex items-center gap-4 rounded-2xl bg-midnight-navy p-5 text-soft-white">
        <AgentAvatar agent="ARRIVA" size={72} />
        <div>
          <p className="text-sm font-semibold">At {me.hospital.name}?</p>
          <p className="mt-1 text-xs text-cool-grey">ARRIVA checks you in{upcoming.length > 1 ? ", asks which of your bookings you're here for" : ""} and lights your path. The AirGents talk to you along the way.</p>
        </div>
      </div>
      <ol className="mt-5 space-y-2 text-sm text-body-text">
        <li className="flex gap-2"><MapPin size={16} className="mt-0.5 shrink-0 text-cobalt-blue" /> Go to the entrance, where ARRIVA's photo was taken.</li>
        <li className="flex gap-2"><Camera size={16} className="mt-0.5 shrink-0 text-cobalt-blue" /> After check-in, open the camera and follow the line (walk or use the joystick).</li>
      </ol>
      {me.journey?.checkedIn && (
        <button onClick={() => navigate(startHospitalVisit(me, { resume: true }))} className="mt-6 w-full rounded-2xl bg-cobalt-blue py-4 text-sm font-semibold text-pure-white">
          Continue my current visit
        </button>
      )}
      <button
        disabled={upcoming.length === 0}
        onClick={() => navigate(startHospitalVisit(me))}
        className={`w-full rounded-2xl py-4 text-sm font-semibold disabled:opacity-50 ${me.journey?.checkedIn ? "mt-2 border border-cobalt-blue text-cobalt-blue" : "mt-6 bg-cobalt-blue text-pure-white"}`}
      >
        {me.journey?.checkedIn ? "Check in for another booking" : `Check in with ARRIVA${upcoming.length > 1 ? ` (${upcoming.length} bookings)` : ""}`}
      </button>
      {upcoming.length === 0 && <p className="mt-2 text-center text-xs text-secondary-text">You need an upcoming appointment. Call CLINOVA Reception to book.</p>}
    </div>
  );
}
