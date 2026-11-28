import { matchVocabulary, normalize, VOCAB, VOCAB_BY_CONCEPT, type Concept } from "../vocab/matcher";
import { missingInformation } from "./localExtract";
import { uid, type Extraction, type Finding, type Medication, type Source } from "./types";

/** Find the vocabulary concept a free-text medicine/symptom name refers to (if any). */
export function conceptFor(name: string, category?: Concept["category"]): Concept | undefined {
  const n = normalize(name).trim();
  if (!n) return undefined;
  const direct = VOCAB_BY_CONCEPT.get(n.replace(/\s+/g, "_"));
  if (direct && (!category || direct.category === category)) return direct;
  return VOCAB.find(
    (c) =>
      (!category || c.category === category) &&
      [c.standard_term, ...c.english, ...c.telugu, ...c.roman, ...c.telangana].some((v) => normalize(v) === n || n.includes(normalize(v)) && normalize(v).length > 3),
  );
}

function appearsInTranscript(name: string, transcriptNorm: string): boolean {
  const n = normalize(name).trim();
  if (n && transcriptNorm.includes(n)) return true;
  const c = conceptFor(name, "medication");
  return Boolean(c && [...c.english, ...c.telugu, ...c.roman, ...c.telangana].some((v) => transcriptNorm.includes(normalize(v))));
}

const NEVER_FROM_MODEL: Source[] = ["doctor_confirmed"];

function safeSource(s: Source | undefined, speaker: "doctor" | "patient"): Source {
  if (!s || NEVER_FROM_MODEL.includes(s)) return speaker === "doctor" ? "doctor_stated" : "patient_reported";
  return s;
}

/**
 * Deterministic safety pass over the cloud model's output (spec §13):
 *  - medicine names and doses must be traceable to the transcript, otherwise flagged
 *  - every medication stays "doctor review required"
 *  - negations found on-device are never silently dropped
 *  - nothing becomes doctor_confirmed / a confirmed diagnosis without the doctor
 *  - red-flag symptoms are always surfaced
 */
export function mergeWithSafety(cloud: Extraction, local: Extraction, transcript: string, speaker: "doctor" | "patient"): Extraction {
  const t = normalize(transcript);
  const uncertain = new Set(cloud.uncertain_items);

  // --- medications ---
  const meds: Medication[] = cloud.medication_mentions.map((m) => {
    const flags = new Set(m.flags ?? []);
    if (!appearsInTranscript(m.name, t)) flags.add("Medicine name not found in transcript — check spelling / recognition");
    for (const digits of (m.strength ?? "").match(/\d+(?:\.\d+)?/g) ?? []) {
      if (!t.includes(digits)) flags.add(`Strength "${m.strength}" not found in transcript`);
    }
    const localTwin = local.medication_mentions.find((l) => conceptFor(l.name, "medication") === conceptFor(m.name, "medication"));
    if (localTwin && localTwin.strength && m.strength && localTwin.strength.replace(/\s/g, "") !== m.strength.replace(/\s/g, ""))
      flags.add(`On-device reading of strength was "${localTwin.strength}" — confirm`);
    localTwin?.flags.forEach((f) => flags.add(f));
    return { ...m, verification_status: "doctor review required", flags: [...flags] };
  });
  for (const l of local.medication_mentions) {
    const c = conceptFor(l.name, "medication");
    if (!meds.some((m) => conceptFor(m.name, "medication") === c)) meds.push({ ...l, flags: [...l.flags, "Detected on-device only — cloud model did not list it"] });
  }

  // --- symptoms (negation guard) ---
  const symptoms: Finding[] = cloud.symptoms.map((s) => ({ ...s, source: safeSource(s.source, speaker) }));
  for (const l of local.symptoms) {
    const twin = symptoms.find((s) => s.concept === l.concept || conceptFor(s.concept)?.concept === l.concept || conceptFor(s.standard_term)?.concept === l.concept);
    if (!twin) {
      symptoms.push({ ...l, certainty: "uncertain", note: "Found by on-device vocabulary only" });
      uncertain.add(`"${l.original_phrase}" recognised on-device as ${l.standard_term}${l.negated ? " (negated)" : ""} — please confirm`);
    } else if (twin.negated !== l.negated) {
      twin.negated = l.negated || twin.negated; // never drop a negation
      twin.certainty = "uncertain";
      twin.note = "Negation unclear — cloud and on-device disagreed";
      uncertain.add(`Is "${twin.original_phrase || l.original_phrase}" present or absent? Negation was ambiguous.`);
    }
  }

  // --- conditions: never a confirmed diagnosis from the model ---
  const conditions: Finding[] = cloud.patient_reported_conditions.map((c) => ({
    ...c,
    source: safeSource(c.source, speaker),
    status: /confirm|diagnos/i.test(c.status ?? "") ? (speaker === "doctor" ? "doctor stated — pending verification" : "suspected") : (c.status ?? "previously reported"),
  }));
  for (const l of local.patient_reported_conditions) {
    if (!conditions.some((c) => c.concept === l.concept || conceptFor(c.concept)?.concept === l.concept)) conditions.push({ ...l, note: "Found by on-device vocabulary" });
  }

  const measurements = [...cloud.measurements];
  for (const lm of local.measurements) if (!measurements.some((m) => m.name === lm.name)) measurements.push(lm);
  for (const m of measurements) {
    for (const digits of m.value.match(/\d+/g) ?? []) if (!t.includes(digits)) uncertain.add(`${m.name} value "${m.value}" not found in transcript`);
  }

  const merged: Extraction = {
    patient_reported_conditions: conditions,
    symptoms,
    medication_mentions: meds,
    measurements,
    allergies: cloud.allergies.length ? cloud.allergies : local.allergies,
    advice: cloud.advice,
    missing_information: [],
    uncertain_items: [...uncertain],
    red_flags: [],
    engine: "cloud+on-device",
  };
  merged.missing_information = [...new Set([...cloud.missing_information, ...missingInformation(merged)])];
  merged.red_flags = redFlagsOf(merged, transcript);
  return merged;
}

export function redFlagsOf(x: Extraction, transcript: string): string[] {
  const flags = new Set<string>();
  for (const m of matchVocabulary(transcript)) if (m.concept.red_flag && !m.negated) flags.add(m.concept.standard_term);
  for (const s of x.symptoms) {
    const c = VOCAB_BY_CONCEPT.get(s.concept) ?? conceptFor(s.standard_term, "symptom");
    if (c?.red_flag && !s.negated) flags.add(c.standard_term);
  }
  return [...flags];
}

export const newFinding = (partial: Partial<Finding>): Finding => ({
  id: uid(),
  concept: "",
  standard_term: "",
  original_phrase: "",
  source: "doctor_stated",
  negated: false,
  certainty: "clear",
  ...partial,
});
