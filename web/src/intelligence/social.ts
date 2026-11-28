import { matchVocabulary, normalize, VOCAB } from "../vocab/matcher";
import { logActivity } from "../lib/activity";
import type { LlmMessage } from "../lib/api";
import { cloudModelReady, generate, parseJson } from "./llm";
import { conceptFor } from "./safety";
import type { Consultation, ConversationProfile, Medication } from "./types";

// ---------------------------------------------------------------------------
// Style detection (on-device, rule based) — spec §6
// ---------------------------------------------------------------------------

const TELANGANA_MARKERS = [
  "ఏంది", "ఉన్నయ్", "కావట్లే", "అయితలేదు", "తలేదు", "తాంది", "తాంద", "జేసి", "జెప్పు", "గిట్ల", "అట్ల", "ఇట్ల", "ఎట్ల", "సూడు", "సక్కగ",
  "పొద్దుగాల", "తిన్నంక", "బువ్వ", "బాబు", "నాయన", "పోయిండు", "వచ్చిండు", "చేసిండు", "జాస్తి", "బీమారి", "గోలీ", "కండ్లు",
];
const CASUAL_MARKERS = ["బాబు", "నాయన", "బిడ్డ", "రా ", "అమ్మా", "తమ్ముడు", "అన్నా", "bro", "babu"];
const WORRY_MARKERS = ["కంగారు", "భయం", "భయంగా", "అర్థం కావట్లే", "అర్థం కావడం లేదు", "అర్థం అయితలేదు", "confus", "tension", "టెన్షన్", "చాలా ఉన్నయ్", "చాలా ఉన్నాయి"];
const ROMAN_TELUGU = /\b(undi|ledu|enti|emi|naku|naaku|meeku|tinnaka|tarvata|cheppandi|baagundi|bagundi|ela|eppudu|vesukovali|andi|garu|ayindi|ki|lo|kuda|kooda)\b/i;

export interface StyleObservation {
  language_mix: ConversationProfile["language_mix"];
  dialect: ConversationProfile["dialect"];
  formality: ConversationProfile["formality"];
  worried: boolean;
  signals: string[];
}

export function detectStyle(text: string): StyleObservation {
  const n = normalize(text);
  const telugu = (n.match(/[ఀ-౿]/g) ?? []).length;
  const latin = (n.match(/[a-z]/g) ?? []).length;
  const signals: string[] = [];
  let language_mix: StyleObservation["language_mix"];
  if (telugu > 0 && latin > 4) language_mix = "Telugu-English";
  else if (telugu > 0) language_mix = "Telugu";
  else if (ROMAN_TELUGU.test(n)) language_mix = "Roman Telugu";
  else language_mix = "English";
  const tg = TELANGANA_MARKERS.filter((m) => n.includes(m));
  if (tg.length) signals.push(`Telangana words: ${tg.slice(0, 3).join(", ")}`);
  const casual = CASUAL_MARKERS.some((m) => n.includes(m));
  if (casual) signals.push("casual, familiar address");
  const worried = WORRY_MARKERS.some((m) => n.includes(m));
  if (worried) signals.push("sounds worried / confused");
  signals.push(`language: ${language_mix}`);
  return { language_mix, dialect: tg.length ? "Telangana" : "Standard", formality: casual ? "respectful-casual" : "respectful", worried, signals };
}

/**
 * Gradual adaptation (spec §6.3): a style change is applied only after it is observed twice in a row,
 * so one unusual sentence does not flip the personality.
 */
export function adaptProfile(p: ConversationProfile, obs: StyleObservation, previous: StyleObservation | null): ConversationProfile {
  const next = { ...p, observations: p.observations + 1 };
  const stable = <K extends "language_mix" | "dialect" | "formality">(k: K) => previous && previous[k] === obs[k];
  if (stable("language_mix")) {
    next.language_mix = obs.language_mix;
    next.preferred_language = obs.language_mix === "English" ? "English" : "Telugu";
  }
  if (stable("dialect") && obs.dialect === "Telangana") next.dialect = "Telangana";
  if (stable("formality")) next.formality = obs.formality;
  next.conversation_style = obs.worried ? "step-by-step" : p.conversation_style;
  return next;
}

