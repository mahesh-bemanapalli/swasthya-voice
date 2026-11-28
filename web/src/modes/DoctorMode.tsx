import { useEffect, useRef, useState } from "react";
import { ConsultationReview } from "../components/ConsultationReview";
import { Recorder } from "../components/Recorder";
import { TranscriptHighlight } from "../components/TranscriptHighlight";
import { Button, Card, Notice, Pill, Spinner, WhereBadge } from "../components/ui";
import { extractMedicalInfo, recordSummary } from "../intelligence/medical";
import { uid, type Consultation, type Extraction, type UserProfile } from "../intelligence/types";
import { logActivity, startActivity, type FinishFn } from "../lib/activity";
import type { Store } from "../lib/store";
import { DOCTOR_SAMPLES } from "../samples";

interface Props {
  doctor: UserProfile;
  store: Store;
  asrAvailable: boolean;
}

type Phase = "capture" | "analysing" | "review" | "saved";

export function DoctorMode({ doctor, store, asrAvailable }: Props) {
  const [patients, setPatients] = useState<UserProfile[]>([]);
  const [patientUid, setPatientUid] = useState("");
  const [original, setOriginal] = useState("");
  const [working, setWorking] = useState("");
  const [typed, setTyped] = useState("");
  const [phase, setPhase] = useState<Phase>("capture");
  const [extraction, setExtraction] = useState<Extraction | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<Consultation[]>([]);
  const [saving, setSaving] = useState(false);
  const reviewActivity = useRef<FinishFn | null>(null);

  useEffect(() => {
    // No patient is pre-selected: the doctor must choose explicitly, so a record can never
    // silently land in the wrong patient's file (found in fresh-clone testing).
    store.listPatients().then((p) => setPatients([...p].sort((a, b) => a.name.localeCompare(b.name))), (e) => setError(`Could not load patients: ${e instanceof Error ? e.message : e}`));
    store.consultationsByDoctor(doctor.uid).then(setHistory, () => {});
  }, [store, doctor.uid]);

  const addSpeech = (text: string) => {
    const t = text.trim();
    if (!t) return;
    setOriginal((o) => (o ? `${o}\n${t}` : t));
    setWorking((w) => (w ? `${w}\n${t}` : t));
    setPhase("capture");
    setExtraction(null);
  };

  const analyse = async () => {
    const text = working.trim() || original.trim();
    if (!text) return;
    setError(null);
    setReviewed(false);
    const { local, final } = extractMedicalInfo(text, "doctor");
    setExtraction(local);
    setPhase("analysing");
    const r = await final;
    setExtraction(r.extraction);
    setNote(r.cloudError ?? null);
    setPhase("review");
    reviewActivity.current?.("skipped");
    reviewActivity.current = startActivity("Doctor review of extracted details", "awaiting-confirmation", "Doctor");
  };

  const approve = async () => {
    if (!extraction) return;
    const patient = patients.find((p) => p.uid === patientUid);
    if (!patient) return setError("Select a patient first.");
    if (extraction.medication_mentions.some((m) => !m.name.trim())) return setError("Every medication needs a name (or remove the empty row).");
    setSaving(true);
    try {
      const approved: Extraction = {
        ...extraction,
        medication_mentions: extraction.medication_mentions.map((m) => ({ ...m, verification_status: "doctor approved" })),
        symptoms: extraction.symptoms.map((s) => ({ ...s, source: s.source === "doctor_stated" ? "doctor_confirmed" : s.source, certainty: "clear" })),
        patient_reported_conditions: extraction.patient_reported_conditions.map((c) => ({ ...c, certainty: "clear" })),
        uncertain_items: [],
      };
      const c: Consultation = {
        id: uid() + uid(),
        patientUid: patient.uid,
        patientName: patient.name,
        doctorUid: doctor.uid,
        doctorName: doctor.name,
        createdAt: Date.now(),
        verifiedAt: Date.now(),
        originalTranscript: original,
        correctedTranscript: working !== original ? working : undefined,
        extraction: approved,
        status: "verified",
      };
      await store.saveConsultation(c);
      reviewActivity.current?.("done", "approved");
      reviewActivity.current = null;
      logActivity("Verified record saved", store.kind === "local" ? "on-device" : "cloud", store.kind === "local" ? "browser storage" : store.kind === "firestore-emulator" ? "Firestore (emulator)" : "Firestore");
      setHistory((h) => [c, ...h]);
      setPhase("saved");
      // The one-line record summary is optional, so it is added after saving instead of making the doctor wait.
      void recordSummary(approved).then((summary) => {
        if (!summary) return;
        const withSummary = { ...c, summary };
        store.saveConsultation(withSummary).then(() => setHistory((h) => h.map((x) => (x.id === c.id ? withSummary : x))), () => {});
      });
    } catch (e) {
      setError(`Could not save: ${e instanceof Error ? e.message : e}`);
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    setOriginal("");
    setWorking("");
    setExtraction(null);
    setNote(null);
    setPhase("capture");
    setError(null);
  };

  const flagged = extraction ? extraction.medication_mentions.some((m) => m.flags.length) || extraction.uncertain_items.length > 0 || extraction.red_flags.length > 0 : false;

  return (
    <div className="space-y-4">
      <Card
        title="1 · Consultation"
        actions={
          <label className="flex items-center gap-2 text-sm">
            <span className="text-stone-500">Patient</span>
            <select
              className={`rounded-lg border px-2 py-1 text-sm ${patientUid ? "border-stone-300" : "border-amber-400 bg-amber-50"}`}
              value={patientUid}
              onChange={(e) => setPatientUid(e.target.value)}
            >
              <option value="" disabled>
                — Select patient —
              </option>
              {patients.map((p) => (
                <option key={p.uid} value={p.uid}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-[auto_minmax(0,1fr)] md:items-start">
          <div className="flex justify-center md:px-4">
            <Recorder asrAvailable={asrAvailable} onTranscript={addSpeech} label="Tap and dictate (Telugu / English / mixed)" />
          </div>
          <div className="space-y-2">
            <div className="flex gap-2">
              <textarea
                className="te min-h-[64px] flex-1 rounded-xl border border-stone-300 p-2 text-sm focus:border-teal-600 focus:outline-none"
                placeholder="…or type what the doctor said"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
              />
              <Button variant="secondary" onClick={() => (addSpeech(typed), setTyped(""))} disabled={!typed.trim()}>
                Add
              </Button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <span className="text-xs text-stone-500">Samples:</span>
              {DOCTOR_SAMPLES.map((s) => (
                <button key={s.label} className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs text-stone-700 hover:bg-teal-50" onClick={() => setTyped(s.text)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </Card>

      {original && (
        <Card title="2 · Transcript" actions={<Button variant="ghost" onClick={reset}>Start over</Button>}>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs text-stone-500">
                Original (preserved exactly as heard) <Pill>read-only</Pill>
              </div>
              <div className="rounded-xl bg-stone-50 p-3">
                <TranscriptHighlight text={original} />
              </div>
              <p className="mt-1 text-[11px] text-stone-500">
                Highlights = on-device vocabulary matches. <span className="line-through decoration-rose-500">Struck</span> = negated.
              </p>
            </div>
            <div>
              <div className="mb-1 text-xs text-stone-500">Working copy — correct recognition mistakes here if needed</div>
              <textarea
                className="te min-h-[120px] w-full rounded-xl border border-stone-300 p-3 text-[15px] focus:border-teal-600 focus:outline-none"
                value={working}
                onChange={(e) => setWorking(e.target.value)}
              />
            </div>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <Button onClick={analyse} disabled={phase === "analysing"}>
              {phase === "analysing" ? <Spinner /> : null} Understand medically
            </Button>
            {phase === "analysing" && <span className="text-sm text-stone-500">On-device result shown; refining in the cloud…</span>}
          </div>
        </Card>
      )}

      {extraction && (
        <Card
          title={
            <span className="flex items-center gap-2">
              3 · Review & correct <WhereBadge where={phase === "saved" ? "on-device" : "awaiting-confirmation"} />
            </span>
          }
          actions={<span className="text-xs text-stone-500">Engine: {extraction.engine}</span>}
        >
          {note && <div className="mb-3"><Notice tone="sky">{note}</Notice></div>}
          <ConsultationReview value={extraction} onChange={setExtraction} readOnly={phase === "saved" || phase === "analysing"} />
          {phase === "review" && (
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-stone-100 pt-4">
              {flagged && (
                <label className="flex items-center gap-2 text-sm text-amber-900">
                  <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
                  I have checked the highlighted / uncertain items
                </label>
              )}
              {!patientUid && <span className="text-sm text-amber-800">Select the patient at the top before saving.</span>}
              <Button onClick={approve} disabled={saving || !patientUid || (flagged && !reviewed)} className="ml-auto">
                {saving ? <Spinner /> : null}{" "}
                {patientUid ? (
                  <span>
                    Approve & save for <span className="te">{patients.find((p) => p.uid === patientUid)?.name}</span>
                  </span>
                ) : (
                  "Approve & save verified record"
                )}
              </Button>
            </div>
          )}
          {phase === "saved" && (
            <div className="mt-4">
              <Notice tone="sky">
                Saved as a <strong>doctor-verified</strong> record. The patient can now ask Swasthya about it in Patient mode.{" "}
                <button className="font-medium underline" onClick={reset}>New consultation</button>
              </Notice>
            </div>
          )}
        </Card>
      )}

      {error && <Notice tone="rose">{error}</Notice>}

      {history.length > 0 && (
        <Card title="Recent verified records">
          <ul className="divide-y divide-stone-100 text-sm">
            {history.slice(0, 6).map((c) => (
              <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="te font-medium">{c.patientName}</span>
                <span className="text-stone-500">
                  {c.extraction.medication_mentions.map((m) => m.name).join(", ") || "no medicines"} · {new Date(c.createdAt).toLocaleString()}
                </span>
                {c.summary && <span className="w-full text-xs text-stone-500">{c.summary}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
