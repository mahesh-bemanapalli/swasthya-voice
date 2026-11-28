# Swasthya Voice — Hackathon Tracker

_Last updated: 28 Nov 2026 · Plan: 4-day sprint (spec §18 priorities)_

**Legend:** ✅ Done & tested · 🟡 Done, partly tested / has caveats · 🔄 In progress · ⛔ Blocked · ⬜ Not started

## 📍 You are here

> **Phase 4 — Reliability & submission.** Docker works, security rules hold, real-mic speech recognition works, code is on GitHub.
> **Next:** push the patient-selection fix, then pitch deck (4.8) and demo video (4.7).

**Overall: Phases 1–3 done; Phase 4 about 60% done (Docker ✅, GitHub ✅, clean clone ✅; demo video, deck remaining).**

```
Phase 1 Functional core     ██████████  100%
Phase 2 Doctor flow         █████████▌   95%  (Whisper comparison optional)
Phase 3 Patient + voice     ██████████  100%  (optional: Firebase AI Logic)
Phase 4 Reliability/submit  ██████░░░░   60%  ◀ YOU ARE HERE
```

---

## Phase 0 — Planning

| # | Item | Status | Notes |
|---|---|---|---|
| 0.1 | Read spec, agree direction, write plan | ✅ | Gateway in Node, Firestore emulator in Docker, < 4 days |

## Phase 1 — Functional core (spec §18 Priority 1)

| # | Item | Status | Notes |
|---|---|---|---|
| 1.1 | Project scaffold (React + Vite + TS + Tailwind; Node gateway) | ✅ | `web/`, `gateway/` |
| 1.2 | Keys kept server-side, clear "missing config" messages | ✅ | Tested with no keys |
| 1.3 | Audio recording → WAV → speech recognition | ✅ | Real-mic test 28 Nov (4 sentences, Edge). Added expected-word hints → Telangana slang now recognised; all 4 extract correctly |
| 1.4 | Transcript display (original preserved + editable copy) | ✅ | |
| 1.5 | Gemini medical extraction | ✅ | `gemini-3.5-flash-lite`, ~2.6 s, matches spec §12 example |
| 1.6 | Model fallback + timeouts (busy/retired models) | ✅ | Added after `gemini-2.5-flash` was retired and 3.8 was overloaded |

## Phase 2 — Doctor flow & medical intelligence

| # | Item | Status | Notes |
|---|---|---|---|
| 2.1 | Medical vocabulary (spec §5.3 structure) | 🟡 | ~70 concepts; **draft — needs clinician + native-speaker review** (target 300–500 later) |
| 2.2 | On-device extraction: negation, doses, durations, red flags | ✅ | Eval: 100% on 12 reference sentences |
| 2.3 | Safety validator (traceable doses, never-drop negation, no confirmed diagnosis) | ✅ | |
| 2.4 | Doctor review / correct / approve / save | ✅ | Saved to browser storage; **Firestore emulator untested** (needs Docker) |
| 2.5 | ASR benchmark on real Telangana speech | 🟡 | Gemini models compared on 4 real clips (`eval/compare-asr.mjs`): **flash-lite + hints wins** (accurate, ~2 s); `3.5-transcribe` garbled "జ్వరం" and slang; `3.5-flash` 7–20 s. Whisper not compared (no OpenAI key) |
| 2.6 | Mixed-script vocabulary ("BP ఎక్కువ ఉంది", "food తర్వాత") | ✅ | 24 variants added after mic test |
| 2.7 | OpenAI Whisper as primary speech recognition | 🟡 | Key added (Audio-only permission); gateway prefers Whisper with automatic **Gemini fallback** (tested). **Blocked: OpenAI account has $0 credit → `insufficient_quota`.** Needs a small prepaid top-up, then benchmark |

## Phase 3 — Patient mode, social intelligence & voice

| # | Item | Status | Notes |
|---|---|---|---|
| 3.1 | Patient Q&A (verified instructions only) | ✅ | |
| 3.2 | Natural Telangana Telugu replies (Gemini) | ✅ | ~1.5 s |
| 3.3 | Reply safety guard (unverified medicine/dose, doses in words, no symptom→medicine links) | ✅ | Fixed a case where AI suggested Paracetamol "for weakness" |
| 3.4 | Urgent symptom escalation (108) | ✅ | Rule-based, on-device |
| 3.5 | Conversation style adaptation + consent toggle | ✅ | |
| 3.6 | Voice output — Gemini TTS (free tier) | ✅ | ~10 clips/day **per model**; rotates 3 free models. Tested again 28 Nov: played after passing the voice check |
| 3.7 | Voice safety check (audio → text → compare before playing) | ✅ | Catches wrong medicine/dose/timing/ad-libs |
| 3.8 | Free fallback voice — browser (Microsoft Edge Telugu "Natural" voices) | ✅ | Edge lists a Telugu voice (confirmed 28 Nov). Plays automatically once the daily Gemini voice quota runs out |
| 3.9 | Google Cloud TTS | ⏸ | Dropped for now — needs a billing account. Code stays ready (`GOOGLE_TTS_API_KEY`) |
| 3.10 | "How this was processed" panel (on-device / cloud / offline / awaiting) | ✅ | |
| 3.11 | Firebase AI Logic + on-device (Gemini Nano) hybrid | ⬜ | Optional; needs a Firebase project. Currently Gemini runs via the gateway |
| 3.12 | Mobile layout | ✅ | Fixed overflow at phone width |

