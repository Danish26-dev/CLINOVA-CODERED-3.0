import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Trash2, CheckCircle2 } from "lucide-react";
import { useOnboardingStore } from "../../store/useOnboardingStore";
import { FormField, TextInput, SelectInput, PrimaryButton, SecondaryButton, Card } from "../../components/ui/Form";
import { ProvenanceTag } from "../../components/ui/Badges";
import type { FacilityType, Department, Doctor } from "../../models";

const FACILITY_TYPES: { value: FacilityType; label: string }[] = [
  { value: "single-doctor-clinic", label: "Single-doctor clinic" },
  { value: "multi-doctor-clinic", label: "Multi-doctor clinic" },
  { value: "specialty-clinic", label: "Specialty clinic" },
  { value: "diagnostic-centre", label: "Diagnostic centre" },
  { value: "multi-specialty-hospital", label: "Multi-specialty hospital" },
];

export function VerifyStep() {
  const navigate = useNavigate();
  const { draft, updateDraft } = useOnboardingStore();
  const [newDept, setNewDept] = useState("");
  const [newDoctor, setNewDoctor] = useState("");

  const addDepartment = () => {
    if (!newDept.trim()) return;
    const dept: Department = { id: `dept-${Date.now()}`, name: newDept.trim(), provenance: "administrator-confirmed" };
    updateDraft({ departments: [...draft.departments, dept] });
    setNewDept("");
  };

  const removeDepartment = (id: string) => {
    updateDraft({ departments: draft.departments.filter((d) => d.id !== id) });
  };

  const addDoctor = () => {
    if (!newDoctor.trim()) return;
    const doc: Doctor = {
      id: `doc-${Date.now()}`,
      name: newDoctor.trim(),
      specialty: "",
      departmentId: draft.departments[0]?.id ?? "",
      provenance: "administrator-confirmed",
    };
    updateDraft({ doctors: [...draft.doctors, doc] });
    setNewDoctor("");
  };

  const removeDoctor = (id: string) => {
    updateDraft({ doctors: draft.doctors.filter((d) => d.id !== id) });
  };

  const checklist = [
    { label: "Hospital name", done: !!draft.name },
    { label: "Address", done: !!draft.address },
    { label: "Facility type selected", done: !!draft.facilityType },
    { label: "At least one department", done: draft.departments.length > 0 },
  ];

  return (
    <div>
      <h1 className="text-2xl font-semibold text-midnight-navy md:text-3xl">
        We found your facility. Let's verify its identity.
      </h1>
      <p className="mt-2 max-w-xl text-secondary-text">
        Every field here is editable. Publicly discovered information is not the same as
        administrator-confirmed information — edit anything that isn't accurate.
      </p>

      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_280px]">
        <div className="space-y-6">
          <Card>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField label="Hospital / Clinic Name">
                <TextInput value={draft.name} onChange={(e) => updateDraft({ name: e.target.value })} />
              </FormField>
              <FormField label="Facility Type">
                <SelectInput
                  value={draft.facilityType}
                  onChange={(e) => updateDraft({ facilityType: e.target.value as FacilityType })}
                >
                  {FACILITY_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </SelectInput>
              </FormField>
              <FormField label="Address" hint="Street, city, state, PIN code">
                <TextInput value={draft.address} onChange={(e) => updateDraft({ address: e.target.value })} />
              </FormField>
              <FormField label="Phone">
                <TextInput value={draft.phone} onChange={(e) => updateDraft({ phone: e.target.value })} />
              </FormField>
              <FormField label="Website">
                <TextInput value={draft.website} onChange={(e) => updateDraft({ website: e.target.value })} />
              </FormField>
              <FormField label="Operating Hours">
                <TextInput
                  value={draft.operatingHoursText}
                  onChange={(e) => updateDraft({ operatingHoursText: e.target.value })}
                  placeholder="e.g. Mon–Sat, 8:00 AM – 8:00 PM"
                />
              </FormField>
              <FormField label="Number of Buildings">
                <TextInput
                  type="number"
                  min={1}
                  value={draft.buildingCount}
                  onChange={(e) => updateDraft({ buildingCount: Number(e.target.value) || 1 })}
                />
              </FormField>
              <FormField label="Number of Floors (total)">
                <TextInput
                  type="number"
                  min={1}
                  value={draft.floorCount}
                  onChange={(e) => updateDraft({ floorCount: Number(e.target.value) || 1 })}
                />
              </FormField>
            </div>
            <div className="mt-3">
              <ProvenanceTag provenance={draft.provenance} />
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold text-body-text">Departments</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {draft.departments.map((d) => (
                <span
                  key={d.id}
                  className="inline-flex items-center gap-2 rounded-full bg-cool-grey px-3 py-1.5 text-xs font-medium text-body-text"
                >
                  {d.name}
                  <button onClick={() => removeDepartment(d.id)} aria-label={`Remove ${d.name}`}>
                    <Trash2 size={12} className="text-secondary-text hover:text-bright-red" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <TextInput
                placeholder="Add a department…"
                value={newDept}
                onChange={(e) => setNewDept(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addDepartment()}
              />
              <SecondaryButton onClick={addDepartment}>
                <Plus size={14} /> Add
              </SecondaryButton>
            </div>
          </Card>

          <Card>
            <h2 className="text-sm font-semibold text-body-text">Doctors</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {draft.doctors.map((d) => (
                <span
                  key={d.id}
                  className="inline-flex items-center gap-2 rounded-full bg-cool-grey px-3 py-1.5 text-xs font-medium text-body-text"
                >
                  {d.name}
                  <button onClick={() => removeDoctor(d.id)} aria-label={`Remove ${d.name}`}>
                    <Trash2 size={12} className="text-secondary-text hover:text-bright-red" />
                  </button>
                </span>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <TextInput
                placeholder="Add a doctor's name…"
                value={newDoctor}
                onChange={(e) => setNewDoctor(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addDoctor()}
              />
              <SecondaryButton onClick={addDoctor}>
                <Plus size={14} /> Add
              </SecondaryButton>
            </div>
          </Card>
        </div>

        <div>
          <Card>
            <h2 className="text-sm font-semibold text-body-text">Verification checklist</h2>
            <ul className="mt-3 space-y-2">
              {checklist.map((c) => (
                <li key={c.label} className="flex items-center gap-2 text-sm">
                  <CheckCircle2
                    size={16}
                    className={c.done ? "text-cobalt-blue" : "text-cool-grey"}
                  />
                  <span className={c.done ? "text-body-text" : "text-secondary-text"}>{c.label}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <div className="mt-8 flex justify-between">
        <SecondaryButton onClick={() => navigate("/hospital/onboarding/discover")}>Back</SecondaryButton>
        <PrimaryButton
          onClick={() => {
            updateDraft({ provenance: "administrator-confirmed" });
            navigate("/hospital/onboarding/reception");
          }}
          disabled={!draft.name || !draft.address}
        >
          Continue to Reception Setup
        </PrimaryButton>
      </div>
    </div>
  );
}
