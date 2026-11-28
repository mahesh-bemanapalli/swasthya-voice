export interface Health {
  ok: boolean;
  asr: { active: string | null; available: string[] };
  tts: { active: string | null; available: string[] };
  llm: { gateway: boolean; model: string };
  missing: string[];
}

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
}

export interface AppConfig {
  storage: "firestore-emulator" | "firestore" | "local";
  firebase: FirebaseWebConfig | null;
  emulators: { host: string; firestorePort: number; authPort: number } | null;
  aiLogic: { config: FirebaseWebConfig; model: string } | null;
  health: Health;
}

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

async function check(res: Response): Promise<Response> {
  if (res.ok) return res;
  let code = "HTTP_" + res.status;
  let message = `Request failed (HTTP ${res.status}).`;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    code = body.error?.code ?? code;
    message = body.error?.message ?? message;
  } catch {
    /* non-JSON error body */
  }
  throw new ApiError(code, message, res.status);
}

const OFFLINE_CONFIG: AppConfig = {
  storage: "local",
  firebase: null,
  emulators: null,
  aiLogic: null,
  health: {
    ok: false,
    asr: { active: null, available: [] },
    tts: { active: null, available: [] },
    llm: { gateway: false, model: "" },
    missing: ["The Swasthya gateway is not reachable. Start it with `npm run dev` in /gateway or `docker compose up`. On-device features still work."],
  },
};

export async function fetchConfig(): Promise<AppConfig> {
  try {
    const res = await check(await fetch("/api/config"));
    return (await res.json()) as AppConfig;
  } catch {
    return OFFLINE_CONFIG;
  }
}

export async function transcribeAudio(wav: Blob, provider?: string): Promise<{ text: string; provider: string; model: string; ms: number }> {
  const form = new FormData();
  form.append("audio", wav, "speech.wav");
  if (provider) form.append("provider", provider);
  const res = await check(await fetch("/api/asr", { method: "POST", body: form }));
  return res.json();
}

export async function synthesizeSpeech(text: string, voice: "A" | "B" | "C", speed: "slow" | "normal"): Promise<{ audio: Blob; provider: string; voice: string }> {
  const res = await check(
    await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice, speed }) }),
  );
  return { audio: await res.blob(), provider: res.headers.get("X-Provider") ?? "?", voice: res.headers.get("X-Voice") ?? "?" };
}

export interface LlmMessage {
  role: "user" | "model";
  text: string;
}

export async function gatewayLlm(system: string, messages: LlmMessage[], json: boolean, temperature = 0.2): Promise<string> {
  const res = await check(
    await fetch("/api/llm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ system, messages, json, temperature }),
    }),
  );
  return ((await res.json()) as { text: string }).text;
}
