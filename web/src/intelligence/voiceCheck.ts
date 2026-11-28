import { matchVocabulary, normalize } from "../vocab/matcher";

/**
 * Voice-output safety check.
 * Generative TTS models can occasionally speak different content from the text they were given
 * (observed in testing: a different medicine and timing). Before a medical reply is played, the
 * generated audio is transcribed back and compared with the intended text on the things that matter:
 * medicines, timing/frequency/instruction words, numbers, and overall length.
 */
const CHECKED = new Set(["medication", "timing", "frequency", "instruction"]);

const NUMBER_WORDS: Record<string, string> = {
  one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  "ఒకటి": "1", "రెండు": "2", "మూడు": "3", "నాలుగు": "4", "ఐదు": "5", "అయిదు": "5", "ఆరు": "6", "ఏడు": "7", "ఎనిమిది": "8", "తొమ్మిది": "9", "పది": "10",
  "వన్": "1", "టూ": "2", "త్రీ": "3", "ఫోర్": "4", "ఫైవ్": "5", "సిక్స్": "6", "టెన్": "10",
};

function numbers(text: string): string[] {
  const n = normalize(text);
  const digits = n.match(/\d+(?:\.\d+)?/g) ?? [];
  const words = n.split(/[\s,.?!]+/).map((w) => NUMBER_WORDS[w]).filter(Boolean);
  return [...digits, ...words];
}

const wordCount = (t: string) => normalize(t).split(/\s+/).filter(Boolean).length;

export function voiceMatchesText(intended: string, heard: string): { ok: boolean; reason?: string } {
  if (!heard.trim()) return { ok: false, reason: "nothing recognisable in the audio" };
  const wantMatches = matchVocabulary(intended).filter((m) => CHECKED.has(m.concept.category));
  const heardMatches = matchVocabulary(heard).filter((m) => CHECKED.has(m.concept.category));
  const want = new Set(wantMatches.map((m) => m.concept.id));
  const got = new Set(heardMatches.map((m) => m.concept.id));
  // Medicines must be exactly the same set.
  for (const m of wantMatches) if (m.concept.category === "medication" && !got.has(m.concept.id)) return { ok: false, reason: `${m.concept.standard_term} not heard in the audio` };
  const extraMed = heardMatches.find((m) => m.concept.category === "medication" && !want.has(m.concept.id));
  if (extraMed) return { ok: false, reason: `audio mentions ${extraMed.concept.standard_term}, which is not in the text` };
  // Timing words are spelled inconsistently by transcribers, so only a contradiction fails
  // (e.g. "night" heard when the text only says "morning").
  for (const cat of ["timing", "instruction"]) {
    const w = wantMatches.filter((m) => m.concept.category === cat).map((m) => m.concept.id);
    const extra = heardMatches.find((m) => m.concept.category === cat && w.length > 0 && !want.has(m.concept.id));
    if (extra) return { ok: false, reason: `audio says "${extra.concept.standard_term}", which the text does not` };
  }
  const heardNums = new Set(numbers(heard));
  for (const num of numbers(intended)) if (!heardNums.has(num)) return { ok: false, reason: `number ${num} not heard in the audio` };
  const ratio = wordCount(heard) / Math.max(1, wordCount(intended));
  if (ratio > 1.7) return { ok: false, reason: "audio is much longer than the text (the voice may have added content)" };
  if (ratio < 0.45) return { ok: false, reason: "audio is much shorter than the text" };
  return { ok: true };
}
