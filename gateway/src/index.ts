import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import multer from "multer";
import { availableAsr, availableTts, config, pickProvider } from "./config.js";
import { GatewayError, notConfigured } from "./errors.js";
import { transcribe } from "./providers/asr.js";
import { synthesize, type Speed, type VoiceId } from "./providers/tts.js";
import { firstText, geminiGenerateWithFallback } from "./providers/gemini.js";

const app = express();
app.disable("x-powered-by");
app.use(cors({ origin: [/^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/] }));
app.use(express.json({ limit: "1mb" }));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

// --- tiny per-IP rate limit so a public demo link cannot burn through provider quota ---
const hits = new Map<string, { n: number; reset: number }>();
function rateLimit(req: Request, _res: Response, next: NextFunction) {
  const key = req.ip ?? "unknown";
  const now = Date.now();
  const h = hits.get(key);
  if (!h || h.reset < now) hits.set(key, { n: 1, reset: now + 60_000 });
  else if (++h.n > 60) return next(new GatewayError(429, "RATE_LIMITED", "Too many requests. Please wait a minute."));
  next();
}
app.use("/api", rateLimit);

const asyncRoute =
  (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

function healthReport() {
  const asr = availableAsr();
  const tts = availableTts();
  const missing: string[] = [];
  if (!asr.length) missing.push("Speech recognition: set OPENAI_API_KEY (Whisper) or GEMINI_API_KEY in .env. Until then, type or use sample phrases.");
  if (!tts.length) missing.push("Voice: set GEMINI_API_KEY (Gemini TTS) or GOOGLE_TTS_API_KEY in .env. Until then, the browser voice is used if it supports Telugu.");
  if (!config.keys.gemini && !config.firebase.aiLogicEnabled)
    missing.push("Medical understanding: set GEMINI_API_KEY or enable Firebase AI Logic. Until then, only the on-device vocabulary extractor runs.");
  return {
    ok: true,
    asr: { active: pickProvider(asr, config.asr.preferred), available: asr },
    tts: { active: pickProvider(tts, config.tts.preferred), available: tts },
    llm: { gateway: Boolean(config.keys.gemini), model: config.gemini.model },
    missing,
  };
}

app.get("/api/health", (_req, res) => {
  res.json(healthReport());
});

/** Public runtime config for the web app. Contains no secrets (Firebase web config is public by design). */
app.get("/api/config", (_req, res) => {
  const f = config.firebase;
  const realProject = Boolean(f.apiKey && f.projectId && f.appId);
  const realConfig = realProject ? { apiKey: f.apiKey, authDomain: f.authDomain || `${f.projectId}.firebaseapp.com`, projectId: f.projectId, appId: f.appId } : null;

  let storage: "firestore-emulator" | "firestore" | "local" = "local";
  if (f.useEmulators) storage = "firestore-emulator";
  else if (realProject && f.useRealFirestore) storage = "firestore";

  res.json({
    storage,
    firebase:
      storage === "firestore-emulator"
        ? { apiKey: "demo-api-key", authDomain: "demo-swasthya.firebaseapp.com", projectId: "demo-swasthya", appId: "demo-app" }
        : storage === "firestore"
          ? realConfig
          : null,
    emulators: storage === "firestore-emulator" ? { host: f.emulatorHost, firestorePort: f.firestorePort, authPort: f.authPort } : null,
    aiLogic: f.aiLogicEnabled && realConfig ? { config: realConfig, model: config.gemini.model } : null,
    health: healthReport(),
  });
});

app.post(
  "/api/asr",
  upload.single("audio"),
  asyncRoute(async (req, res) => {
    const file = req.file;
    if (!file?.buffer?.length) throw new GatewayError(400, "NO_AUDIO", "No audio received. Please record again.");
    const provider = pickProvider(availableAsr(), config.asr.preferred, String(req.body?.provider ?? ""));
    if (!provider) throw notConfigured("Speech recognition", "Set OPENAI_API_KEY or GEMINI_API_KEY in .env.");
    const started = Date.now();
    const language = typeof req.body?.language === "string" && /^[a-z]{2}$/.test(req.body.language) ? req.body.language : undefined;
    // Benchmarks may pin a Gemini model by name; anything else is ignored.
    const model = typeof req.body?.model === "string" && /^gemini-[\w.-]{1,60}$/.test(req.body.model) ? req.body.model : undefined;
    const result = await transcribe(provider, file.buffer, file.mimetype || "audio/wav", language, model);
    const ms = Date.now() - started;
    if (config.asr.saveAudioDir && !model) {
      // Opt-in test capture (ASR_SAVE_AUDIO_DIR). Saved locally only, for benchmarking recognisers on real voices.
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      try {
        fs.mkdirSync(config.asr.saveAudioDir, { recursive: true });
        fs.writeFileSync(path.join(config.asr.saveAudioDir, `${stamp}.wav`), file.buffer);
        fs.writeFileSync(path.join(config.asr.saveAudioDir, `${stamp}.txt`), `${result.provider}/${result.model} (${ms} ms)\n${result.text}\n`);
      } catch (e) {
        console.warn("[gateway] could not save test audio:", e instanceof Error ? e.message : e);
      }
    }
    res.json({ ...result, ms });
  }),
);

app.post(
  "/api/tts",
  asyncRoute(async (req, res) => {
    const text = String(req.body?.text ?? "").trim();
    if (!text) throw new GatewayError(400, "NO_TEXT", "Nothing to speak.");
    if (text.length > 1500) throw new GatewayError(400, "TEXT_TOO_LONG", "Reply is too long to speak in one go.");
    const voice: VoiceId = ["A", "B", "C"].includes(req.body?.voice) ? req.body.voice : "A";
    const speed: Speed = req.body?.speed === "normal" ? "normal" : "slow";
    const provider = pickProvider(availableTts(), config.tts.preferred, String(req.body?.provider ?? ""));
    if (!provider) throw notConfigured("Voice generation", "Set GEMINI_API_KEY or GOOGLE_TTS_API_KEY in .env.");
    const started = Date.now();
    const out = await synthesize(provider, text, voice, speed);
    res.setHeader("Content-Type", out.mimeType);
    res.setHeader("X-Provider", out.provider);
    res.setHeader("X-Voice", out.voice);
    res.setHeader("X-Elapsed-Ms", String(Date.now() - started));
    res.send(out.audio);
  }),
);

/** Cloud Gemini fallback used when Firebase AI Logic is not configured. Model is fixed server-side. */
app.post(
  "/api/llm",
  asyncRoute(async (req, res) => {
    if (!config.keys.gemini) throw notConfigured("Gemini", "Set GEMINI_API_KEY in .env or enable Firebase AI Logic.");
    const system = String(req.body?.system ?? "").slice(0, 20_000);
    const messages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-20) : [];
    if (!messages.length) throw new GatewayError(400, "NO_MESSAGES", "No prompt supplied.");
    const contents = messages.map((m: { role?: string; text?: string }) => ({
      role: m.role === "model" ? "model" : "user",
      parts: [{ text: String(m.text ?? "").slice(0, 20_000) }],
    }));
    const started = Date.now();
    const { response: r, model } = await geminiGenerateWithFallback([config.gemini.model, ...config.gemini.fallbacks], {
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents,
      generationConfig: {
        temperature: typeof req.body?.temperature === "number" ? Math.min(Math.max(req.body.temperature, 0), 1) : 0.2,
        ...(req.body?.json ? { responseMimeType: "application/json" } : {}),
      },
    });
    res.json({ text: firstText(r), model, ms: Date.now() - started });
  }),
);

