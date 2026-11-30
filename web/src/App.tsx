import { useEffect, useState } from "react";
import { ProcessingPanel } from "./components/ProcessingPanel";
import { Button, Notice, Spinner } from "./components/ui";
import { cloudModelConfigured, initLlm, llmProviderName, onDeviceModelAvailable } from "./intelligence/llm";
import type { UserProfile } from "./intelligence/types";
import { fetchConfig, hasAccessCode, onAccessDenied, submitAccessCode, type AppConfig } from "./lib/api";
import { engineName, useLastHearing } from "./lib/hearing";
import { clearActivity, useOnline } from "./lib/activity";
import { DEMO_ACCOUNTS, type DemoAccount } from "./lib/demoAccounts";
import { createStore, type Store } from "./lib/store";
import { DoctorMode } from "./modes/DoctorMode";
import { PatientMode } from "./modes/PatientMode";

const STORAGE_LABEL: Record<AppConfig["storage"], string> = {
  "firestore-emulator": "Firestore (local emulator)",
  firestore: "Firestore",
  local: "This browser only",
};

export default function App() {
  const [cfg, setCfg] = useState<AppConfig | null>(null);
  const [store, setStore] = useState<Store | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nano, setNano] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const online = useOnline();
  const lastHearing = useLastHearing();
  const [needCode, setNeedCode] = useState(false);

  useEffect(() => onAccessDenied(() => setNeedCode(true)), []);

  useEffect(() => {
    (async () => {
      const c = await fetchConfig();
      initLlm(c);
      setCfg(c);
      if (c.accessRequired && !hasAccessCode()) setNeedCode(true);
      setStore(await createStore(c));
      setNano(await onDeviceModelAvailable());
    })().catch((e) => setError(String(e)));
  }, []);

  const signIn = async (a: DemoAccount) => {
    if (!store) return;
    setSigningIn(a.id);
    setError(null);
    try {
      clearActivity();
      setUser(await store.signIn(a));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(
        store.kind === "firestore-emulator" && /network|fetch|unavailable/i.test(msg)
          ? "Cannot reach the Firebase emulator. Is `docker compose up` running? (" + msg + ")"
          : `Sign-in failed: ${msg}`,
      );
    } finally {
      setSigningIn(null);
    }
  };

  const signOut = async () => {
    await store?.signOut();
    setUser(null);
  };

  if (!cfg || !store) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-stone-500">
        <Spinner /> Starting Swasthya Voice…
      </div>
    );
  }

  const h = cfg.health;
  const asrAvailable = h.asr.available.length > 0 && online;
  const ttsAvailable = h.tts.available.length > 0;

  // Show what actually answered the last recording, not just the configured first choice.
  const configured = engineName(h.asr.active);
  const backup = h.asr.active === "openai" && h.asr.available.includes("gemini") ? " (Gemini backup)" : "";
  const hearingLabel = lastHearing?.fallbackFrom
    ? `Hearing: ${engineName(lastHearing.provider)} (${engineName(lastHearing.fallbackFrom)} unavailable)`
    : lastHearing
      ? `Hearing: ${engineName(lastHearing.provider)}`
      : `Hearing: ${configured}${backup}`;

  if (needCode) return <AccessGate onDone={() => setNeedCode(false)} />;

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-lg font-bold text-white">స్వా</div>
            <div>
              <div className="font-semibold leading-tight text-stone-900">Swasthya Voice</div>
              <div className="te text-xs leading-tight text-stone-500">మనసుకు దగ్గరగా మాట్లాడే AI</div>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
            <StatusChip ok={online} label={online ? "Online" : "Offline"} />
            <StatusChip ok={asrAvailable} warn={Boolean(lastHearing?.fallbackFrom)} label={hearingLabel} />
            <StatusChip ok={cloudModelConfigured()} label={`Medical: ${cloudModelConfigured() ? llmProviderName() : "on-device only"}`} />
            <StatusChip ok={ttsAvailable} label={`Voice: ${h.tts.active ?? "browser"}`} />
            <StatusChip ok={nano} label={nano ? "On-device model ready" : "No on-device model"} />
            <button className="text-stone-500 underline-offset-2 hover:underline" onClick={() => setShowConfig((s) => !s)}>
              {showConfig ? "hide" : "setup"}
            </button>
            {user && (
              <Button variant="secondary" onClick={signOut} className="!px-3 !py-1 text-xs">
                <span className="te">{user.name}</span> · Sign out
              </Button>
            )}
          </div>
        </div>
      </header>
      <div className="border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-center text-xs text-amber-900">
        Demo prototype — please don&apos;t enter real patient information. <span className="te">స్వాస్థ్య ఒక AI సహాయకురాలు, డాక్టర్ కాదు.</span>
      </div>

      <main className="mx-auto max-w-7xl space-y-4 px-4 py-5">
        {(showConfig || (!user && h.missing.length > 0)) && (
          <Notice tone="sky">
            <div className="mb-1 font-semibold">
              {h.missing.length > 0 ? "Running in demo mode — no API keys needed" : "Setup status — all AI features on"}
            </div>
            {h.missing.length > 0 && (
              <p className="mb-1 text-xs">
                Everything works: try the doctor sample phrases, approve, then ask as the patient. Optional keys (for the
                microphone and AI voice) can be added to <code>.env</code> later:
              </p>
            )}
            <ul className="list-disc space-y-0.5 pl-5 text-xs">
              {h.missing.map((m) => (
                <li key={m}>{m}</li>
              ))}
              <li>Records stored in: {STORAGE_LABEL[store.kind]}.</li>
              <li>On-device: vocabulary lookup, negation check, style &amp; urgency detection, safety guard{nano ? ", Gemini Nano (Chrome built-in AI)" : ""}.</li>
            </ul>
          </Notice>
        )}
        {error && <Notice tone="rose">{error}</Notice>}

        {!user ? (
          <Home onPick={signIn} signingIn={signingIn} />
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
            <div className="min-w-0">
              {user.role === "doctor" ? (
                <DoctorMode doctor={user} store={store} asrAvailable={asrAvailable} />
              ) : (
                <PatientMode patient={user} store={store} asrAvailable={asrAvailable} ttsAvailable={ttsAvailable} />
              )}
            </div>
            <div className="xl:sticky xl:top-4 xl:self-start">
              <ProcessingPanel />
            </div>
          </div>
        )}
      </main>
      <footer className="mx-auto max-w-7xl px-4 pb-6 text-xs text-stone-400">
        Prototype for Build for Bharat 2026. An assistance tool, not a replacement for a doctor. Vocabulary is an unreviewed draft.
      </footer>
    </div>
  );
}