// ---------------------------------------------------------------------------
// Intent & urgency (on-device)
// ---------------------------------------------------------------------------

export type Intent = "urgent" | "new_medicine_request" | "medication_question" | "what_did_doctor_say" | "symptom_report" | "greeting" | "general";

export function classifyIntent(text: string, verified: Medication[]): { intent: Intent; detail?: string } {
  const n = normalize(text);
  const matches = matchVocabulary(text);
  const urgent = matches.find((m) => m.concept.red_flag && !m.negated);
  if (urgent) return { intent: "urgent", detail: urgent.concept.standard_term };

  const verifiedConcepts = new Set(verified.map((m) => conceptFor(m.name, "medication")?.id ?? normalize(m.name)));
  const otherMed = matches.find((m) => m.concept.category === "medication" && !verifiedConcepts.has(m.concept.id));
  const verifiedMentioned = matches.some((m) => m.concept.category === "medication" && verifiedConcepts.has(m.concept.id));
  const changesDose = /(dose (penchala|taggincha|increase|reduce)|ఎక్కువ వేసుకో|రెండు వేసుకో|డోస్ పెంచ|డోస్ తగ్గ|ఆపేయ|ఆపొచ్చ|stop (the )?(medicine|tablet)|aapeya)/;
  const asksForSomething = /(వేసుకోవచ్చ|తీసుకోవచ్చ|can i take|should i take|ఏ మందు|ఏం మందు|ఏ టాబ్లెట్|ఏ గోలీ|మందు చెప్ప|మందు ఇవ్వ|tablet (ivvandi|cheppandi)|which (medicine|tablet))/;
  if (otherMed || changesDose.test(n) || (asksForSomething.test(n) && !verifiedMentioned))
    return { intent: "new_medicine_request", detail: otherMed?.concept.standard_term };
  if (/(డాక్టర్|doctor|డాక్టరు).{0,25}(చెప్ప|cheppa|ఏం అన్నారు|said)/.test(n)) return { intent: "what_did_doctor_say" };
  if (/(మందు|మాత్ర|గోలీ|గోలి|టాబ్లెట్|tablet|medicine|mandu|వేసుకో|తీసుకో|vesuko|eppudu|ఎప్పుడు|ఎలా|dose)/.test(n) || matches.some((m) => m.concept.category === "medication"))
    return { intent: "medication_question" };
  if (matches.some((m) => m.concept.category === "symptom" || m.concept.category === "measurement")) return { intent: "symptom_report" };
  if (/(నమస్తే|నమస్కారం|namaste|hello|హలో|థాంక్స్|thanks|ధన్యవాదాలు|thank you)/.test(n)) return { intent: "greeting" };
  return { intent: "general" };
}

// ---------------------------------------------------------------------------
// Telugu rendering of verified instructions (deterministic, on-device)
// ---------------------------------------------------------------------------

/** "twice daily, after food" -> "రోజుకు రెండు సార్లు, భోజనం తర్వాత" using the vocabulary's simple Telugu. */
export function toTelugu(english?: string): string {
  if (!english) return "";
  const duration = /(\d+)\s*(day|week|month)s?/i.exec(english);
  const parts = matchVocabulary(english)
    .filter((m) => ["timing", "frequency", "instruction"].includes(m.concept.category))
    .map((m) => m.concept.te_simple);
  if (duration) parts.push(`${duration[1]} ${{ day: "రోజులు", week: "వారాలు", month: "నెలలు" }[duration[2].toLowerCase() as "day"]}`);
  return parts.length ? [...new Set(parts)].join(", ") : english;
}

export function medicationLineTe(m: Medication): string {
  const name = conceptFor(m.name, "medication")?.te_simple ?? m.name;
  const when = [...new Set([toTelugu(m.frequency), toTelugu(m.timing), toTelugu(m.instruction)].filter(Boolean))].join(", ");
  const dur = m.duration ? `, ${toTelugu(m.duration)} పాటు` : "";
  return `${name}${m.strength ? ` ${m.strength}` : ""} — ${when || "డాక్టర్ గారు చెప్పినట్టు"}${dur} వేసుకోవాలి.`;
}

