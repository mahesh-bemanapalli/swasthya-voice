import { useCallback, useEffect, useRef, useState } from "react";
import { Recorder } from "../components/Recorder";
import { Button, Card, Notice, Pill, Spinner, WhereBadge } from "../components/ui";
import { adaptProfile, classifyIntent, detectStyle, medicationLineTe, patientReply, type StyleObservation } from "../intelligence/social";
import { DEFAULT_PROFILE, type Consultation, type ConversationProfile, type UserProfile } from "../intelligence/types";
import { ApiError, synthesizeSpeech, transcribeAudio, type LlmMessage } from "../lib/api";
import { voiceMatchesText } from "../intelligence/voiceCheck";
import { logActivity, startActivity, type Where } from "../lib/activity";
import { playBlob, speakWithBrowser, stopSpeaking, teluguVoices } from "../lib/audio";
import type { Store } from "../lib/store";
import { PATIENT_SAMPLES } from "../samples";

interface Props {
  patient: UserProfile;
  store: Store;
  asrAvailable: boolean;
  ttsAvailable: boolean;
}

interface Turn {
  role: "user" | "model";
  text: string;
  where?: Where;
  urgent?: boolean;
  guarded?: string;
}

const VOICES: { id: ConversationProfile["voice_preference"]; label: string }[] = [
  { id: "A", label: "A · Warm woman" },
  { id: "B", label: "B · Calm man" },
  { id: "C", label: "C · Mature, gentle" },
];

