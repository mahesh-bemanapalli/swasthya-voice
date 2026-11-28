// Compare speech-recognition engines on real recordings saved by the gateway's opt-in capture
// (ASR_SAVE_AUDIO_DIR). Usage, from the repo root, with the app running:
//   node eval/compare-asr.mjs [captures-dir] [engine ...]
// Engines: "openai" (Whisper, OPENAI_ASR_MODEL) or any Gemini model name, e.g. gemini-3.5-flash-lite.
import fs from "node:fs";
import path from "node:path";

const dir = process.argv[2] ?? "eval/captures";
const engines = process.argv.slice(3).length ? process.argv.slice(3) : ["openai", "gemini-3.5-flash-lite", "gemini-3.5-transcribe"];
const gateway = process.env.GATEWAY_URL ?? "http://localhost:8080";

const clips = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".wav")).sort() : [];
if (!clips.length) {
  console.log(`No .wav files in ${dir}. Set ASR_SAVE_AUDIO_DIR and record in the app first.`);
  process.exit(0);
}

for (const clip of clips) {
  const audio = fs.readFileSync(path.join(dir, clip));
  console.log(`\n=== ${clip} (${(audio.length / 32000).toFixed(1)} s)`);
  for (const engine of engines) {
    const form = new FormData();
    form.append("audio", new Blob([audio], { type: "audio/wav" }), clip);
    // Pinning a provider/model disables the gateway's fallback, so each result is attributable.
    if (engine === "openai") form.append("provider", "openai");
    else (form.append("provider", "gemini"), form.append("model", engine));
    const t0 = Date.now();
    try {
      const out = await (await fetch(`${gateway}/api/asr`, { method: "POST", body: form, signal: AbortSignal.timeout(60000) })).json();
      const label = engine === "openai" ? `whisper (${out.model ?? "openai"})` : engine;
      console.log(`  ${label.padEnd(24)} ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${out.text ?? "ERROR " + out.error?.message}`);
    } catch (e) {
      console.log(`  ${engine.padEnd(24)} ERROR ${e.message}`);
    }
    // Whisper's free tier allows 3 requests per minute.
    if (engine === "openai") await new Promise((r) => setTimeout(r, 21000));
  }
}