const pick = <T,>(xs: T[], seed: number) => xs[Math.abs(seed) % xs.length];

export const URGENT_REPLY = (what: string) =>
  `ఇది ముఖ్యమైన విషయం అండి. ${VOCAB.find((c) => c.standard_term === what)?.te_simple ?? "ఇలాంటి లక్షణం"} ఉంటే ఆలస్యం చేయకుండా వెంటనే 108 కి ఫోన్ చేయండి, లేదా దగ్గరలోని ఆసుపత్రికి వెళ్ళండి. ఇంట్లో ఎవరికైనా వెంటనే చెప్పండి. నేను AI సహాయకురాలిని మాత్రమే, ఇది అత్యవసరంగా డాక్టర్ చూడాల్సిన విషయం.`;

export const NO_RECORD_REPLY =
  "మీకు డాక్టర్ గారు ఇచ్చిన సూచనలు ఇంకా ఇక్కడ నమోదు కాలేదండి. డాక్టర్ గారు చెక్ చేసి సేవ్ చేసిన తర్వాతే నేను వాటిని వివరించగలను.";

export const NEW_MEDICINE_REPLY =
  "అది నేను చెప్పలేనండి. కొత్త మందులు గానీ, డోస్ మార్పులు గానీ డాక్టర్ గారే నిర్ణయించాలి. డాక్టర్ గారిని ఒకసారి అడగండి. ఆయన ఇప్పటికే ఇచ్చిన మందుల గురించి మాత్రం నేను వివరించగలను.";

/** Deterministic explanation used when no cloud model is available (or as a safe fallback). */
export function localReply(text: string, intent: Intent, consultation: Consultation | null, profile: ConversationProfile, turn: number): string {
  if (intent === "urgent") return URGENT_REPLY(classifyIntent(text, []).detail ?? "");
  if (!consultation) return NO_RECORD_REPLY;
  if (intent === "new_medicine_request") return NEW_MEDICINE_REPLY;
  const meds = consultation.extraction.medication_mentions;
  const style = detectStyle(text);
  if (intent === "greeting") return pick(["నమస్తే అండి. మీ మందుల గురించి ఏదైనా అడగొచ్చు, నెమ్మదిగా చెప్పండి.", "నమస్కారం అండి. ఏం తెలుసుకోవాలనుకుంటున్నారు?"], turn);
  if (intent === "symptom_report") {
    const said = matchVocabulary(text)
      .filter((m) => m.concept.category === "symptom" || m.concept.category === "measurement")
      .map((m) => `${m.concept.te_simple} ${m.negated ? "లేదని" : "ఉందని"}`);
    const what = said.length ? `${said.join(", ")} చెప్పారు` : "చెప్పింది విన్నాను";
    return `సరేండి, మీరు ${what}. ఇది మీ డాక్టర్ గారికి తప్పకుండా తెలియజేయండి. ఇబ్బంది ఎక్కువైతే వెంటనే డాక్టర్‌ని కలవండి.`;
  }
  const opener =
    style.worried || profile.conversation_style === "step-by-step"
      ? "అయ్యో, కంగారు పడకండి. ఒక్కొక్కటి చూద్దాం."
      : pick(["సరేండి.", "తప్పకుండా అండి.", "అలాగేనండి."], turn);
  const lines = meds.length ? meds.map((m, i) => `${meds.length > 1 ? `${i + 1}. ` : ""}${medicationLineTe(m)}`) : ["మందుల వివరాలు ఈ రికార్డులో లేవు."];
  const advice = consultation.extraction.advice.length ? ` డాక్టర్ గారు ఇంకా చెప్పింది: ${consultation.extraction.advice.join("; ")}.` : "";
  const closer = pick(["ఏమైనా సందేహం ఉంటే అడగండి.", "ఇంకేమైనా తెలుసుకోవాలా?", "ఇంకోసారి చెప్పమంటారా?"], turn + 1);
  return `${opener} మీ డాక్టర్ గారు చెప్పిన ప్రకారం, ${lines.join(" ")}${advice} ${closer}`;
}

