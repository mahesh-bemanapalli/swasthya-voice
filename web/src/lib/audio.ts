import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Convert any browser recording (webm/opus, mp4/aac...) to 16 kHz mono WAV.
 * WAV is accepted by every ASR provider we evaluate, so the provider stays interchangeable.
 */
export async function toWav16k(blob: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const targetRate = 16000;
    const length = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offline = new OfflineAudioContext(1, length, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    return encodeWav(rendered.getChannelData(0), targetRate);
  } finally {
    void ctx.close();
  }
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const str = (o: number, s: string) => [...s].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (const s of samples) {
    const c = Math.max(-1, Math.min(1, s));
    v.setInt16(o, c < 0 ? c * 0x8000 : c * 0x7fff, true);
    o += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export type RecorderState = "idle" | "requesting" | "recording" | "processing";

/** MediaRecorder wrapper with a live input level for the UI. */
export function useRecorder(onAudio: (wav: Blob, seconds: number) => void | Promise<void>) {
  const [state, setState] = useState<RecorderState>("idle");
  const [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const raf = useRef<number>(0);
  const started = useRef(0);
  const stream = useRef<MediaStream | null>(null);
  const meterCtx = useRef<AudioContext | null>(null);

  const cleanup = useCallback(() => {
    cancelAnimationFrame(raf.current);
    void meterCtx.current?.close();
    meterCtx.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setLevel(0);
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser cannot record audio. Please type instead, or use Chrome / Edge.");
      return;
    }
    setState("requesting");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
      stream.current = s;
      const chunks: BlobPart[] = [];
      const mr = new MediaRecorder(s);
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = async () => {
        const secs = (Date.now() - started.current) / 1000;
        cleanup();
        setState("processing");
        try {
          const raw = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
          if (secs < 0.6 || raw.size < 1000) throw new Error("The recording was too short. Hold the button and speak, then tap again to stop.");
          await onAudio(await toWav16k(raw), secs);
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e));
        } finally {
          setState("idle");
        }
      };
      // live level meter
      const ctx = new AudioContext();
      meterCtx.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      ctx.createMediaStreamSource(s).connect(analyser);
      const data = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (const d of data) sum += ((d - 128) / 128) ** 2;
        setLevel(Math.min(1, Math.sqrt(sum / data.length) * 4));
        setSeconds(Math.floor((Date.now() - started.current) / 1000));
        raf.current = requestAnimationFrame(tick);
      };
      started.current = Date.now();
      mr.start();
      rec.current = mr;
      setState("recording");
      tick();
    } catch (e) {
      cleanup();
      setState("idle");
      const name = e instanceof DOMException ? e.name : "";
      setError(
        name === "NotAllowedError"
          ? "Microphone permission was denied. Allow the microphone in the browser address bar, or type instead."
          : name === "NotFoundError"
            ? "No microphone found. Connect one, or type instead."
            : `Could not start recording: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }, [cleanup, onAudio]);

  const stop = useCallback(() => {
    if (rec.current?.state === "recording") rec.current.stop();
  }, []);

  return { state, level, seconds, error, start, stop, setError };
}

/** Play audio from the gateway; fall back to the browser's Telugu voice if available. */
let current: HTMLAudioElement | null = null;
export function stopSpeaking() {
  current?.pause();
  current = null;
  window.speechSynthesis?.cancel();
}

export function playBlob(blob: Blob): Promise<void> {
  stopSpeaking();
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const a = new Audio(url);
    current = a;
    a.onended = () => {
      URL.revokeObjectURL(url);
      resolve();
    };
    a.onerror = () => reject(new Error("Could not play the audio."));
    a.play().catch(reject);
  });
}

// ---------- Free browser voice (no key, no quota) ----------
// Microsoft Edge ships online "Natural" Telugu voices (e.g. "Microsoft Shruti Online (Natural) - Telugu (India)",
// "Microsoft Mohan Online (Natural)"). Other browsers may have a basic Telugu voice or none.

const MALE_HINTS = /mohan|male|ravi|kumar/i;
const FEMALE_HINTS = /shruti|female|swara|heera/i;

/** Voices load asynchronously (especially Edge's online voices); wait briefly for them. */
export function loadVoices(timeoutMs = 1500): Promise<SpeechSynthesisVoice[]> {
  const synth = window.speechSynthesis;
  if (!synth) return Promise.resolve([]);
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(synth.getVoices());
    synth.addEventListener("voiceschanged", done, { once: true });
    setTimeout(done, timeoutMs);
  });
}

export async function teluguVoices(): Promise<SpeechSynthesisVoice[]> {
  return (await loadVoices()).filter((v) => v.lang.toLowerCase().startsWith("te"));
}

/** Best Telugu voice for a persona: natural/online voices first, then matching gender (A, C female; B male). */
export async function browserTeluguVoice(persona: "A" | "B" | "C" = "A"): Promise<SpeechSynthesisVoice | undefined> {
  const wantMale = persona === "B";
  const score = (v: SpeechSynthesisVoice) =>
    (/natural|online|neural/i.test(v.name) ? 4 : 0) + ((wantMale ? MALE_HINTS : FEMALE_HINTS).test(v.name) ? 2 : 0) + (v.localService ? 0 : 1);
  return (await teluguVoices()).sort((a, b) => score(b) - score(a))[0];
}

/** Speak with the browser's own Telugu voice. Resolves with the voice used (or undefined if none) after speech ends. */
export async function speakWithBrowser(text: string, slow: boolean, persona: "A" | "B" | "C" = "A"): Promise<SpeechSynthesisVoice | undefined> {
  const voice = await browserTeluguVoice(persona);
  if (!voice) return undefined;
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = slow ? 0.85 : 1;
  await new Promise<void>((resolve) => {
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
  return voice;
}