app.use("/api", (_req, _res, next) => next(new GatewayError(404, "NOT_FOUND", "Unknown API route.")));

// --- serve the built web app (Docker / production) ---
if (fs.existsSync(path.join(config.webDist, "index.html"))) {
  app.use(express.static(config.webDist, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(config.webDist, "index.html")));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof GatewayError) {
    if (err.detail) console.warn(`[gateway] ${err.code}: ${err.message} :: ${err.detail}`);
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  const bodyErr = err as { type?: string; status?: number };
  if (bodyErr?.type === "entity.parse.failed" || bodyErr?.type === "entity.too.large") {
    res.status(bodyErr.status ?? 400).json({ error: { code: "BAD_REQUEST", message: bodyErr.type === "entity.too.large" ? "Request is too large." : "Request body is not valid JSON." } });
    return;
  }
  if (err instanceof multer.MulterError) {
    res.status(400).json({ error: { code: "UPLOAD_ERROR", message: `Audio upload problem: ${err.message}` } });
    return;
  }
  console.error("[gateway] unexpected error", err);
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong in the gateway." } });
});

app.listen(config.port, () => {
  const h = healthReport();
  console.log(`[gateway] Swasthya Voice gateway on http://localhost:${config.port}`);
  console.log(`[gateway] ASR: ${h.asr.active ?? "none"} | TTS: ${h.tts.active ?? "none"} | Gemini: ${h.llm.gateway ? "yes" : "no"}`);
  for (const m of h.missing) console.log(`[gateway] missing config -> ${m}`);
});