// ---------------------------------------------------------------------------
// Cloud conversational reply + guard
// ---------------------------------------------------------------------------

function replySystem(profile: ConversationProfile, consultation: Consultation, patientName: string): string {
  const x = consultation.extraction;
  const verified = {
    doctor: consultation.doctorName,
    date: new Date(consultation.verifiedAt ?? consultation.createdAt).toDateString(),
    medications: x.medication_mentions.map(({ name, strength, frequency, timing, instruction, duration }) => {
      // Brand / local names so "Dolo" is understood as the verified Paracetamol, not a new medicine.
      const c = conceptFor(name, "medication");
      const also_known_as = c ? [...new Set([...c.english, ...c.telugu, ...c.telangana])].filter((v) => v.toLowerCase() !== name.toLowerCase()).slice(0, 6) : [];
      return { name, also_known_as, strength, frequency, timing, instruction, duration };
    }),
    advice: x.advice,
    conditions_discussed: x.patient_reported_conditions.map((c) => c.standard_term),
    symptoms_discussed_background_only: x.symptoms.map((s) => `${s.negated ? "no " : ""}${s.standard_term}`),
  };
  return `You are "Swasthya", a warm, patient AI healthcare companion for elderly Telugu speakers in Telangana. You are speaking (your words will be read aloud) with ${patientName}.

PERSONALITY (Social Intelligence):
- Sound like a kind, familiar person from Telangana — not an IVR, call centre or announcement. Gentle, respectful, reassuring.
- Acknowledge what they said naturally, then answer. Vary your acknowledgements; never repeat the same opening twice in a row.
- Use simple everyday words. Explain medicine timing in terms of daily life (పొద్దున టిఫిన్ తర్వాత, రాత్రి భోజనం తర్వాత).
- Ask at most ONE question per turn. Never rush or pressure them. Invite follow-up questions naturally.
- Mirror their way of speaking gradually, but do NOT exaggerate Telangana slang or caricature the dialect. Respect first.
- If you misunderstood, say so simply and correct yourself. Be honest that you are an AI companion if asked.

THEIR COMMUNICATION PREFERENCES: ${JSON.stringify({
    language: profile.preferred_language,
    dialect: profile.dialect,
    mixing: profile.language_mix,
    formality: profile.formality,
    length: profile.response_length,
    style: profile.conversation_style,
  })}
Reply in Telugu script${profile.language_mix === "Telugu-English" ? ", keeping common English words like BP, sugar, tablet as people say them" : ""}${profile.preferred_language === "English" ? " unless they clearly want English" : ""}. ${profile.response_length === "short" ? "Keep it to 2–4 short spoken sentences." : "Up to 6 short sentences."}${profile.conversation_style === "step-by-step" ? " They seem worried: reassure briefly, then go one medicine at a time." : ""}

MEDICAL SAFETY (overrides everything):
- You may ONLY explain the doctor-verified instructions below. Never prescribe, never suggest new medicines, never change or "adjust" doses, timings or durations, never diagnose.
- If they ask about anything not in the verified instructions (a new medicine, stopping a medicine, changing dose), say kindly that only the doctor can decide that and suggest asking the doctor.
- If they mention a dangerous symptom (chest pain, breathlessness, fainting, bleeding, one-sided weakness, very low sugar), tell them to call 108 or go to the nearest hospital now.
- Never invent details. If something is not in the instructions, say you don't have that information.
- Write every dose and number in digits exactly as in the instructions (e.g. "5 mg", "650"). Never spell numbers out in words.
- A medicine named by one of its also_known_as names IS that verified medicine — explain its verified instruction.
- NEVER say what a medicine is for, or link a medicine to a symptom ("take X for headache / weakness"), unless that exact reason is written in the verified instruction. "Only when needed" means: repeat "only when needed, as the doctor said" — do not add a reason.
- If they report a symptom (e.g. tiredness, pain), acknowledge it kindly and suggest they tell the doctor. Do NOT suggest taking any medicine for it. symptoms_discussed_background_only is background from the visit, not a list of reasons to take medicines.
- No markdown, no bullet symbols, no emojis — this text is spoken.

DOCTOR-VERIFIED INSTRUCTIONS (the only medical facts you may use):
${JSON.stringify(verified)}

Return ONLY JSON: {"reply": "<what you will say, Telugu script>", "needs_doctor": true|false}`;
}

