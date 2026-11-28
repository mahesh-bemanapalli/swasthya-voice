import { matchVocabulary, normalize, parseDuration, parseReadings, parseStrength, VOCAB_BY_CONCEPT, type VocabMatch } from "../vocab/matcher";
import { emptyExtraction, uid, type Extraction, type Finding, type Medication, type Source } from "./types";

/**
 * On-device extraction: deterministic, vocabulary-driven, works offline.
 * It is deliberately conservative: it only reports what the vocabulary recognises and
 * leaves interpretation to the cloud model and, ultimately, the doctor.
 */
export function extractLocally(transcript: string, speaker: "doctor" | "patient"): Extraction {
  const out = emptyExtraction("on-device");
  const text = normalize(transcript);
  const sentences = text.split(/[.?!।\n]+/);
  const matches = matchVocabulary(transcript);
  const reportedSource: Source = speaker === "doctor" ? "doctor_stated" : "patient_reported";

  for (const m of matches) {
    const sentence = sentences[m.sentence] ?? "";
    const c = m.concept;
    const base: Finding = {
      id: uid(),
      concept: c.concept,
      standard_term: c.standard_term,
      original_phrase: m.phrase,
      source: reportedSource,
      negated: m.negated,
      certainty: "clear",
    };
    switch (c.category) {
      case "symptom":
      case "measurement":
        out.symptoms.push({ ...base, duration: m.negated ? undefined : parseDuration(sentence) });
        break;
      case "condition":
        out.patient_reported_conditions.push({ ...base, source: "patient_reported", status: m.negated ? "denied" : "previously reported" });
        break;
      case "allergy":
        out.allergies.push(base);
        break;
      case "medication":
        out.medication_mentions.push(buildMedication(m, matches, text, sentence));
        break;
      default:
        break; // timing/frequency/instruction are attached to medications
    }
  }

  for (const r of parseReadings(transcript)) {
    out.measurements.push({ id: uid(), name: r.name, value: r.value, unit: r.unit, original_phrase: r.phrase, source: "measured" });
  }

  out.missing_information = missingInformation(out);
  out.red_flags = redFlags(matches);
  return out;
}

function buildMedication(med: VocabMatch, all: VocabMatch[], text: string, sentence: string): Medication {
  const sameSentence = all.filter((x) => x.sentence === med.sentence && x !== med);
  const pick = (cat: string) => sameSentence.filter((x) => x.concept.category === cat).map((x) => x.concept.standard_term);
  const strength = parseStrength(text.slice(med.end, med.end + 30));
  const timing = pick("timing");
  const freq = pick("frequency");
  const flags: string[] = [];
  if (strength && !strength.hasUnit) flags.push("Unit of strength not stated");
  return {
    id: uid(),
    name: med.concept.standard_term,
    strength: strength?.value,
    frequency: freq[0] ?? (timing.length >= 2 ? `${timing.join(" and ")}` : timing.length === 1 ? `once daily (${timing[0].toLowerCase()})` : undefined),
    timing: timing.length ? timing.join(", ") : undefined,
    instruction: pick("instruction")[0],
    duration: parseDuration(sentence),
    original_phrase: med.phrase,
    verification_status: "doctor review required",
    flags,
  };
}

export function missingInformation(x: Extraction): string[] {
  const missing: string[] = [];
  const present = (concept: string) => x.symptoms.some((s) => s.concept === concept && !s.negated);
  if (present("fever") && !x.measurements.some((m) => m.name === "Temperature")) missing.push("Temperature reading not provided");
  if ((present("blood_glucose_elevated") || present("blood_glucose_low")) && !x.measurements.some((m) => m.name === "Blood glucose"))
    missing.push("Blood glucose value not provided");
  if ((present("blood_pressure_elevated") || present("blood_pressure_low")) && !x.measurements.some((m) => m.name === "Blood pressure"))
    missing.push("Blood pressure reading not provided");
  for (const s of x.symptoms)
    if (!s.negated && !s.duration && VOCAB_BY_CONCEPT.get(s.concept)?.category !== "measurement") missing.push(`Duration not stated for ${s.standard_term.toLowerCase()}`);
  for (const m of x.medication_mentions) {
    if (!m.strength) missing.push(`Strength not stated for ${m.name}`);
    if (!m.frequency && !m.timing) missing.push(`Frequency / timing not stated for ${m.name}`);
    if (!m.duration) missing.push(`Course duration not stated for ${m.name}`);
  }
  return [...new Set(missing)];
}

export function redFlags(matches: VocabMatch[]): string[] {
  return [...new Set(matches.filter((m) => m.concept.red_flag && !m.negated).map((m) => m.concept.standard_term))];
}
