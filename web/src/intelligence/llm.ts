import { initializeApp } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, type AI } from "firebase/ai";
import { gatewayLlm, type AppConfig } from "../lib/api";
import { buildPrompt, type LlmRequest } from "../../../shared/prompts";
import { startActivity, type Where } from "../lib/activity";

/**
 * Model routing for the Medical and Social intelligence layers.
 *   1. Firebase AI Logic (Gemini) — the hackathon's preferred integration; supports hybrid on-device inference.
 *   2. Swasthya gateway /api/llm (Gemini API key kept server-side) — fallback when Firebase isn't configured.
 *   3. Neither — callers fall back to the deterministic on-device logic.
 */
let ai: AI | null = null;
let aiModel = "gemini-3.5-flash-lite";
let gatewayLlmAvailable = false;

export function initLlm(cfg: AppConfig) {
  gatewayLlmAvailable = cfg.health.llm.gateway;
  if (cfg.aiLogic && !ai) {
    try {
      const app = initializeApp(cfg.aiLogic.config, "swasthya-ai-logic");
      ai = getAI(app, { backend: new GoogleAIBackend() });
      aiModel = cfg.aiLogic.model;
    } catch (e) {
      console.warn("Firebase AI Logic init failed; using gateway", e);
      ai = null;
    }
  }
}

export const cloudModelConfigured = () => Boolean(ai) || gatewayLlmAvailable;
export const cloudModelReady = () => cloudModelConfigured() && navigator.onLine;
export const llmProviderName = () => (ai ? "Gemini · Firebase AI Logic" : gatewayLlmAvailable ? "Gemini · Swasthya gateway" : "none");

/** Chrome built-in AI (Gemini Nano) — what Firebase AI Logic uses for on-device inference on the web. */
export async function onDeviceModelAvailable(): Promise<boolean> {
  const LM = (globalThis as { LanguageModel?: { availability?: () => Promise<string> } }).LanguageModel;
  if (!LM?.availability) return false;
  try {
    return (await LM.availability()) === "available";
  } catch {
    return false;
  }
}

export class NoModelError extends Error {
  constructor() {
    super("No cloud model is configured (set GEMINI_API_KEY or enable Firebase AI Logic).");
  }
}

export interface GenerateOptions {
  /** Label shown in the "How this was processed" panel. */
  task: string;
  /** A fixed task + plain data. Prompts are built from shared/prompts.ts (by the gateway, or here for Firebase). */
  request: LlmRequest;
  /** Light, low-risk tasks may run on-device when the browser supports it. Medical tasks never do. */
  preferOnDevice?: boolean;
}

export interface GenerateResult {
  text: string;
  where: Where;
  provider: string;
}

export async function generate(o: GenerateOptions): Promise<GenerateResult> {
  if (!navigator.onLine && !(o.preferOnDevice && ai && (await onDeviceModelAvailable()))) {
    startActivity(o.task, "offline", "skipped")("skipped", "Device is offline");
    throw new Error("You are offline — cloud understanding is unavailable right now.");
  }
  if (ai) return viaFirebase(o);
  if (gatewayLlmAvailable) return viaGateway(o);
  throw new NoModelError();
}

async function viaFirebase(o: GenerateOptions): Promise<GenerateResult> {
  const p = buildPrompt(o.request);
  const generationConfig = { temperature: p.temperature, ...(p.json ? { responseMimeType: "application/json" } : {}) };
  const model = o.preferOnDevice
    ? // On-device (Gemini Nano) has no system role in every browser, so the instruction is folded into the prompt.
      getGenerativeModel(ai!, { mode: InferenceMode.PREFER_ON_DEVICE, inCloudParams: { model: aiModel, generationConfig } })
    : getGenerativeModel(ai!, { model: aiModel, systemInstruction: p.system, generationConfig });
  const contents = p.messages.map((m, i) => ({
    role: m.role,
    parts: [{ type: "text" as const, text: o.preferOnDevice && i === 0 ? `${p.system}\n\n${m.text}` : m.text }],
  }));
  const finish = startActivity(o.task, o.preferOnDevice ? "on-device" : "cloud", "Firebase AI Logic");
  try {
    const res = await model.generateContent({ contents });
    const where: Where = res.response.inferenceSource === "on_device" ? "on-device" : "cloud";
    finish("done", undefined, { where, provider: where === "on-device" ? "Gemini Nano · Firebase AI Logic hybrid" : `${aiModel} · Firebase AI Logic` });
    return { text: res.response.text(), where, provider: "Firebase AI Logic" };
  } catch (e) {
    finish("error", e instanceof Error ? e.message : String(e));
    throw e;
  }
}

async function viaGateway(o: GenerateOptions): Promise<GenerateResult> {
  const finish = startActivity(o.task, "cloud", "Gemini · gateway");
  try {
    const text = await gatewayLlm(o.request);
    finish("done");
    return { text, where: "cloud", provider: "Gemini · gateway" };
  } catch (e) {
    finish("error", e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** Models sometimes wrap JSON in markdown fences; strip them before parsing. */
export function parseJson<T>(text: string): T {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = cleaned.search(/[[{]/);
  return JSON.parse(start > 0 ? cleaned.slice(start) : cleaned) as T;
}
