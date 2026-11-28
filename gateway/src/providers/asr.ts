import { config, type AsrProviderId } from "../config.js";
import { GatewayError, upstreamError } from "../errors.js";
import { firstText, geminiGenerateWithFallback } from "./gemini.js";

export interface AsrResult {
  text: string;
  provider: AsrProviderId;
  model: string;
}

/**
 * Bias the recogniser towards Telugu-English clinical speech without asking it to "fix" anything.
 * Whisper uses the prompt as preceding context, so it is written in the style we expect to hear.
 */
const WHISPER_PROMPT =
  "డాక్టర్ గారు చెప్పారు. Patient ki sugar undi, BP కూడా ఉంది. Metformin 500 mg పొద్దున, రాత్రి తిన్నాక. " +
  "మూడు రోజుల నుంచి జ్వరం, తలనొప్పి, నీరసం. ఒళ్ళు సక్కగా లేదు.";

/**
 * Words we expect in Telangana clinical speech, in the spelling we want back (vocabulary biasing).
 * Added after real-microphone testing, where "ఒళ్ళు సక్కగా లేదు" came back as "pulsakir la",
 * "పొద్దున" as "po dinu" and "షుగర్ ఎక్కువైంది" lost "ఎక్కువ".
 */
const EXPECTED_WORDS = [
  "నాకు", "ఒళ్ళు సక్కగా లేదు", "ఒళ్ళు నొప్పులు", "షుగర్ ఎక్కువైంది", "షుగర్ పెరిగింది", "బీపీ ఎక్కువ ఉంది", "జ్వరం లేదు",
  "తలనొప్పి", "నీరసం", "తల తిరుగుతోంది", "ఊపిరి ఆడటం లేదు", "ఛాతీ నొప్పి", "దగ్గు", "జలుబు", "వాంతులు", "కడుపు నొప్పి",
  "పొద్దున", "పొద్దుగాల", "మధ్యాహ్నం", "రాత్రి", "తిన్నాక", "తిన్నంక", "తినక ముందు", "భోజనం తర్వాత", "పరగడుపున",
  "రోజుకు ఒకసారి", "రోజుకు రెండు సార్లు", "మూడు రోజుల నుంచి", "వేసుకోవాలి", "అవసరమైతే",
  "Metformin", "Amlodipine", "Glimepiride", "Paracetamol", "Dolo", "Pantoprazole", "Telmisartan", "Atorvastatin", "mg", "BP", "sugar",
];

const GEMINI_ASR_INSTRUCTION = `You are a verbatim transcription engine for a Telugu healthcare app (Telangana region).
Transcribe the audio exactly as spoken.
Rules:
- Telugu words MUST be written in Telugu script (తెలుగు లిపి), never in English letters. English words (medicine names, units, "BP", "sugar", "morning") stay in Latin script, exactly as said. Code-mixing is normal.
- Do NOT translate (e.g. do not turn "మూడు రోజుల" into "3 days"), summarise, correct grammar, or replace colloquial Telangana expressions with formal Telugu or medical terms.
- Keep negations (లేదు, లేవు, కాదు, no, not) exactly.
- Keep numbers and doses exactly as spoken (e.g. "500 mg").
- These words are common in this app; when you hear them, spell them like this: ${EXPECTED_WORDS.join(", ")}.
- If a word is unclear, write your best guess followed by [?].
- Output only the transcript text, nothing else.`;

export async function transcribe(provider: AsrProviderId, audio: Buffer, mimeType: string, language?: string, modelOverride?: string): Promise<AsrResult> {
  if (provider === "openai") return transcribeOpenAI(audio, mimeType, language);
  return transcribeGemini(audio, mimeType, modelOverride);
}

async function transcribeOpenAI(audio: Buffer, mimeType: string, language?: string): Promise<AsrResult> {
  const model = config.asr.openaiModel;
  const form = new FormData();
  const ext = mimeType.includes("wav") ? "wav" : mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
  form.append("file", new Blob([new Uint8Array(audio)], { type: mimeType }), `speech.${ext}`);
  form.append("model", model);
  form.append("prompt", WHISPER_PROMPT);
  form.append("temperature", "0");
  // Forcing "te" can transliterate English words into Telugu script; only pass when explicitly requested.
  if (language) form.append("language", language);

  let res: Response;
  try {
    res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.keys.openai}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new GatewayError(504, "UPSTREAM_TIMEOUT", `OpenAI transcription did not answer (${e instanceof Error ? e.name : "error"}).`);
  }
  if (!res.ok) throw await upstreamError("OpenAI transcription", res);
  const data = (await res.json()) as { text?: string };
  return { text: (data.text ?? "").trim(), provider: "openai", model };
}

async function transcribeGemini(audio: Buffer, mimeType: string, modelOverride?: string): Promise<AsrResult> {
  // A benchmark may pin one model (no fallback) so results are attributable.
  const models = modelOverride ? [modelOverride] : [config.asr.geminiModel || config.gemini.model, config.gemini.model, ...config.gemini.fallbacks];
  const { response: r, model } = await geminiGenerateWithFallback(models, {
    contents: [
      {
        role: "user",
        parts: [{ inline_data: { mime_type: mimeType.split(";")[0], data: audio.toString("base64") } }, { text: GEMINI_ASR_INSTRUCTION }],
      },
    ],
    generationConfig: { temperature: 0 },
  });
  const text = firstText(r).trim();
  if (!text && r.promptFeedback?.blockReason) {
    throw new GatewayError(502, "UPSTREAM_BLOCKED", `Gemini blocked the request (${r.promptFeedback.blockReason}).`);
  }
  return { text, provider: "gemini", model };
}
