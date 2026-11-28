import data from "./vocabulary.json";

export type Category = "symptom" | "measurement" | "condition" | "allergy" | "medication" | "timing" | "instruction" | "frequency";

export interface Concept {
  id: string;
  concept: string;
  standard_term: string;
  category: Category;
  te_simple: string;
  english: string[];
  telugu: string[];
  telangana: string[];
  roman: string[];
  related: string[];
  red_flag?: boolean;
}

export interface VocabMatch {
  concept: Concept;
  /** The phrase as it appeared in the (normalised) transcript. */
  phrase: string;
  start: number;
  end: number;
  negated: boolean;
  sentence: number;
}

export const VOCAB: Concept[] = (data as { concepts: Concept[] }).concepts;
export const VOCAB_BY_ID = new Map(VOCAB.map((c) => [c.id, c]));
export const VOCAB_BY_CONCEPT = new Map(VOCAB.map((c) => [c.concept, c]));

const TELUGU = "\\u0C00-\\u0C7F";
const isLatin = (s: string) => /^[\x00-\x7F]+$/.test(s);
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Lower-case, NFC, drop zero-width joiners and unify the two common spellings of ళ్ళ/ళ్ల. */
export function normalize(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[​-‍﻿]/g, "")
    .replace(/ళ్ల/g, "ళ్ళ")
    .toLowerCase()
    .replace(/[ \t]+/g, " ");
}

interface CompiledVariant {
  concept: Concept;
  variant: string;
  re: RegExp;
  negationInside: boolean;
}

const NEGATION_AFTER = /^(లేదు|లేవు|లేదండి|లేదమ్మా|లేదయ్యా|లే|లేకుండా|కాదు|కాలేదు|ledu|ledhu|levu|kaadu|kadu|kaledu|no|nahi)(?![a-z])/;
const NEGATION_BEFORE = /(?:^|\s)(no|not|without|denies|denied|never|nil)\s+(?:\S+\s+)?$/;
const NEG_TOKENS = /(లేదు|లేవు|లేదండి|ledu|levu|ledhu|లేక|లేనట్టు|అవ్వట్లేదు|అయితలేదు|పట్టడం లేదు|ఆడటం లేదు|ఆడట్లేదు|తలేదు|ట్లేదు|ట్లే)/;

const COMPILED: CompiledVariant[] = VOCAB.flatMap((concept) => {
  const variants = new Set([...concept.english, ...concept.telugu, ...concept.telangana, ...concept.roman].map(normalize).filter(Boolean));
  return [...variants].map((variant) => {
    const body = escapeRe(variant).replace(/ /g, "\\s*");
    const re = isLatin(variant)
      ? new RegExp(`(?<![a-z0-9])${body}(?![a-z0-9])`, "g")
      : new RegExp(`(?<![${TELUGU}])${body}`, "g");
    return { concept, variant, re, negationInside: NEG_TOKENS.test(variant) };
  });
});

function sentenceStarts(text: string): number[] {
  const starts = [0];
  const re = /[.?!।\n]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) starts.push(m.index + m[0].length);
  return starts;
}

/** Find vocabulary concepts in text. Longest match wins; negation is checked locally around each match. */
export function matchVocabulary(rawText: string): VocabMatch[] {
  const text = normalize(rawText);
  const candidates: (VocabMatch & { len: number })[] = [];
  for (const cv of COMPILED) {
    cv.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = cv.re.exec(text))) {
      const start = m.index;
      const end = start + m[0].length;
      candidates.push({ concept: cv.concept, phrase: m[0], start, end, len: m[0].length, negated: cv.negationInside ? false : isNegated(text, start, end), sentence: 0 });
    }
  }
  candidates.sort((a, b) => b.len - a.len);
  const accepted: (VocabMatch & { len: number })[] = [];
  for (const c of candidates) {
    if (!accepted.some((a) => c.start < a.end && a.start < c.end)) accepted.push(c);
  }
  const starts = sentenceStarts(text);
  return accepted
    .sort((a, b) => a.start - b.start)
    .map(({ len: _len, ...m }) => ({ ...m, sentence: starts.filter((s) => s <= m.start).length - 1 }));
}

function isNegated(text: string, start: number, end: number): boolean {
  const after = text.slice(end, end + 40).split(/[.?!।\n]/)[0];
  // Telugu/roman negation follows the noun: "జ్వరం లేదు", "jwaram ledu", "జ్వరంలేదు" (glued by ASR).
  const tokens = after.replace(/^[^\S\n]*/, "").split(/[\s,]+/).filter(Boolean).slice(0, 2);
  if (tokens.some((t) => NEGATION_AFTER.test(t)) || NEGATION_AFTER.test(after.trimStart())) {
    // "లేదా" (question) is not a negation.
    if (!/^లేదా/.test(after.trimStart())) return true;
  }
  const before = text.slice(Math.max(0, start - 25), start);
  return NEGATION_BEFORE.test(before);
}

