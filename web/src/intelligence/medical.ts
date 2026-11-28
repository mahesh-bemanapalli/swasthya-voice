import { matchVocabulary, relevantVocabulary } from "../vocab/matcher";
import { logActivity } from "../lib/activity";
import { extractLocally } from "./localExtract";
import { cloudModelReady, generate, parseJson } from "./llm";
import { mergeWithSafety } from "./safety";
import { emptyExtraction, uid, type Extraction, type Finding, type Measurement, type Medication, type Source } from "./types";

const EXTRACTION_SYSTEM = `You are the Medical Intelligence layer of "Swasthya Voice", a Telugu (Telangana) healthcare voice assistant.
You receive a transcript of what a DOCTOR or PATIENT said. It may mix Telugu script, Roman Telugu, Telangana colloquial Telugu and English.
Convert it into structured information for a doctor to REVIEW. You never make clinical decisions.

Hard rules:
1. Never invent information. Only extract what is actually said. If a detail is not said, leave it null and list it in missing_information.
2. Keep "original_phrase" as the exact words from the transcript (same script), not a translation.
3. Preserve negation: "జ్వరం లేదు" / "fever ledu" / "no fever" => negated: true. Expressions whose meaning includes "not" (e.g. "ఊపిరి ఆడటం లేదు" = breathing difficulty, "ఒళ్ళు సక్కగా లేదు" = feeling unwell/body aches) are NOT negations of the symptom.
4. Never turn a symptom into a diagnosis. Never mark anything as confirmed; the doctor confirms later.
5. Medicine "name": if the spoken word clearly matches a medication in the vocabulary hints (e.g. "అమ్లోడిపిన్" = Amlodipine, "డోలో" = Paracetamol), write that standard English name; otherwise write it exactly as heard in Latin letters and add it to uncertain_items. Never guess a different medicine. Copy strengths and numbers exactly as spoken; never invent a unit or dose. The spoken words always go in original_phrase.
6. A medication mention is NOT a verified prescription.
7. source must be one of: "patient_reported" (what the patient says or "patient ki X undi" history), "doctor_stated" (doctor's own observation/instruction), "measured" (a reading with a number), "ai_inferred" (your interpretation; use sparingly).
8. Use the provided vocabulary hints to normalise colloquial expressions to standard concepts (concept = snake_case id, standard_term = English).

Return ONLY JSON with exactly these keys:
{
  "patient_reported_conditions": [{"concept": str, "standard_term": str, "original_phrase": str, "status": "previously reported"|"suspected"|"denied", "source": str}],
  "symptoms": [{"concept": str, "standard_term": str, "original_phrase": str, "negated": bool, "duration": str|null, "certainty": "clear"|"uncertain", "source": str}],
  "medication_mentions": [{"name": str, "strength": str|null, "frequency": str|null, "timing": str|null, "instruction": str|null, "duration": str|null, "original_phrase": str}],
  "measurements": [{"name": str, "value": str, "unit": str, "original_phrase": str}],
  "allergies": [{"concept": str, "standard_term": str, "original_phrase": str, "negated": bool}],
  "advice": [str],
  "missing_information": [str],
  "uncertain_items": [str]
}
Write standard_term, name, frequency, timing, instruction, duration and advice in plain English (e.g. "twice daily", "morning and night", "after food", "3 days"), even when the transcript is in Telugu. Only original_phrase keeps the transcript's own words and script.`;

type Raw = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() && v.trim().toLowerCase() !== "null" ? v.trim() : undefined);
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Raw[]) : []);
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter((x): x is string => Boolean(x)) : []);
const SOURCES: Source[] = ["patient_reported", "doctor_stated", "doctor_confirmed", "measured", "ai_inferred"];
const src = (v: unknown, fallback: Source): Source => (SOURCES.includes(v as Source) ? (v as Source) : fallback);

