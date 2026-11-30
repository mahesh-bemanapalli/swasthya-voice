# Swasthya Voice · స్వాస్థ్య వాయిస్

> **మాట అర్థం చేసుకునే AI మాత్రమే కాదు… మనసుకు దగ్గరగా మాట్లాడే AI.**
> Not just an AI that understands your words, but one that speaks in a way you feel comfortable with.

Swasthya Voice is a voice-first healthcare companion for Telugu speakers, starting with **Telangana Telugu** and elderly patients.
A **doctor speaks** naturally (Telugu, English or both) → the AI turns it into **structured, reviewable** medical information → the **doctor verifies** it → the **patient asks questions in their own words** and hears a warm, simple explanation of *only* those verified instructions.

Built for **Build for Bharat – Hackathon 2026**. This is a prototype, not a clinical product.

---

## For judges

| | |
|---|---|
| **Run it** | `docker compose up --build` → open **http://localhost:8080** (first build ~5–10 min). No keys needed. |
| **Live demo** | **https://swasthya-voice.purpleflower-a2e4aed8.centralindia.azurecontainerapps.io** (all AI features on). The first visit may take ~20 s to wake up. |
| **Demo video** | _Link in the submission form._ Recorded with all AI keys enabled. |
| **Best browser** | Microsoft Edge (free Telugu voice; microphone). |

**Without API keys** (as you will run it), the full flow still works: pick a doctor sample phrase → on-device medical
extraction (symptoms, medicines, doses, durations, negation, red flags) → doctor review → choose patient → approve →
sign in as that patient → Telugu explanations of only the verified instructions, refusal of dose changes, 108
escalation, patient privacy. Each missing key is listed in the **Setup status** panel.

**With keys** (`.env`, see below), you also get the microphone (OpenAI Whisper, with Gemini as backup), Gemini medical
understanding, natural Telangana Telugu replies and Gemini voice. The **How this was processed** panel shows which
engine ran each step.

## Quick start (one command)