// ---------- quantity parsing (dose, duration, readings) ----------

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10, fifteen: 15,
  okati: 1, oka: 1, rendu: 2, moodu: 3, mudu: 3, nalugu: 4, aidu: 5, aaru: 6, edu: 7, padi: 10,
  "ఒక": 1, "ఒకటి": 1, "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "ఐదు": 5, "అయిదు": 5, "ఆరు": 6, "ఏడు": 7, "పది": 10, "పదిహేను": 15,
};
const NUM = `(\\d+|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const UNIT_MAP: [RegExp, string][] = [
  [/^(day|days|roju|rojulu|rojula|రోజు|రోజులు|రోజుల|రోజులుగా|రోజుల్నుంచి)/, "day"],
  [/^(week|weeks|varam|varalu|వారం|వారాలు|వారాల|వారంగా)/, "week"],
  [/^(month|months|nela|nelalu|నెల|నెలలు|నెలల|నెలగా)/, "month"],
];
const DURATION_RE = new RegExp(
  `${NUM}\\s*(days?|weeks?|months?|rojul[au]?|roju|varam|varalu|nelalu|nela|రోజుల్నుంచి|రోజులుగా|రోజులు|రోజుల|రోజు|వారాలు|వారాల|వారంగా|వారం|నెలలు|నెలల|నెలగా|నెల)(\\s*(నుంచి|నుండి|nunchi|nundi|from|since))?`,
  "i",
);

export function parseDuration(text: string): string | undefined {
  const m = DURATION_RE.exec(normalize(text));
  if (!m) return undefined;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
  const unit = UNIT_MAP.find(([re]) => re.test(m[2]))?.[1] ?? "day";
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

const STRENGTH_RE = /(\d+(?:\.\d+)?)\s*(mg|mcg|ml|gm|g|iu|units?|యూనిట్లు|ఎంజీ|ఎం\.జీ|మి\.గ్రా)(?![a-z])/i;

/** Strength near a medicine mention: "Metformin 500 mg", "డోలో 650". Returns raw strength and whether a unit was said. */
export function parseStrength(textAfterMed: string): { value: string; hasUnit: boolean } | undefined {
  const window = normalize(textAfterMed).slice(0, 30);
  const m = STRENGTH_RE.exec(window);
  if (m) {
    const unit = m[2].replace(/ఎంజీ|ఎం\.జీ|మి\.గ్రా/, "mg").replace(/^gm$/, "g");
    return { value: `${m[1]} ${unit}`, hasUnit: true };
  }
  const bare = /^\s*(\d{2,4})(?!\s*(days?|రోజు|rojulu))/.exec(window);
  return bare ? { value: bare[1], hasUnit: false } : undefined;
}

export interface Reading {
  name: string;
  value: string;
  unit: string;
  phrase: string;
}

export function parseReadings(rawText: string): Reading[] {
  const text = normalize(rawText);
  const out: Reading[] = [];
  const bp = /(bp|బీపీ|blood pressure)\D{0,12}(\d{2,3})\s*(\/|by|బై|over)\s*(\d{2,3})/.exec(text);
  if (bp) out.push({ name: "Blood pressure", value: `${bp[2]}/${bp[4]}`, unit: "mmHg", phrase: bp[0] });
  const sugar = /(sugar|షుగర్|glucose|గ్లూకోజ్|fbs|rbs|ppbs)\D{0,15}?(\d{2,3})(?!\s*(mg(?!\/)|days?|రోజు))/.exec(text);
  if (sugar) out.push({ name: "Blood glucose", value: sugar[2], unit: "mg/dL", phrase: sugar[0] });
  const temp = /(\d{2,3}(?:\.\d)?)\s*(degrees|degree|డిగ్రీలు|డిగ్రీ|°\s*f|°)/.exec(text);
  if (temp) out.push({ name: "Temperature", value: temp[1], unit: "°F", phrase: temp[0] });
  return out;
}

/** Concepts relevant to a transcript, to send as context to the cloud model (spec §5.4: never the whole DB). */
export function relevantVocabulary(matches: VocabMatch[]): Pick<Concept, "id" | "concept" | "standard_term" | "category">[] {
  const ids = new Set<string>();
  for (const m of matches) {
    ids.add(m.concept.id);
    for (const r of m.concept.related) ids.add(r);
  }
  return [...ids]
    .map((id) => VOCAB_BY_ID.get(id))
    .filter((c): c is Concept => Boolean(c))
    .map(({ id, concept, standard_term, category }) => ({ id, concept, standard_term, category }));
}
