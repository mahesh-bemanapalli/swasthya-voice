import fs from "node:fs";
import path from "node:path";

// Load .env from the gateway folder or the repo root (whichever exists). Docker passes env vars directly.
for (const candidate of [path.resolve(process.cwd(), ".env"), path.resolve(process.cwd(), "../.env")]) {
  if (fs.existsSync(candidate)) {
    process.loadEnvFile(candidate);
    break;
  }
}

const env = (name: string, fallback = "") => (process.env[name] ?? fallback).trim();
const flag = (name: string) => env(name).toLowerCase() === "true";
const list = (value: string) => value.split(",").map((s) => s.trim()).filter(Boolean);

export type AsrProviderId = "openai" | "gemini";
export type TtsProviderId = "gemini" | "google";

export const config = {
  port: Number(env("PORT", "8080")),
  webDist: env("WEB_DIST", path.resolve(process.cwd(), "../web/dist")),

  keys: {
    openai: env("OPENAI_API_KEY"),
    gemini: env("GEMINI_API_KEY"),
    googleTts: env("GOOGLE_TTS_API_KEY"),
  },

  asr: {
    preferred: env("ASR_PROVIDER", "auto"), // auto | openai | gemini
    openaiModel: env("OPENAI_ASR_MODEL", "whisper-1"),
    // Gemini model used for speech recognition (defaults to GEMINI_MODEL). Falls back to GEMINI_FALLBACK_MODELS.
    geminiModel: env("GEMINI_ASR_MODEL"),
    // Opt-in, local testing only: save each recording + transcript here (never enable with real patients).
    saveAudioDir: env("ASR_SAVE_AUDIO_DIR"),
  },

  tts: {
    preferred: env("TTS_PROVIDER", "auto"), // auto | gemini | google
    geminiModel: env("GEMINI_TTS_MODEL", "gemini-2.5-flash-preview-tts"),
    geminiFallbacks: list(env("GEMINI_TTS_FALLBACK_MODELS", "gemini-3.1-flash-tts-preview,gemini-3.8-flash-lite-tts")),
    geminiVoices: {
      A: env("GEMINI_VOICE_A", "Sulafat"), // warm
      B: env("GEMINI_VOICE_B", "Umbriel"), // easy-going, calm
      C: env("GEMINI_VOICE_C", "Gacrux"), // mature
    },
    googleVoices: {
      A: env("GOOGLE_VOICE_A", "te-IN-Standard-A"),
      B: env("GOOGLE_VOICE_B", "te-IN-Standard-B"),
      C: env("GOOGLE_VOICE_C", "te-IN-Standard-A"),
    },
  },

  gemini: {
    model: env("GEMINI_MODEL", "gemini-3.5-flash-lite"),
    // Tried in order when the main model is busy (503), rate-limited (429) or retired (404).
    fallbacks: list(env("GEMINI_FALLBACK_MODELS", "gemini-3.5-flash,gemini-flash-latest,gemini-3.6-flash")),
  },

  // Public-hosting protection. Set TRUST_PROXY=1 behind Azure/Render so each visitor's own address is used.
  security: {
    trustProxy: Number(env("TRUST_PROXY", "0")),
    perMinute: Number(env("RATE_LIMIT_PER_MINUTE", "30")),
    perDay: Number(env("DAILY_LIMIT_PER_VISITOR", "300")),
    accessCode: env("DEMO_ACCESS_CODE"),
  },

  firebase: {
    useEmulators: flag("FIREBASE_USE_EMULATORS"),
    emulatorHost: env("FIREBASE_EMULATOR_HOST", "localhost"),
    firestorePort: Number(env("FIRESTORE_EMULATOR_PORT", "8081")),
    authPort: Number(env("AUTH_EMULATOR_PORT", "9099")),
    // Public web config of a real Firebase project (not secret). Needed for Firebase AI Logic.
    apiKey: env("FIREBASE_API_KEY"),
    authDomain: env("FIREBASE_AUTH_DOMAIN"),
    projectId: env("FIREBASE_PROJECT_ID"),
    appId: env("FIREBASE_APP_ID"),
    aiLogicEnabled: flag("FIREBASE_AI_LOGIC"),
    useRealFirestore: flag("FIREBASE_USE_FIRESTORE"),
  },
};

export function availableAsr(): AsrProviderId[] {
  const list: AsrProviderId[] = [];
  if (config.keys.openai) list.push("openai");
  if (config.keys.gemini) list.push("gemini");
  return list;
}

export function availableTts(): TtsProviderId[] {
  const list: TtsProviderId[] = [];
  if (config.keys.gemini) list.push("gemini");
  if (config.keys.googleTts) list.push("google");
  return list;
}

/** Pick a provider: explicit request > configured preference > first available. */
export function pickProvider<T extends string>(available: T[], preferred: string, requested?: string): T | null {
  if (requested && available.includes(requested as T)) return requested as T;
  if (preferred !== "auto" && available.includes(preferred as T)) return preferred as T;
  return available[0] ?? null;
}
