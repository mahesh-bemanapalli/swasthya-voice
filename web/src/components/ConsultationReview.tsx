import type { ReactNode } from "react";
import { newFinding } from "../intelligence/safety";
import { uid, type Extraction, type Finding, type Medication, type Source } from "../intelligence/types";
import { Notice, Pill } from "./ui";

interface Props {
  value: Extraction;
  onChange: (x: Extraction) => void;
  readOnly?: boolean;
}

const SOURCE_LABEL: Record<Source, string> = {
  patient_reported: "Patient-reported",
  doctor_stated: "Doctor-stated",
  doctor_confirmed: "Doctor-confirmed",
  measured: "Measured",
  ai_inferred: "AI-inferred",
};
const SOURCE_TONE: Record<Source, "stone" | "teal" | "sky" | "amber"> = {
  patient_reported: "stone",
  doctor_stated: "teal",
  doctor_confirmed: "teal",
  measured: "sky",
  ai_inferred: "amber",
};

const input = "w-full rounded-lg border border-stone-300 bg-white px-2 py-1 text-sm focus:border-teal-600 focus:outline-none disabled:bg-stone-50";

function Field({ label, value, onChange, readOnly, placeholder, warn }: { label: string; value?: string; onChange: (v: string) => void; readOnly?: boolean; placeholder?: string; warn?: boolean }) {
  return (
    <label className="block min-w-0">
      <span className="text-[11px] uppercase tracking-wide text-stone-500">{label}</span>
      <input
        className={`${input} ${warn && !value ? "border-amber-400 bg-amber-50" : ""}`}
        value={value ?? ""}
        placeholder={placeholder ?? (warn ? "not stated" : "")}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function Section({ title, count, onAdd, readOnly, children }: { title: string; count: number; onAdd?: () => void; readOnly?: boolean; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-stone-700">
          {title} <span className="font-normal text-stone-400">({count})</span>
        </h3>
        {!readOnly && onAdd && (
          <button className="text-xs font-medium text-teal-700 hover:underline" onClick={onAdd}>
            + Add
          </button>
        )}
      </div>
      {count === 0 && <p className="text-xs text-stone-400">None mentioned.</p>}
      {children}
    </div>
  );
}

const RemoveBtn = ({ onClick }: { onClick: () => void }) => (
  <button className="text-xs text-stone-400 hover:text-rose-600" onClick={onClick} aria-label="Remove">
    ✕
  </button>
);

export function ConsultationReview({ value: x, onChange, readOnly }: Props) {
  const set = <K extends keyof Extraction>(k: K, v: Extraction[K]) => onChange({ ...x, [k]: v });
  const updMed = (id: string, patch: Partial<Medication>) => set("medication_mentions", x.medication_mentions.map((m) => (m.id === id ? { ...m, ...patch } : m)));
  const updFinding = (k: "symptoms" | "patient_reported_conditions" | "allergies", id: string, patch: Partial<Finding>) =>
    set(k, x[k].map((f) => (f.id === id ? { ...f, ...patch } : f)));

  const findingRows = (k: "symptoms" | "patient_reported_conditions" | "allergies", showDuration: boolean) =>
    x[k].map((f) => (
      <div key={f.id} className={`rounded-xl border p-2.5 ${f.certainty === "uncertain" ? "border-amber-300 bg-amber-50/60" : "border-stone-200"}`}>
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <Pill tone={SOURCE_TONE[f.source]}>{SOURCE_LABEL[f.source]}</Pill>
          {f.negated && <Pill tone="rose">Denied / absent</Pill>}
          {f.certainty === "uncertain" && <Pill tone="amber">Uncertain</Pill>}
          {f.original_phrase && <span className="te truncate text-xs text-stone-500">“{f.original_phrase}”</span>}
          <span className="ml-auto">{!readOnly && <RemoveBtn onClick={() => set(k, x[k].filter((y) => y.id !== f.id))} />}</span>
        </div>
        <div className={`grid gap-2 ${showDuration ? "sm:grid-cols-[2fr_1fr_auto]" : "sm:grid-cols-[2fr_1fr]"}`}>
          <Field label="Concept" value={f.standard_term} readOnly={readOnly} onChange={(v) => updFinding(k, f.id, { standard_term: v })} />
          {showDuration ? (
            <Field label="Duration" value={f.duration} readOnly={readOnly} onChange={(v) => updFinding(k, f.id, { duration: v })} />
          ) : (
            <Field label="Status" value={f.status} readOnly={readOnly} onChange={(v) => updFinding(k, f.id, { status: v })} />
          )}
          {showDuration && (
            <label className="flex items-end gap-1.5 pb-1 text-xs text-stone-600">
              <input type="checkbox" checked={f.negated} disabled={readOnly} onChange={(e) => updFinding(k, f.id, { negated: e.target.checked, certainty: "clear" })} />
              absent
            </label>
          )}
        </div>
        {f.note && <p className="mt-1 text-xs text-amber-800">{f.note}</p>}
      </div>
    ));

  return (
    <div className="space-y-5">
      {x.red_flags.length > 0 && (
        <Notice tone="rose">
          <strong>Potentially urgent:</strong> {x.red_flags.join(", ")}. Please assess before routine advice.
        </Notice>
      )}

      <Section title="Medication mentions" count={x.medication_mentions.length} readOnly={readOnly}
        onAdd={() => set("medication_mentions", [...x.medication_mentions, { id: uid(), name: "", original_phrase: "", verification_status: "doctor review required", flags: [] }])}>
        {x.medication_mentions.map((m) => (
          <div key={m.id} className={`rounded-xl border p-2.5 ${m.flags.length ? "border-amber-300 bg-amber-50/60" : "border-stone-200"}`}>
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <Pill tone={m.verification_status === "doctor approved" ? "teal" : "amber"}>{m.verification_status}</Pill>
              {m.original_phrase && <span className="te truncate text-xs text-stone-500">“{m.original_phrase}”</span>}
              <span className="ml-auto">{!readOnly && <RemoveBtn onClick={() => set("medication_mentions", x.medication_mentions.filter((y) => y.id !== m.id))} />}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Field label="Medicine" value={m.name} readOnly={readOnly} warn onChange={(v) => updMed(m.id, { name: v })} />
              <Field label="Strength" value={m.strength} readOnly={readOnly} warn onChange={(v) => updMed(m.id, { strength: v })} />
              <Field label="Frequency" value={m.frequency} readOnly={readOnly} warn onChange={(v) => updMed(m.id, { frequency: v })} />
              <Field label="Timing" value={m.timing} readOnly={readOnly} placeholder="e.g. morning" onChange={(v) => updMed(m.id, { timing: v })} />
              <Field label="Instruction" value={m.instruction} readOnly={readOnly} placeholder="e.g. after food" onChange={(v) => updMed(m.id, { instruction: v })} />
              <Field label="Duration" value={m.duration} readOnly={readOnly} warn onChange={(v) => updMed(m.id, { duration: v })} />
            </div>
            {m.flags.length > 0 && (
              <ul className="mt-1.5 list-disc pl-5 text-xs text-amber-800">
                {m.flags.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </Section>

      <Section title="Symptoms" count={x.symptoms.length} readOnly={readOnly} onAdd={() => set("symptoms", [...x.symptoms, newFinding({})])}>
        {findingRows("symptoms", true)}
      </Section>

      <Section title="Reported conditions" count={x.patient_reported_conditions.length} readOnly={readOnly}
        onAdd={() => set("patient_reported_conditions", [...x.patient_reported_conditions, newFinding({ source: "patient_reported", status: "previously reported" })])}>
        {findingRows("patient_reported_conditions", false)}
      </Section>

      {(x.allergies.length > 0 || !readOnly) && (
        <Section title="Allergies" count={x.allergies.length} readOnly={readOnly} onAdd={() => set("allergies", [...x.allergies, newFinding({})])}>
          {findingRows("allergies", false)}
        </Section>
      )}

      <Section title="Measurements" count={x.measurements.length} readOnly={readOnly}
        onAdd={() => set("measurements", [...x.measurements, { id: uid(), name: "", value: "", unit: "", original_phrase: "", source: "measured" }])}>
        {x.measurements.map((m) => (
          <div key={m.id} className="grid grid-cols-[2fr_1fr_1fr_auto] items-end gap-2">
            <Field label="Reading" value={m.name} readOnly={readOnly} onChange={(v) => set("measurements", x.measurements.map((y) => (y.id === m.id ? { ...y, name: v } : y)))} />
            <Field label="Value" value={m.value} readOnly={readOnly} onChange={(v) => set("measurements", x.measurements.map((y) => (y.id === m.id ? { ...y, value: v } : y)))} />
            <Field label="Unit" value={m.unit} readOnly={readOnly} onChange={(v) => set("measurements", x.measurements.map((y) => (y.id === m.id ? { ...y, unit: v } : y)))} />
            <span className="pb-1.5">{!readOnly && <RemoveBtn onClick={() => set("measurements", x.measurements.filter((y) => y.id !== m.id))} />}</span>
          </div>
        ))}
      </Section>

      <Section title="Advice for the patient" count={x.advice.length} readOnly={readOnly} onAdd={() => set("advice", [...x.advice, ""])}>
        {x.advice.map((a, i) => (
          <div key={i} className="flex items-center gap-2">
            <input className={input} value={a} disabled={readOnly} placeholder="e.g. walk 30 minutes daily" onChange={(e) => set("advice", x.advice.map((y, j) => (j === i ? e.target.value : y)))} />
            {!readOnly && <RemoveBtn onClick={() => set("advice", x.advice.filter((_, j) => j !== i))} />}
          </div>
        ))}
      </Section>

      {(x.missing_information.length > 0 || x.uncertain_items.length > 0) && !readOnly && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {x.missing_information.length > 0 && (
            <Notice tone="amber">
              <div className="mb-1 font-semibold">Missing information</div>
              <ul className="list-disc space-y-0.5 pl-4 text-xs">
                {x.missing_information.map((m) => (
                  <li key={m} className="flex items-start justify-between gap-2">
                    <span>{m}</span>
                    <RemoveBtn onClick={() => set("missing_information", x.missing_information.filter((y) => y !== m))} />
                  </li>
                ))}
              </ul>
            </Notice>
          )}
          {x.uncertain_items.length > 0 && (
            <Notice tone="amber">
              <div className="mb-1 font-semibold">Needs your confirmation</div>
              <ul className="list-disc space-y-0.5 pl-4 text-xs">
                {x.uncertain_items.map((m) => (
                  <li key={m} className="flex items-start justify-between gap-2">
                    <span className="te">{m}</span>
                    <RemoveBtn onClick={() => set("uncertain_items", x.uncertain_items.filter((y) => y !== m))} />
                  </li>
                ))}
              </ul>
            </Notice>
          )}
        </div>
      )}
    </div>
  );
}
