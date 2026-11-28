import { useCallback, useState } from "react";
import { ApiError, transcribeAudio } from "../lib/api";
import { startActivity } from "../lib/activity";
import { useRecorder } from "../lib/audio";
import { recordHearing } from "../lib/hearing";
import { Notice, Spinner } from "./ui";

interface Props {
  asrAvailable: boolean;
  onTranscript: (text: string) => void;
  size?: "md" | "lg";
  label?: string;
  disabled?: boolean;
}

/** Hearing Intelligence entry point: record → 16 kHz WAV → gateway ASR. */
export function Recorder({ asrAvailable, onTranscript, size = "md", label = "Tap to speak", disabled }: Props) {
  const [busy, setBusy] = useState(false);
  const handleAudio = useCallback(
    async (wav: Blob) => {
      setBusy(true);
      const finish = startActivity("Speech recognition", "cloud", "gateway ASR");
      try {
        const r = await transcribeAudio(wav);
        finish("done", r.fallbackFrom ? `${r.fallbackFrom} unavailable → used ${r.provider}` : `${(wav.size / 1024).toFixed(0)} KB audio`, {
          provider: `${r.provider === "openai" ? "Whisper" : r.provider} · ${r.model}`,
        });
        recordHearing({ provider: r.provider, model: r.model, fallbackFrom: r.fallbackFrom });
        if (!r.text) throw new Error("No speech was recognised. Please try again a little closer to the microphone.");
        onTranscript(r.text);
      } catch (e) {
        finish("error", e instanceof Error ? e.message : String(e));
        throw e instanceof ApiError ? new Error(e.message) : e;
      } finally {
        setBusy(false);
      }
    },
    [onTranscript],
  );
  const rec = useRecorder(handleAudio);
  const recording = rec.state === "recording";
  const working = rec.state === "processing" || rec.state === "requesting" || busy;
  const dim = size === "lg" ? "h-28 w-28" : "h-16 w-16";

  if (!asrAvailable) {
    return <Notice tone="stone">Speech recognition isn't configured yet (no ASR key in .env). Type below or use a sample phrase.</Notice>;
  }

  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        disabled={disabled || working}
        onClick={recording ? rec.stop : rec.start}
        aria-label={recording ? "Stop recording" : label}
        className={`relative flex ${dim} items-center justify-center rounded-full text-white shadow-lg transition ${
          recording ? "recording-ring bg-rose-600" : "bg-teal-700 hover:bg-teal-800"
        } disabled:bg-stone-300`}
        style={recording ? { transform: `scale(${1 + rec.level * 0.12})` } : undefined}
      >
        {working ? (
          <Spinner />
        ) : recording ? (
          <span className="h-6 w-6 rounded-sm bg-white" />
        ) : (
          <svg viewBox="0 0 24 24" className={size === "lg" ? "h-12 w-12" : "h-7 w-7"} fill="currentColor" aria-hidden>
            <path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
          </svg>
        )}
      </button>
      <div className="text-sm text-stone-600">
        {recording ? `Listening… ${rec.seconds}s — tap to stop` : working ? "Understanding…" : label}
      </div>
      {rec.error && <Notice tone="rose">{rec.error}</Notice>}
    </div>
  );
}
