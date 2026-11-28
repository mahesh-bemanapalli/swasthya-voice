import { config, type TtsProviderId } from "../config.js";
import { GatewayError, upstreamError } from "../errors.js";
import { geminiGenerateWithFallback } from "./gemini.js";

export type VoiceId = "A" | "B" | "C";
export type Speed = "slow" | "normal";

export interface TtsResult {
  audio: Buffer;
  mimeType: string;
  provider: TtsProviderId;
  voice: string;
}

/**
 * Short style cue in Google's documented "Say <style>: <text>" form.
 * In testing, longer persona/scene instructions (including spec §7.4's "have a genuine conversation,
 * not reading a script") made Gemini TTS act out a scene and speak DIFFERENT medicines and timings.
 * The short cue read the text faithfully. The browser also verifies the audio before playing it.
 */
function stylePrefix(voice: VoiceId, speed: Speed): string {
  const tone = { A: "warm, gentle", B: "calm, reassuring", C: "clear, gentle" }[voice];
  return `Say in a ${tone}${speed === "slow" ? ", slightly slow" : ""} voice:`;
}

export async function synthesize(provider: TtsProviderId, text: string, voice: VoiceId, speed: Speed): Promise<TtsResult> {
  if (provider === "google") return synthesizeGoogle(text, voice, speed);
  return synthesizeGemini(text, voice, speed);
}

async function synthesizeGemini(text: string, voice: VoiceId, speed: Speed): Promise<TtsResult> {
  const voiceName = config.tts.geminiVoices[voice];
  const { response: r } = await geminiGenerateWithFallback([config.tts.geminiModel, ...config.tts.geminiFallbacks], {
    contents: [{ role: "user", parts: [{ text: `${stylePrefix(voice, speed)} ${text}` }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
    },
  }, 60_000);
  const inline = r.candidates?.[0]?.content?.parts?.find((p) => p.inlineData)?.inlineData;
  if (!inline?.data) throw new GatewayError(502, "TTS_EMPTY", "Gemini TTS returned no audio.");
  const pcm = Buffer.from(inline.data, "base64");
  const rate = Number(/rate=(\d+)/.exec(inline.mimeType)?.[1] ?? 24000);
  return { audio: pcmToWav(pcm, rate), mimeType: "audio/wav", provider: "gemini", voice: voiceName };
}

async function synthesizeGoogle(text: string, voice: VoiceId, speed: Speed): Promise<TtsResult> {
  const name = config.tts.googleVoices[voice];
  const res = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": config.keys.googleTts },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: "te-IN", name },
      audioConfig: { audioEncoding: "MP3", speakingRate: speed === "slow" ? 0.85 : 1.0 },
    }),
  });
  if (!res.ok) throw await upstreamError("Google Cloud TTS", res);
  const data = (await res.json()) as { audioContent?: string };
  if (!data.audioContent) throw new GatewayError(502, "TTS_EMPTY", "Google TTS returned no audio.");
  return { audio: Buffer.from(data.audioContent, "base64"), mimeType: "audio/mpeg", provider: "google", voice: name };
}

/** Gemini TTS returns raw 16-bit mono PCM; browsers need a WAV header to play it. */
function pcmToWav(pcm: Buffer, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
