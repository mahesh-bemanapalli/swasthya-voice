import { config } from "../config.js";
import { GatewayError, upstreamError } from "../errors.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; inlineData?: { mimeType: string; data: string } }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}

export async function geminiGenerate(model: string, body: unknown, timeoutMs = 20_000): Promise<GeminiResponse> {
  let res: Response;
  try {
    res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": config.keys.gemini },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timedOut = e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");
    const err = new GatewayError(504, "UPSTREAM_TIMEOUT", timedOut ? `Gemini (${model}) did not answer within ${timeoutMs / 1000}s.` : `Could not reach Gemini: ${String(e)}`);
    err.upstreamStatus = 504;
    throw err;
  }
  if (!res.ok) throw await upstreamError("Gemini", res);
  return (await res.json()) as GeminiResponse;
}

/** Statuses where another model may succeed: retired/unknown model, rate limit, overload, server error. */
const RETRYABLE = new Set([404, 429, 500, 503, 504]);

/**
 * Try the preferred model, then each fallback, so a busy or retired model doesn't break the demo.
 * Returns the response and the model that actually answered.
 */
export async function geminiGenerateWithFallback(models: string[], body: unknown, timeoutMs?: number): Promise<{ response: GeminiResponse; model: string }> {
  let last: unknown;
  for (const model of [...new Set(models.filter(Boolean))]) {
    try {
      return { response: await geminiGenerate(model, body, timeoutMs), model };
    } catch (e) {
      last = e;
      if (!(e instanceof GatewayError) || !RETRYABLE.has(e.upstreamStatus ?? 0)) throw e;
      console.warn(`[gateway] ${model} unavailable (HTTP ${e.upstreamStatus}), trying next model`);
    }
  }
  if (last instanceof GatewayError && (last.upstreamStatus === 503 || last.upstreamStatus === 504)) {
    throw new GatewayError(503, "MODEL_BUSY", "All configured Gemini models are busy right now. Please try again in a minute.");
  }
  throw last;
}

export function firstText(r: GeminiResponse): string {
  return (r.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("");
}
