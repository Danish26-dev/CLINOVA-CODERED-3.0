import { useAppStore } from "../../store/useAppStore";
import { DemoBadge } from "../../components/ui/Badges";
import { ShieldCheck } from "lucide-react";

export function StaffPage() {
  const session = useAppStore((s) => s.session);
  const staff = useAppStore((s) => s.staff);
  const hospitals = useAppStore((s) => s.hospitals);
  const hospital = hospitals.find((h) => h.id === session.activeHospitalId);

  const hospitalStaff = staff.filter((s) => s.hospitalId === session.activeHospitalId);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-midnight-navy">Staff Directory</h1>
        <DemoBadge label="Fictional Seeded Staff" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {hospitalStaff.map((member) => {
          const dept = hospital?.departments.find((d) => d.id === member.departmentId);
          return (
            <div key={member.id} className="rounded-2xl border border-cool-grey bg-pure-white p-5">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-sm font-semibold text-body-text">{member.name}</p>
                  <p className="text-xs text-secondary-text">{member.role}</p>
                </div>
                <span className={`h-2 w-2 rounded-full ${member.available ? "bg-cobalt-blue" : "bg-cool-grey"}`} />
              </div>
              {dept && <p className="mt-2 text-xs text-secondary-text">{dept.name}</p>}
              <p className="font-mono-clinova mt-2 text-xs text-secondary-text">{member.contact}</p>
              {member.escalationResponsibility && (
                <p className="mt-2 flex items-center gap-1 text-[11px] font-semibold text-cobalt-blue">
                  <ShieldCheck size={12} /> Escalation responder
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
