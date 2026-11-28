/**
 * Swasthya Voice evaluation (spec §15).
 *   npm run eval              (from /web) — on-device extraction & negation accuracy on eval/sentences.json
 *   npm run eval -- --asr     also benchmark ASR providers on eval/audio/<id>.wav via the running gateway
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractLocally } from "../web/src/intelligence/localExtract";

interface Sentence {
  id: string;
  speaker: "doctor" | "patient";
  text: string;
  expect: string[];
  negated: string[];
  medications?: { concept: string; strength: string }[];
  durations?: Record<string, string>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const { sentences } = JSON.parse(fs.readFileSync(path.join(here, "sentences.json"), "utf8")) as { sentences: Sentence[] };

// ---------- extraction ----------
let tp = 0, fn = 0, negOk = 0, negTotal = 0, medOk = 0, medTotal = 0, durOk = 0, durTotal = 0, falseNeg = 0;
const failures: string[] = [];
for (const s of sentences) {
  const x = extractLocally(s.text, s.speaker);
  const found = new Map<string, boolean>();
  for (const f of [...x.symptoms, ...x.patient_reported_conditions, ...x.allergies]) found.set(f.concept, f.negated);
  for (const m of x.medication_mentions) found.set(m.name.toLowerCase(), false);
  const medConcept = (c: string) => x.medication_mentions.find((m) => m.name.toLowerCase().startsWith(c.slice(0, 5)));

  for (const c of s.expect) {
    if (found.has(c) || medConcept(c)) tp++;
    else (fn++, failures.push(`${s.id}: missed "${c}"`));
  }
  for (const [c, neg] of found) {
    if (neg && !s.negated.includes(c)) (falseNeg++, failures.push(`${s.id}: "${c}" wrongly marked negated`));
  }
  for (const c of s.negated) {
    negTotal++;
    if (found.get(c) === true) negOk++;
    else failures.push(`${s.id}: negation of "${c}" not preserved`);
  }
  for (const m of s.medications ?? []) {
    medTotal++;
    const got = medConcept(m.concept);
    if (got?.strength?.replace(/\s/g, "") === m.strength.replace(/\s/g, "")) medOk++;
    else failures.push(`${s.id}: ${m.concept} strength expected "${m.strength}", got "${got?.strength ?? "-"}"`);
  }
  for (const [c, d] of Object.entries(s.durations ?? {})) {
    durTotal++;
    const got = x.symptoms.find((f) => f.concept === c)?.duration;
    if (got === d) durOk++;
    else failures.push(`${s.id}: duration of ${c} expected "${d}", got "${got ?? "-"}"`);
  }
}
const pct = (a: number, b: number) => (b ? `${((100 * a) / b).toFixed(0)}% (${a}/${b})` : "n/a");
console.log("\n=== On-device extraction (vocabulary matcher) ===");
console.log(`Concept recall        ${pct(tp, tp + fn)}`);
console.log(`Negation preserved    ${pct(negOk, negTotal)}`);
console.log(`False negations       ${falseNeg}`);
console.log(`Medication strength   ${pct(medOk, medTotal)}`);
console.log(`Duration              ${pct(durOk, durTotal)}`);
if (failures.length) console.log("\nIssues:\n  " + failures.join("\n  "));

// ---------- ASR benchmark ----------
function wer(ref: string, hyp: string): number {
  const norm = (t: string) => t.toLowerCase().replace(/[.,?!।]/g, " ").split(/\s+/).filter(Boolean);
  const r = norm(ref), h = norm(hyp);
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++)
    for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return r.length ? d[r.length][h.length] / r.length : 0;
}

if (process.argv.includes("--asr")) {
  const gateway = process.env.GATEWAY_URL ?? "http://localhost:8080";
  const health = (await (await fetch(`${gateway}/api/health`)).json()) as { asr: { available: string[] } };
  const audioDir = path.join(here, "audio");
  console.log(`\n=== ASR benchmark via ${gateway} — providers: ${health.asr.available.join(", ") || "none"} ===`);
  for (const provider of health.asr.available) {
    let total = 0, n = 0, negationKept = 0, negationCases = 0;
    for (const s of sentences) {
      const file = path.join(audioDir, `${s.id}.wav`);
      if (!fs.existsSync(file)) continue;
      const form = new FormData();
      form.append("audio", new Blob([fs.readFileSync(file)], { type: "audio/wav" }), `${s.id}.wav`);
      form.append("provider", provider);
      const res = await fetch(`${gateway}/api/asr`, { method: "POST", body: form });
      const out = (await res.json()) as { text?: string; error?: { message: string } };
      if (!out.text) {
        console.log(`  ${provider} ${s.id}: ERROR ${out.error?.message}`);
        continue;
      }
      const w = wer(s.text, out.text);
      total += w;
      n++;
      if (s.negated.length) {
        negationCases++;
        const x = extractLocally(out.text, s.speaker);
        if (s.negated.every((c) => x.symptoms.some((f) => f.concept === c && f.negated))) negationKept++;
      }
      console.log(`  ${provider} ${s.id}: WER ${(w * 100).toFixed(0)}%  →  ${out.text}`);
    }
    console.log(`  ${provider}: mean WER ${n ? ((100 * total) / n).toFixed(1) : "n/a"}% over ${n} clips; negation kept ${pct(negationKept, negationCases)}`);
  }
  if (!fs.existsSync(audioDir)) console.log("  (no eval/audio folder yet — record sentences as eval/audio/s01.wav, s02.wav, …)");
}
