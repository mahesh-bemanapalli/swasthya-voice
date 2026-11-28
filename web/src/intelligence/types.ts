/** Where a piece of medical information came from (spec §4.2). doctor_confirmed is only set when the doctor approves. */
export type Source = "patient_reported" | "doctor_stated" | "doctor_confirmed" | "measured" | "ai_inferred";

export type Certainty = "clear" | "uncertain";

export interface Finding {
  id: string;
  concept: string;
  standard_term: string;
  original_phrase: string;
  source: Source;
  negated: boolean;
  duration?: string;
  certainty: Certainty;
  status?: string;
  note?: string;
}

export interface Medication {
  id: string;
  name: string;
  strength?: string;
  frequency?: string;
  timing?: string;
  instruction?: string;
  duration?: string;
  original_phrase: string;
  verification_status: "doctor review required" | "doctor approved";
  flags: string[];
}

export interface Measurement {
  id: string;
  name: string;
  value: string;
  unit: string;
  original_phrase: string;
  source: Source;
}

export interface Extraction {
  patient_reported_conditions: Finding[];
  symptoms: Finding[];
  medication_mentions: Medication[];
  measurements: Measurement[];
  allergies: Finding[];
  advice: string[];
  missing_information: string[];
  uncertain_items: string[];
  red_flags: string[];
  engine: "on-device" | "cloud" | "cloud+on-device";
}

export interface Consultation {
  id: string;
  patientUid: string;
  patientName: string;
  doctorUid: string;
  doctorName: string;
  createdAt: number;
  verifiedAt?: number;
  /** Exactly what speech recognition produced. Never edited. */
  originalTranscript: string;
  /** Doctor-corrected transcript, if any. */
  correctedTranscript?: string;
  extraction: Extraction;
  /** Short English note for the record (may be generated on-device). */
  summary?: string;
  status: "draft" | "verified";
}

export interface UserProfile {
  uid: string;
  name: string;
  role: "doctor" | "patient";
}

/** Communication preferences, spec §6.2. Not a medical or demographic classification. */
export interface ConversationProfile {
  preferred_language: "Telugu" | "English";
  dialect: "Telangana" | "Standard";
  language_mix: "Telugu" | "Telugu-English" | "Roman Telugu" | "English";
  formality: "respectful" | "respectful-casual";
  response_length: "short" | "medium";
  speech_speed: "slow" | "normal";
  voice_preference: "A" | "B" | "C";
  conversation_style: "warm-and-reassuring" | "step-by-step";
  consent_to_remember: boolean;
  observations: number;
}

export const DEFAULT_PROFILE: ConversationProfile = {
  preferred_language: "Telugu",
  dialect: "Telangana",
  language_mix: "Telugu",
  formality: "respectful",
  response_length: "short",
  speech_speed: "slow",
  voice_preference: "A",
  conversation_style: "warm-and-reassuring",
  consent_to_remember: false,
  observations: 0,
};

export const emptyExtraction = (engine: Extraction["engine"] = "on-device"): Extraction => ({
  patient_reported_conditions: [],
  symptoms: [],
  medication_mentions: [],
  measurements: [],
  allergies: [],
  advice: [],
  missing_information: [],
  uncertain_items: [],
  red_flags: [],
  engine,
});

export const uid = () => Math.random().toString(36).slice(2, 10);