export function PatientMode({ patient, store, asrAvailable, ttsAvailable }: Props) {
  const [consultation, setConsultation] = useState<Consultation | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<ConversationProfile>(DEFAULT_PROFILE);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [typed, setTyped] = useState("");
  const [thinking, setThinking] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [lastObs, setLastObs] = useState<StyleObservation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [freeVoices, setFreeVoices] = useState<string[] | null>(null);
  const prevObs = useRef<StyleObservation | null>(null);

  useEffect(() => {
    teluguVoices().then((v) => setFreeVoices(v.map((x) => x.name)));
  }, []);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([store.verifiedConsultationsForPatient(patient.uid), store.getProfile(patient.uid)])
      .then(([cs, p]) => {
        setConsultation(cs[0] ?? null);
        if (p) setProfile({ ...DEFAULT_PROFILE, ...p });
        logActivity("Loaded authorised, verified records", store.kind === "local" ? "on-device" : "cloud", `${cs.length} record(s)`);
      })
      .catch((e) => setError(`Could not load your records: ${e instanceof Error ? e.message : e}`))
      .finally(() => setLoading(false));
    return stopSpeaking;
  }, [store, patient.uid]);

  useEffect(() => {
    // Block body on purpose: newer browsers return a Promise from scrollIntoView, which must not become the effect cleanup.
    void endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, thinking]);

  const speak = useCallback(
    async (text: string, p: ConversationProfile) => {
      setSpeaking(true);
      try {
        if (ttsAvailable && navigator.onLine) {
          for (let attempt = 1; attempt <= 2; attempt++) {
            const finish = startActivity(attempt === 1 ? "Voice generation" : "Voice generation (retry)", "cloud", "gateway TTS");
            let audio: Blob;
            let provider: string;
            try {
              const r = await synthesizeSpeech(text, p.voice_preference, p.speech_speed);
              finish("done", undefined, { provider: `${r.provider} · ${r.voice}` });
              audio = r.audio;
              provider = r.provider;
            } catch (e) {
              finish("error", e instanceof ApiError ? e.message : String(e));
              break;
            }
            // Generative TTS can say something other than the text; verify medical content before playing.
            if (provider === "gemini") {
              const check = startActivity("Voice safety check (audio → text)", "cloud", "gateway ASR");
              try {
                const heard = await transcribeAudio(audio);
                const v = voiceMatchesText(text, heard.text);
                if (!v.ok) {
                  check("error", `Not played: ${v.reason}`);
                  continue;
                }
                check("done", "audio matches the text");
              } catch (e) {
                check("error", `Could not verify — not played (${e instanceof Error ? e.message : String(e)})`);
                break;
              }
            }
            await playBlob(audio);
            return;
          }
        }
        const finish = startActivity("Voice (free browser voice)", "on-device", "speechSynthesis");
        const used = await speakWithBrowser(text, p.speech_speed === "slow", p.voice_preference);
        if (used) finish("done", undefined, { provider: used.name });
        else finish("skipped", "This browser has no Telugu voice — reply shown as text. Microsoft Edge includes free Telugu voices.");
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setSpeaking(false);
      }
    },
    [ttsAvailable],
  );

  const ask = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || thinking) return;
      setError(null);
      stopSpeaking();
      const history: LlmMessage[] = turns.map((t) => ({ role: t.role, text: t.text }));
      setTurns((t) => [...t, { role: "user", text }]);
      setThinking(true);

      const obs = detectStyle(text);
      setLastObs(obs);
      const nextProfile = adaptProfile(profile, obs, prevObs.current);
      prevObs.current = obs;
      setProfile(nextProfile);
      logActivity("Conversation style detection", "on-device", "Swasthya rules", "done", obs.signals.join("; "));

      const { intent, detail } = classifyIntent(text, consultation?.extraction.medication_mentions ?? []);
      logActivity("Intent & urgency check", "on-device", "Swasthya vocabulary", "done", `${intent}${detail ? ` (${detail})` : ""}`);

      const r = await patientReply({ text, intent, consultation, profile: nextProfile, patientName: patient.name, history, turn: turns.length });
      setTurns((t) => [...t, { role: "model", text: r.reply, where: r.where, urgent: intent === "urgent", guarded: r.guarded }]);
      setThinking(false);
      if (nextProfile.consent_to_remember) store.saveProfile(patient.uid, nextProfile).catch(() => {});
      void speak(r.reply, nextProfile);
    },
    [thinking, turns, profile, consultation, patient, store, speak],
  );

  const updatePref = (patch: Partial<ConversationProfile>) => {
    const p = { ...profile, ...patch };
    setProfile(p);
    if (p.consent_to_remember) store.saveProfile(patient.uid, p).catch(() => {});
    if (patch.consent_to_remember === false) store.saveProfile(patient.uid, { ...DEFAULT_PROFILE, consent_to_remember: false }).catch(() => {});
  };

  const meds = consultation?.extraction.medication_mentions ?? [];
  const instructionsTe = meds.map(medicationLineTe);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-4">
        <Card
          title="మీ డాక్టర్ గారి సూచనలు · Doctor-verified instructions"
          actions={
            instructionsTe.length > 0 && (
              <Button variant="secondary" onClick={() => speak(`మీ డాక్టర్ గారు చెప్పిన ప్రకారం. ${instructionsTe.join(" ")}`, profile)} disabled={speaking}>
                🔊 వినండి
              </Button>
            )
          }
        >
          {loading ? (
            <Spinner />
          ) : !consultation ? (
            <Notice tone="stone">
              <span className="te">ఇంకా డాక్టర్ గారు చెక్ చేసిన సూచనలు లేవు.</span> No verified record yet — a doctor must approve a consultation in Doctor mode first.
            </Notice>
          ) : (
            <div className="space-y-2">
              <ol className="te space-y-1.5 text-lg text-stone-900">
                {instructionsTe.map((l, i) => (
                  <li key={i} className="rounded-xl bg-teal-50/60 px-3 py-2">
                    {l}
                  </li>
                ))}
                {consultation.extraction.advice.map((a, i) => (
                  <li key={`a${i}`} className="rounded-xl bg-stone-50 px-3 py-2 text-base">
                    {a}
                  </li>
                ))}
              </ol>
              <p className="text-xs text-stone-500">
                Verified by {consultation.doctorName} · {new Date(consultation.verifiedAt ?? consultation.createdAt).toLocaleDateString()}
              </p>
            </div>
          )}
        </Card>

        <Card title="స్వాస్థ్యతో మాట్లాడండి · Talk to Swasthya">
          <div className="max-h-[440px] space-y-3 overflow-y-auto pr-1">
            {turns.length === 0 && (
              <p className="te text-stone-600">
                నమస్తే {patient.name.split(" ")[0]} గారు. నేను స్వాస్థ్య, మీ AI ఆరోగ్య సహాయకురాలిని. మీ మందుల గురించి ఏదైనా నెమ్మదిగా అడగండి.
              </p>
            )}
            {turns.map((t, i) => (
              <div key={i} className={`flex ${t.role === "user" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`te max-w-[85%] rounded-2xl px-4 py-2.5 text-[17px] ${
                    t.role === "user" ? "rounded-br-sm bg-teal-700 text-white" : t.urgent ? "rounded-bl-sm border border-rose-300 bg-rose-50 text-rose-950" : "rounded-bl-sm bg-stone-100 text-stone-900"
                  }`}
                >
                  {t.text}
                  {t.role === "model" && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {t.where && <WhereBadge where={t.where} />}
                      {t.urgent && <Pill tone="rose">Urgent — escalated</Pill>}
                      {t.guarded && <Pill tone="amber">Safety guard used</Pill>}
                      <button className="text-xs text-stone-500 hover:text-teal-700" onClick={() => speak(t.text, profile)}>
                        🔊 మళ్ళీ వినండి
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {thinking && (
              <div className="flex items-center gap-2 text-sm text-stone-500">
                <Spinner /> ఆలోచిస్తున్నాను…
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="mt-4 grid gap-4 border-t border-stone-100 pt-4 sm:grid-cols-[auto_1fr] sm:items-center">
            <Recorder asrAvailable={asrAvailable} size="lg" onTranscript={ask} label="నొక్కి మాట్లాడండి" disabled={thinking} />
            <div className="space-y-2">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void ask(typed);
                  setTyped("");
                }}
              >
                <input
                  className="te flex-1 rounded-xl border border-stone-300 px-3 py-2 text-base focus:border-teal-600 focus:outline-none"
                  placeholder="ఇక్కడ టైప్ చేయండి…"
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                />
                <Button type="submit" disabled={!typed.trim() || thinking}>
                  అడగండి
                </Button>
              </form>
              <div className="flex flex-wrap gap-1.5">
                {PATIENT_SAMPLES.map((s) => (
                  <button key={s.label} className="te rounded-full bg-stone-100 px-2.5 py-0.5 text-xs text-stone-700 hover:bg-teal-50" onClick={() => void ask(s.text)} disabled={thinking}>
                    {s.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          {error && <div className="mt-3"><Notice tone="rose">{error}</Notice></div>}
        </Card>
      </div>

      <div className="space-y-4">
        <Card title="How I talk with you">
          <div className="space-y-3 text-sm">
            <div>
              <div className="mb-1 text-xs text-stone-500">Voice</div>
              <div className="flex flex-col gap-1">
                {VOICES.map((v) => (
                  <label key={v.id} className="flex items-center gap-2">
                    <input type="radio" name="voice" checked={profile.voice_preference === v.id} onChange={() => updatePref({ voice_preference: v.id })} />
                    {v.label}
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-stone-500">
                {freeVoices === null
                  ? "Checking free browser voices…"
                  : freeVoices.length
                    ? `Free fallback voice${freeVoices.length > 1 ? "s" : ""} in this browser: ${freeVoices.map((n) => n.replace(/^Microsoft /, "").replace(/ - .*$/, "")).join(", ")}`
                    : "No free Telugu voice in this browser. Open the app in Microsoft Edge for free Telugu voices."}
              </p>
            </div>
            <div>
              <div className="mb-1 text-xs text-stone-500">Speaking pace</div>
              <div className="flex gap-3">
                {(["slow", "normal"] as const).map((s) => (
                  <label key={s} className="flex items-center gap-1.5">
                    <input type="radio" name="speed" checked={profile.speech_speed === s} onChange={() => updatePref({ speech_speed: s })} />
                    {s === "slow" ? "నెమ్మదిగా (slow)" : "Normal"}
                  </label>
                ))}
              </div>
            </div>
            <div>
              <div className="mb-1 text-xs text-stone-500">Reply length</div>
              <div className="flex gap-3">
                {(["short", "medium"] as const).map((s) => (
                  <label key={s} className="flex items-center gap-1.5">
                    <input type="radio" name="len" checked={profile.response_length === s} onChange={() => updatePref({ response_length: s })} />
                    {s === "short" ? "Short" : "More detail"}
                  </label>
                ))}
              </div>
            </div>
            <label className="flex items-start gap-2 rounded-xl bg-stone-50 p-2">
              <input type="checkbox" className="mt-1" checked={profile.consent_to_remember} onChange={(e) => updatePref({ consent_to_remember: e.target.checked })} />
              <span>
                Remember how I like to talk next time
                <span className="block text-xs text-stone-500">Stores only communication preferences — never your health details. Untick to forget.</span>
              </span>
            </label>
          </div>
        </Card>

        <Card title="Adapting to you">
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-xs">
            <dt className="text-stone-500">Language mix</dt>
            <dd>{profile.language_mix}</dd>
            <dt className="text-stone-500">Dialect</dt>
            <dd>{profile.dialect}</dd>
            <dt className="text-stone-500">Formality</dt>
            <dd>{profile.formality}</dd>
            <dt className="text-stone-500">Style</dt>
            <dd>{profile.conversation_style}</dd>
            <dt className="text-stone-500">Turns observed</dt>
            <dd>{profile.observations}</dd>
          </dl>
          {lastObs && <p className="te mt-2 text-xs text-stone-500">Last turn: {lastObs.signals.join(" · ")}</p>}
          <p className="mt-2 text-[11px] text-stone-400">Changes apply only after the same style is seen twice in a row.</p>
        </Card>

        <Notice tone="stone">
          <span className="te">స్వాస్థ్య ఒక AI సహాయకురాలు, డాక్టర్ కాదు.</span> It only explains instructions your doctor has verified. In an emergency call 108.
        </Notice>
      </div>
    </div>
  );
}