## Phase 4 — Reliability & submission (spec §17)

| # | Item | Status | Notes |
|---|---|---|---|
| 4.1 | Docker + Docker Compose files | ✅ | `docker compose up --build` builds and starts app (8080) + emulator (8081/9099, UI 4000). Tested 28 Nov |
| 4.2 | One-command startup from a clean clone | ✅ | Fresh `git clone` from GitHub + `docker compose up --build` with **no .env**: built and started in ~4 min, clear missing-config messages, full demo flow worked. Found & fixed a safety bug: Doctor mode pre-selected a random patient (record saved to the wrong patient) — now must choose explicitly |
| 4.3 | Firestore emulator + security rules (patient isolation) | ✅ | Full flow saved/read via emulator. Rules attacked directly: **8/8 pass** (other patient's records, listing all, anonymous access, fake writes, self-promotion to doctor, other's profile — all refused) |
| 4.4 | README / install instructions | 🟡 | Written; update after TTS + Docker |
| 4.5 | Git repo → public GitHub repository | ✅ | https://github.com/mahesh-bemanapalli/swasthya-voice — first commit pushed 28 Nov; secret scan clean, `.env` not in repo |
| 4.6 | Live link (Azure Container Apps) | ✅ | **Live with keys (29 Nov):** access code required (401 without), Gemini extraction 1.9 s, cloud replies, 108 escalation, dose refusal, Gemini voice + voice check passed. Whisper waits on OpenAI credit. Budget on `swasthya-rg` to confirm. Delete `swasthya-rg` after judging (2 Dec). Earlier notes: | Plan in `docs/GO_LIVE.md`. **Phase B done (29 Nov):** prompts built server-side only (abuse request refused), per-visitor limits behind a proxy + daily cap, optional access code, demo banner, honest "Hearing" chip, symptom reports always get the safe template, GitHub Actions image build, README "For judges". Tested in an Azure-like container. Pushed (`db602f2`); first image build on GitHub **succeeded** → `ghcr.io/mahesh-bemanapalli/swasthya-voice:latest`. Package is **public** (anonymous pull verified). **Azure app created 29 Nov** (`swasthya-rg`, Central India): https://swasthya-voice.purpleflower-a2e4aed8.centralindia.azurecontainerapps.io — live in keyless mode. Next: secrets (Gemini key, access code), scale 0–1, budget on `swasthya-rg`, OpenAI credit (A) |
| 4.7 | Demo video (≤ 3 min, YouTube) | ⬜ | Script in README |
| 4.8 | Pitch deck PDF (problem, users, risks, launch) | ⬜ | |
| 4.9 | Final submission check | ⬜ | |

---

## Accounts & setup

| Account / tool | Needed for | Status |
|---|---|---|
| Gemini API key (AI Studio) | Extraction, replies, ASR, voice check | ✅ in `.env` (free tier) |
| Google Cloud TTS | Paid voice option | ⏸ Not needed (free setup chosen) |
| Microsoft Edge | Free Telugu fallback voice | ✅ Telugu voice available |
| OpenAI API key | Whisper ASR (spec's preferred) + benchmark | 🟡 Key in `.env`; **needs API credit** (ChatGPT plan ≠ API credit). `whisper-1` is deprecated but works, $0.006/min |
| Docker Desktop | One-command startup, emulator | ✅ Installed (needed WSL: `wsl --install --no-distribution`) |
| GitHub account / repo | Submission | ✅ mahesh-bemanapalli/swasthya-voice (public) |
| Firebase project | Firebase AI Logic hybrid (optional) | ⬜ |

## Decisions log

| Date | Decision | Why |
|---|---|---|
| 28 Nov | Node gateway holds all keys | Spec: no exposed API keys |
| 28 Nov | Main model `gemini-3.5-flash-lite`, larger models as fallbacks | ~1–3 s vs 9–30 s under load; same extraction quality in tests |
| 28 Nov | Short "Say in a warm voice: …" TTS prompt + audio verification | Long persona prompts made Gemini TTS speak different medicines |
| 28 Nov | Free voice: Gemini TTS free tier → Edge browser Telugu voice | No billing account / card; record demo while daily Gemini quota is fresh |
| 28 Nov | Speech recognition: `gemini-3.5-flash-lite` + expected-word hints | Best on real Telangana voice; dedicated transcribe model garbled key words |

## Open risks

- Vocabulary is unreviewed — must not be presented as clinically validated.
- Real speech tested with one speaker in a quiet room only — elderly voices and background noise still untested.
- Speech recognition is non-deterministic: the same clip occasionally garbles a phrase; the doctor review step catches this.
- Docker path untested; judges need one-command startup.
- Free-tier quotas: Gemini TTS ~10/day/model; free tier lets Google use the data (avoid real patient data).
- Free fallback voice depends on the browser: Edge has Telugu voices, Chrome may not.