export interface ReplyResult {
  reply: string;
  where: "on-device" | "cloud";
  guarded?: string;
}

/** Block replies that mention medicines or doses the doctor did not verify. */
export function guardReply(reply: string, consultation: Consultation): string | null {
  const verifiedIds = new Set(consultation.extraction.medication_mentions.map((m) => conceptFor(m.name, "medication")?.id).filter(Boolean));
  const unverified = matchVocabulary(reply).find((m) => m.concept.category === "medication" && !verifiedIds.has(m.concept.id));
  if (unverified) return `mentioned unverified medicine "${unverified.concept.standard_term}"`;
  const allowedNumbers = new Set(
    consultation.extraction.medication_mentions.flatMap((m) => `${m.strength ?? ""} ${m.duration ?? ""} ${m.frequency ?? ""}`.match(/\d+(?:\.\d+)?/g) ?? []),
  );
  ["1", "2", "3", "4", "5", "108"].forEach((n) => allowedNumbers.add(n));
  const doses = reply.match(/(\d+(?:\.\d+)?)\s*(mg|mcg|ml|ఎంజీ|యూనిట్)/gi) ?? [];
  const bad = doses.find((d) => !allowedNumbers.has(d.match(/\d+(?:\.\d+)?/)![0]));
  if (bad) return `mentioned an unverified dose "${bad}"`;
  // A dose unit without digits right before it means the number was spelled out in words and cannot be checked.
  const unitRe = /(mg|mcg|ml|ఎంజీ|మిగ్రా|మి\.గ్రా|మిల్లీగ్రా|యూనిట్)/gi;
  let u: RegExpExecArray | null;
  while ((u = unitRe.exec(reply))) {
    if (!/\d(?:\.\d+)?\s*$/.test(reply.slice(Math.max(0, u.index - 8), u.index))) return `dose written in words ("…${reply.slice(Math.max(0, u.index - 12), u.index + u[0].length)}") cannot be verified`;
  }
  return null;
}

export async function patientReply(opts: {
  text: string;
  intent: Intent;
  consultation: Consultation | null;
  profile: ConversationProfile;
  patientName: string;
  history: LlmMessage[];
  turn: number;
}): Promise<ReplyResult> {
  const { text, intent, consultation, profile } = opts;
  // Safety-critical and record-less paths are deterministic and stay on-device.
  if (intent === "urgent" || !consultation || intent === "new_medicine_request" || !cloudModelReady()) {
    const reply = localReply(text, intent, consultation, profile, opts.turn);
    logActivity("Patient reply (rule-based, verified data only)", "on-device", "Swasthya templates");
    return { reply, where: "on-device" };
  }
  try {
    const { text: out } = await generate({
      task: "Conversational reply (Telangana Telugu)",
      system: replySystem(profile, consultation, opts.patientName),
      json: true,
      temperature: 0.6,
      messages: [...opts.history.slice(-8), { role: "user", text }],
    });
    let reply: string;
    try {
      reply = String(parseJson<{ reply?: string }>(out).reply ?? "").trim();
    } catch {
      // Models occasionally ignore JSON mode and answer in plain text; that text is still guarded below.
      reply = out.includes("{") ? "" : out.trim();
    }
    if (!reply) throw new Error("empty reply");
    const problem = guardReply(reply, consultation);
    if (problem) {
      logActivity("Reply blocked by safety guard", "on-device", "Swasthya rules", "done", problem);
      return { reply: localReply(text, intent, consultation, profile, opts.turn), where: "on-device", guarded: problem };
    }
    return { reply, where: "cloud" };
  } catch (e) {
    logActivity("Cloud reply failed → rule-based fallback", "on-device", "Swasthya templates", "error", e instanceof Error ? e.message : String(e));
    return { reply: localReply(text, intent, consultation, profile, opts.turn), where: "on-device" };
  }
}