Requirements: [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
cp .env.example .env        # optional: add API keys (see below). Works without any keys in demo mode.
docker compose up --build
```

Open **http://localhost:8080**. The Firebase Emulator UI (to inspect stored records) is at http://localhost:4000.
The first build takes about 5–10 minutes. The first sign-in takes a few seconds while the demo accounts are created in the emulator.

> **Windows:** Docker Desktop needs WSL. If it says "Docker Desktop is unable to start", run `wsl --install --no-distribution` in an administrator PowerShell, restart, and reopen Docker Desktop. For the free Telugu fallback voice, open the app in **Microsoft Edge**.

With no keys the app still runs end to end: type or pick sample phrases, the on-device extractor understands them, the doctor approves, and the patient gets rule-based Telugu explanations. Every missing key is reported in the app's **setup** panel and in the gateway log.

### Keys (all optional)

| Capability | Key in `.env` | Without it |
|---|---|---|
| Speech recognition (Whisper) | `OPENAI_API_KEY` | Gemini ASR if `GEMINI_API_KEY` is set; otherwise type / samples |
| Medical extraction + natural replies | `GEMINI_API_KEY` *or* Firebase AI Logic config | On-device vocabulary extractor + rule-based Telugu replies |
| Natural Telugu voice | `GEMINI_API_KEY` (Gemini TTS, free tier) — optional `GOOGLE_TTS_API_KEY` (needs a Cloud billing account) | Free browser voice: **Microsoft Edge** has natural Telugu voices; other browsers show text only |
| Firebase AI Logic (hybrid) | `FIREBASE_AI_LOGIC=true` + `FIREBASE_*` web config | Gateway calls Gemini instead |

Keys live only in the gateway container. The browser never receives them.

### Run without Docker (development)

```bash
cd gateway && npm install && npm run dev      # http://localhost:8080 (API)
cd web && npm install && npm run dev          # http://localhost:5173 (proxies /api to the gateway)
```

Without the emulator, records are stored in the browser (`localStorage`). To use the emulator locally, install `firebase-tools` and Java 21, run `firebase emulators:start --project demo-swasthya` inside `emulator/`, and set `FIREBASE_USE_EMULATORS=true` in `.env`.

---

## How it works — three intelligence layers

```
             ┌──────────────────────── Browser (React + Vite + TS + Tailwind) ─────────────────────────┐
 voice ──▶   │ MediaRecorder → 16 kHz WAV ─┐                                                            │
             │                             │   ON-DEVICE                         CLOUD                  │
             │                             ├─▶ vocabulary match, negation,  ┌─▶ Gemini via Firebase AI  │
             │                             │   doses, durations, red flags  │   Logic (or gateway)     │
             │                             │   style & intent detection,    │   extraction / replies   │
             │                             │   safety guard                 │                          │
             └─────────────────────────────┼────────────────────────────────┼──────────────────────────┘
                                           ▼                                │
                     Gateway (Node/Express, holds keys): /api/asr  /api/tts  /api/llm
                     ASR: OpenAI Whisper | Gemini      TTS: Gemini TTS | Google Cloud TTS
                     Firestore (emulator in Docker) — doctor-verified consultations, preference profiles
```

| Layer | What it does | Code |
|---|---|---|
| **Hearing** | Records audio, converts to WAV, sends to a swappable ASR provider. The original transcript is stored verbatim and never edited; the doctor corrects a separate working copy. | `web/src/lib/audio.ts`, `gateway/src/providers/asr.ts` |
| **Medical** | Two-stage hybrid extraction: instant on-device vocabulary pass, then Gemini with only the *relevant* vocabulary as context (spec §5.4), then a deterministic safety merge. | `web/src/intelligence/localExtract.ts`, `medical.ts`, `safety.ts` |
| **Social** | Detects language mix, Telangana markers, formality and worry; adapts *gradually* (a change needs two consistent turns); speaks with one of three voice personas. | `web/src/intelligence/social.ts`, `gateway/src/providers/tts.ts` |

The **"How this was processed"** panel shows every step live with an **On-device / Cloud / Offline / Awaiting confirmation** badge. When Firebase AI Logic runs a light task (the one-line record summary) through Chrome's built-in model, the badge reports the *actual* `inferenceSource`. We do **not** claim offline Telugu speech recognition: ASR is cloud-only in this prototype.

### Medical safety (spec §13), enforced in code

- The original transcript is preserved. Doctor corrections go to a separate copy.
- Negation is detected on-device and can never be dropped silently. If the cloud and on-device results disagree, the item is flagged "uncertain".
- Medicine names and doses must be traceable to the transcript, or they are flagged.
- Every medication stays **"doctor review required"** until the doctor approves. The model can never set `doctor_confirmed` or a confirmed diagnosis.
- Missing information is listed (e.g. "Temperature reading not provided").
- Red-flag symptoms (chest pain, breathlessness, fainting, bleeding, one-sided weakness, low sugar) get a deterministic escalation to call **108**. They are not passed on as casual conversation.
- The patient assistant only explains **verified** instructions. A reply guard blocks any medicine or dose that isn't in the verified record and falls back to a safe template. Requests for new medicines or dose changes are referred to the doctor.
- **Voice output is verified before it plays.** In testing, Gemini TTS sometimes spoke *different* medicines and timings than the text it was given (for example "Diazepam" instead of "Amlodipine"), especially with long persona prompts. The gateway now uses a short "Say in a warm, gentle voice: …" cue. The browser also transcribes each generated clip and checks the medicines, numbers, timing and length against the text. A mismatched clip is retried once and otherwise never played.
- Firestore rules: only the doctor account can write records. A patient can read only their own *verified* records. Preference profiles are private, and stored only with consent.

### Medical vocabulary

`web/src/vocab/vocabulary.json` holds about 70 starter concepts (symptoms, measurements, conditions, medicines, timing words) in the spec §5.3 structure. Each concept has Telugu, Telangana colloquial, Roman Telugu and English variants and is marked `draft-unverified`. **These must be reviewed by a clinician and native speakers before any clinical use.** The 300–500 concept target is post-hackathon work.

---

## Evaluation (spec §15)

```bash
cd web && npm run eval            # on-device extraction: recall, negation, dose, duration on eval/sentences.json
cd web && npm run eval -- --asr   # + WER per ASR provider for eval/audio/<id>.wav, via the running gateway
```

Record the 12 reference sentences in `eval/sentences.json` as `eval/audio/s01.wav` … to compare Whisper against Gemini on real Telangana speech before picking the default ASR (`ASR_PROVIDER`).

## Demo script (≤ 3 min, spec §16)

1. **Doctor** → sample "Spec §12 — code-mixed dictation" (or speak it) → *Understand medically*. Show symptoms, the Metformin mention flagged "doctor review required", "Temperature reading not provided", and the on-device/cloud badges.
2. Sample "Telangana Telugu + negation": "జ్వరం లేదు" shows as *absent*, struck through in the transcript.
3. Approve & save. Sign out, then sign in as **లక్ష్మమ్మ**.
4. Ask "ఏంది బాబు, ఈ మందులు చాలా ఉన్నయ్…". Swasthya reassures and goes step by step in Telugu, aloud. The *Adapting to you* panel shows Telangana / worried.
5. Ask "డోలో వేసుకోవచ్చా?" (refers to the doctor), then "ఛాతీ నొప్పి…" (urgent 108 escalation).
6. Sign in as **రమేశ్**: no access to Lakshmamma's record.

## Project layout

```
gateway/   Node + Express API: ASR, TTS, Gemini proxy, runtime config, serves the built web app
web/       React app: Doctor mode, Patient mode, intelligence layers, vocabulary
emulator/  Firebase Emulator Suite image + Firestore security rules
eval/      Reference sentences and evaluation script
```

## Known limitations / next steps

- **Free voice setup (default):** Gemini TTS free tier allows about 10 clips per day **per model**. The gateway rotates through `gemini-2.5-flash-preview-tts`, `gemini-3.1-flash-tts-preview` and `gemini-3.8-flash-lite-tts`. When all are used up, the app falls back to the browser's own Telugu voice, which is free and unlimited in **Microsoft Edge**. Record the demo video early in the day while Gemini quota is fresh. Paid options (Gemini billing or `GOOGLE_TTS_API_KEY`) need no code changes.
- **Model choice (tested Nov 2026):** `gemini-3.5-flash-lite` answers in about 1–3 s and gave correct extractions. The larger flash models took 9–30 s under load, so they are fallbacks (`GEMINI_FALLBACK_MODELS`). `gemini-2.5-flash` is retired for new keys. Avoid `gemini-3.8-flash-tts`: it improvised medical content.

- Vocabulary is a team draft. Clinical and native-speaker review is required.
- Demo authentication uses seeded accounts and an email allow-list for the doctor role. Production needs custom claims, consent records and data retention policies.
- BHASHINI ASR and ElevenLabs TTS are not wired yet. The provider interfaces in `gateway/src/providers/` are ready for them.
- Emulator data is not persisted between `docker compose` restarts.
