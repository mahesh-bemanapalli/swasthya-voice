import { useSyncExternalStore } from "react";

/** Which speech-recognition engine actually answered the most recent recording (not just the configured one). */
export interface LastHearing {
  provider: string;
  model: string;
  fallbackFrom?: string;
}

let last: LastHearing | null = null;
const listeners = new Set<() => void>();

export function recordHearing(h: LastHearing) {
  last = h;
  listeners.forEach((l) => l());
}

export function useLastHearing(): LastHearing | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => last,
  );
}

export const engineName = (provider: string | null | undefined) =>
  provider === "openai" ? "Whisper" : provider === "gemini" ? "Gemini" : provider === "google" ? "Google" : "off";