function AccessGate({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return setErr("Enter the access code first.");
    setBusy(true);
    setErr(null);
    try {
      if (await submitAccessCode(code)) onDone();
      else setErr("That code didn’t work. Check it and try again.");
    } catch {
      setErr("Could not reach the server. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-3 rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
        <div className="text-lg font-semibold text-stone-900">Swasthya Voice demo</div>
        <p className="text-sm text-stone-600">Enter the access code you were given with this link.</p>
        <input
          autoFocus
          className="w-full rounded-xl border border-stone-300 px-3 py-2 text-base focus:border-teal-600 focus:outline-none"
          placeholder="Access code"
          value={code}
          onChange={(e) => (setCode(e.target.value), setErr(null))}
        />
        {err && <p className="text-sm text-rose-700">{err}</p>}
        <Button type="submit" disabled={busy} className="w-full">
          {busy ? <Spinner /> : null} Continue
        </Button>
      </form>
    </div>
  );
}

function StatusChip({ ok, label, warn }: { ok: boolean; label: string; warn?: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 ${warn ? "bg-amber-50 text-amber-900" : ok ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-500"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${warn ? "bg-amber-500" : ok ? "bg-emerald-500" : "bg-stone-400"}`} />
      {label}
    </span>
  );
}

function Home({ onPick, signingIn }: { onPick: (a: DemoAccount) => void; signingIn: string | null }) {
  const doctor = DEMO_ACCOUNTS.find((a) => a.role === "doctor")!;
  const patients = DEMO_ACCOUNTS.filter((a) => a.role === "patient");
  return (
    <div className="mx-auto max-w-4xl space-y-6 py-6">
      <div className="text-center">
        <h1 className="text-3xl font-bold text-stone-900">Healthcare that understands your language</h1>
        <p className="te mt-2 text-lg text-stone-600">మాట అర్థం చేసుకునే AI మాత్రమే కాదు… మనసుకు దగ్గరగా మాట్లాడే AI.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <button
          onClick={() => onPick(doctor)}
          disabled={Boolean(signingIn)}
          className="rounded-2xl border border-stone-200 bg-white p-6 text-left shadow-sm transition hover:border-teal-500 hover:shadow-md"
        >
          <div className="text-sm font-medium text-teal-700">Doctor Voice Mode</div>
          <div className="mt-1 text-xl font-semibold text-stone-900">{doctor.name}</div>
          <p className="mt-2 text-sm text-stone-600">Dictate in Telugu, English or both. Swasthya extracts symptoms, medicines and gaps for you to review and approve.</p>
          {signingIn === doctor.id && <Spinner />}
        </button>
        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
          <div className="text-sm font-medium text-teal-700">Patient Understanding Mode</div>
          <p className="te mt-1 text-sm text-stone-600">మీ డాక్టర్ గారు చెప్పింది మీ భాషలో, నెమ్మదిగా వివరిస్తాను.</p>
          <div className="mt-3 space-y-2">
            {patients.map((p) => (
              <button
                key={p.id}
                onClick={() => onPick(p)}
                disabled={Boolean(signingIn)}
                className="flex w-full items-center justify-between rounded-xl border border-stone-200 px-4 py-3 text-left hover:border-teal-500"
              >
                <span>
                  <span className="te block text-lg font-semibold text-stone-900">{p.name}</span>
                  <span className="text-xs text-stone-500">{p.blurb}</span>
                </span>
                {signingIn === p.id ? <Spinner /> : <span className="text-teal-700">→</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="text-center text-xs text-stone-500">Demo accounts only. Each patient can see only their own doctor-verified records.</p>
    </div>
  );
}