/** Coerce whatever the model returned into our schema; anything malformed is dropped, not guessed. */
function coerce(raw: Raw, speaker: "doctor" | "patient"): Extraction {
  const def: Source = speaker === "doctor" ? "doctor_stated" : "patient_reported";
  const finding = (r: Raw, fallbackSource: Source): Finding => ({
    id: uid(),
    concept: str(r.concept) ?? str(r.standard_term) ?? "unknown",
    standard_term: str(r.standard_term) ?? str(r.concept) ?? "Unknown",
    original_phrase: str(r.original_phrase) ?? "",
    source: src(r.source, fallbackSource),
    negated: r.negated === true,
    duration: str(r.duration),
    certainty: r.certainty === "uncertain" ? "uncertain" : "clear",
    status: str(r.status),
  });
  const x = emptyExtraction("cloud");
  x.patient_reported_conditions = arr(raw.patient_reported_conditions).map((r) => finding(r, "patient_reported"));
  x.symptoms = arr(raw.symptoms).map((r) => finding(r, def));
  x.allergies = arr(raw.allergies).map((r) => finding(r, def));
  x.medication_mentions = arr(raw.medication_mentions)
    .filter((r) => str(r.name))
    .map(
      (r): Medication => ({
        id: uid(),
        name: str(r.name)!,
        strength: str(r.strength),
        frequency: str(r.frequency),
        timing: str(r.timing),
        instruction: str(r.instruction),
        duration: str(r.duration),
        original_phrase: str(r.original_phrase) ?? "",
        verification_status: "doctor review required",
        flags: [],
      }),
    );
  x.measurements = arr(raw.measurements)
    .filter((r) => str(r.value))
    .map((r): Measurement => ({ id: uid(), name: str(r.name) ?? "Reading", value: str(r.value)!, unit: str(r.unit) ?? "", original_phrase: str(r.original_phrase) ?? "", source: "measured" }));
  x.advice = strArr(raw.advice);
  x.missing_information = strArr(raw.missing_information);
  x.uncertain_items = strArr(raw.uncertain_items);
  return x;
}

export interface ExtractionProgress {
  local: Extraction;
  final: Promise<{ extraction: Extraction; cloudError?: string }>;
}

/**
 * Two-stage extraction (hybrid):
 *  - instantly on-device with the vocabulary matcher (works offline),
 *  - then in the cloud with Gemini, merged through the deterministic safety pass.
 */
export function extractMedicalInfo(transcript: string, speaker: "doctor" | "patient"): ExtractionProgress {
  const local = extractLocally(transcript, speaker);
  logActivity("Vocabulary lookup & negation check", "on-device", "Swasthya vocabulary", "done", `${local.symptoms.length + local.medication_mentions.length + local.patient_reported_conditions.length} items`);

  const final = (async () => {
    if (!cloudModelReady()) {
      return { extraction: local, cloudError: navigator.onLine ? "Cloud model not configured — showing on-device extraction only." : "Offline — showing on-device extraction only." };
    }
    try {
      const hints = relevantVocabulary(matchVocabulary(transcript));
      const { text } = await generate({
        task: "Medical context extraction",
        system: EXTRACTION_SYSTEM,
        json: true,
        temperature: 0,
        messages: [
          {
            role: "user",
            text: `Speaker: ${speaker.toUpperCase()}\nVocabulary hints (relevant entries only): ${JSON.stringify(hints)}\n\nTranscript:\n"""${transcript}"""`,
          },
        ],
      });
      const cloud = coerce(parseJson<Raw>(text), speaker);
      const merged = mergeWithSafety(cloud, local, transcript, speaker);
      logActivity("Safety validation (doses, negation, red flags)", "on-device", "Swasthya rules");
      return { extraction: merged };
    } catch (e) {
      return { extraction: local, cloudError: `Cloud understanding failed: ${e instanceof Error ? e.message : String(e)}. Showing on-device extraction.` };
    }
  })();

  return { local, final };
}

/** One-line English note for the record — a light task that may run on-device (hybrid demo). */
export async function recordSummary(x: Extraction): Promise<string | undefined> {
  const facts = {
    conditions: x.patient_reported_conditions.map((c) => `${c.standard_term} (${c.status ?? "reported"})`),
    symptoms: x.symptoms.map((s) => `${s.negated ? "no " : ""}${s.standard_term}${s.duration ? ` for ${s.duration}` : ""}`),
    medications: x.medication_mentions.map((m) => [m.name, m.strength, m.frequency, m.instruction, m.duration].filter(Boolean).join(" ")),
  };
  if (!cloudModelReady()) return undefined;
  try {
    const { text } = await generate({
      task: "One-line record summary",
      preferOnDevice: true,
      temperature: 0,
      system: "Write ONE short neutral English sentence summarising these consultation facts for a clinical record. Do not add facts, diagnoses or advice.",
      messages: [{ role: "user", text: JSON.stringify(facts) }],
    });
    return text.trim().split("\n")[0];
  } catch {
    return undefined;
  }
}
