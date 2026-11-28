import type { ChatTurn, LlmRequest } from "../../../shared/prompts";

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
  /** The demo is protected by DEMO_ACCESS_CODE on the server. */
  accessRequired?: boolean;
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

// ---------- optional demo access code ----------
const CODE_KEY = "swasthya-access-code";
let accessCode = "";
try {
  accessCode = localStorage.getItem(CODE_KEY) ?? "";
} catch {
  /* storage blocked: the code is asked for each visit */
}
const deniedListeners = new Set<() => void>();
export const hasAccessCode = () => Boolean(accessCode);
export function onAccessDenied(fn: () => void): () => void {
  deniedListeners.add(fn);
  return () => deniedListeners.delete(fn);
}
function setAccessCode(code: string) {
  accessCode = code;
  try {
    if (code) localStorage.setItem(CODE_KEY, code);
    else localStorage.removeItem(CODE_KEY);
  } catch {
    /* ignore */
  }
}
const authHeaders = (): Record<string, string> => (accessCode ? { "X-Access-Code": accessCode } : {});

/** Check a typed code with the server (spends no AI quota). Saves it when correct. */
export async function submitAccessCode(code: string): Promise<boolean> {
  const res = await fetch("/api/access", { headers: { "X-Access-Code": code.trim() } });
  if (res.ok) setAccessCode(code.trim());
  return res.ok;
}

async function check(res: Response): Promise<Response> {
  if (res.ok) return res;
  let code = "HTTP_" + res.status;
  let message = `Request failed (HTTP ${res.status}).`;
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } };
    code = body.error?.code ?? code;
    if (code === "ACCESS_CODE_REQUIRED") {
      setAccessCode("");
      deniedListeners.forEach((l) => l());
    }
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

export async function transcribeAudio(wav: Blob, provider?: string): Promise<{ text: string; provider: string; model: string; ms: number; fallbackFrom?: string }> {
  const form = new FormData();
  form.append("audio", wav, "speech.wav");
  if (provider) form.append("provider", provider);
  const res = await check(await fetch("/api/asr", { method: "POST", headers: authHeaders(), body: form }));
  return res.json();
}

export async function synthesizeSpeech(text: string, voice: "A" | "B" | "C", speed: "slow" | "normal"): Promise<{ audio: Blob; provider: string; voice: string }> {
  const res = await check(
    await fetch("/api/tts", { method: "POST", headers: { "Content-Type": "application/json", ...authHeaders() }, body: JSON.stringify({ text, voice, speed }) }),
  );
  return { audio: await res.blob(), provider: res.headers.get("X-Provider") ?? "?", voice: res.headers.get("X-Voice") ?? "?" };
}

export type LlmMessage = ChatTurn;

/** Ask the gateway to run one of the fixed AI tasks; it builds the prompt server-side. */
export async function gatewayLlm(request: LlmRequest): Promise<string> {
  const res = await check(
    await fetch("/api/llm", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders() },
      body: JSON.stringify(request),
    }),
  );
  return ((await res.json()) as { text: string }).text;
}
