# Go-live plan — Swasthya Voice on Azure, with Whisper for hearing

Goal: a public **HTTPS** link judges can open (microphone works), with **OpenAI Whisper** doing all speech
recognition, Gemini for understanding/replies/voice, keys only on the server, and spending capped.

```
GitHub (push) ──GitHub Actions──▶ ghcr.io/mahesh-bemanapalli/swasthya-voice:latest (public image, free)
                                              │ pulled by
                               Azure Container App (Central India, scale 0–1)
                               env: OPENAI_API_KEY, GEMINI_API_KEY (secrets), ASR_PROVIDER=openai, DEMO_ACCESS_CODE …
                                              │
                         https://swasthya-voice.<id>.centralindia.azurecontainerapps.io
Records: each visitor's browser (localStorage). No database server online.
```

## Who does what

| Phase | What | Who | Time |
|---|---|---|---|
| A | Accounts and spending limits (OpenAI credit, Azure budget) | You | 20 min |
| B | Harden the code for public use + image pipeline | Claude, you approve the push | 1–2 h |
| C | Prove Whisper on real Telangana voice, choose model | Claude, you record if needed | 20 min |
| D | Create the Azure Container App | You, Claude guides | 20 min |
| E | Test the live link end to end | Claude + team (Team Guide tests 1–10) | 30 min |
| F | Run it during judging, then shut down | You | ongoing |

---

## Phase A — accounts and limits (you)

1. **OpenAI credit (needed for Whisper).** platform.openai.com → Billing → *Add payment details* → buy the
   minimum prepaid credit. **Auto-recharge OFF.** Limits → set a monthly budget (e.g. $5).
   Whisper (`whisper-1`, deprecated but available) = $0.006 per audio minute → the hackathon costs well under $1.
2. **Gemini:** keep the free tier (no card = no bill). Free limits are per key per day; when they run out the app
   falls back (on-device extraction, rule-based replies, Edge voice). Optional: make a **separate key** just for the
   live site, so it can be deleted without touching your local key.
3. **Azure:** note your subscription type (Students / Free / Pay-as-you-go). Cost Management → **Budgets** →
   create a budget of ₹500 with email alerts at 50/90/100 %.

## Phase B — make it safe to put on the internet (Claude)

These close real gaps found while testing; none change how the app looks to judges.

| # | Change | Why |
|---|---|---|
| B1 | `/api/llm` accepts only fixed task names (`extract`, `reply`, `summary`); prompts move to the server | Today the browser sends the system prompt, so anyone could use the URL as a free chatbot on your key |
| B2 | `app.set('trust proxy', 1)` + per-visitor limit (20/min) + **daily cap per visitor** | Behind Azure's load balancer every visitor looks like one address, so today's limit would be shared |
| B3 | Optional **`DEMO_ACCESS_CODE`**: a code screen before the app | Keeps bots and strangers from using up quota |
| B4 | Banner: "Demo — don't enter real patient information" | Free-tier AI may keep inputs |
| B5 | Top bar shows the engine that **actually** answered ("Hearing: Whisper", or "Gemini (Whisper unavailable)") | Today it shows the configured choice, which can mislead |
| B6 | Patient reply rule: a vague complaint gets "please tell your doctor", never a medicine mention | Seen in testing ("బాధా" → paracetamol mention) |
| B7 | `.github/workflows/image.yml`: on every push to `main`, build the Docker image and publish to `ghcr.io` | Azure pulls a ready image; no Azure registry fee (~$5/month saved) |
| B8 | README "For judges" section + live link + access-code note | Judges know what works without keys |

Then: commit, run the tests (eval, type-check, Docker build), push after your OK. After the first workflow run:
GitHub → your profile → **Packages** → `swasthya-voice` → Package settings → **Change visibility → Public**.

## Phase C — prove Whisper (Claude, after Phase A credit)

1. `node eval/compare-asr.mjs` — your 4 real recordings through Whisper vs Gemini, word by word.
2. Decide: Whisper as primary (`ASR_PROVIDER=openai`) with Gemini as automatic fallback (already built and tested).
3. If Whisper mishears Telugu script badly, options: pass `language=te`, or keep Whisper for the doctor's
   English/code-mixed dictation and Gemini for patient Telugu — decided from the numbers, written in TRACKER.md.

## Phase D — create the Azure Container App (you, in portal.azure.com)

1. **Create a resource → Container App → Create.**
2. **Basics:** Resource group: *Create new* `swasthya-rg` · Name: `swasthya-voice` · Region: **Central India** ·
   Container Apps environment: *Create new* → plan **Consumption** (zone redundancy off).
3. **Container:** untick *Use quickstart image* · Image source: **Docker Hub or other registries** ·
   Image type: **Public** · Registry login server: `ghcr.io` · Image and tag: `mahesh-bemanapalli/swasthya-voice:latest` ·
   CPU **0.5**, Memory **1 Gi**.
4. **Environment variables** (secrets: choose *Reference a secret*, create the secret in the same dialog):

   | Name | Value | Secret? |
   |---|---|---|
   | `OPENAI_API_KEY` | your OpenAI key | **yes** |
   | `GEMINI_API_KEY` | your Gemini key (or the separate live key) | **yes** |
   | `DEMO_ACCESS_CODE` | a short code you give judges | **yes** |
   | `ASR_PROVIDER` | `openai` | no |
   | `GEMINI_MODEL` | `gemini-3.5-flash-lite` | no |
   | `GEMINI_TTS_MODEL` | `gemini-2.5-flash-preview-tts` | no |
   | `PORT` | `8080` | no |
   | `TRUST_PROXY` | `1` (Azure's load balancer is one hop) | no |
   | `RATE_LIMIT_PER_MINUTE` | `30` | no |
   | `DAILY_LIMIT_PER_VISITOR` | `300` | no |

   Do **not** set `FIREBASE_USE_EMULATORS` (no emulator online → browser storage).
5. **Ingress:** Enabled · Traffic: **Accepting traffic from anywhere** · Ingress type HTTP · Target port **8080**.
6. **Review + create.** After ~2 minutes: Container App → **Scale** → min replicas **0**, max **1** → Save.
   Overview → **Application Url** is the live link.
7. **Health probe (optional):** Containers → Health probes → Liveness, HTTP GET `/api/health`, port 8080.

**Updating later:** push to GitHub → the workflow publishes a new image → Container App → **Revisions and
replicas → Create new revision** (same settings) to pull it.

## Phase E — test the live link

1. `https://…/api/health` shows `"asr":{"active":"openai"…}` and no `missing` entries.
2. Team Guide tests 1–10 in Edge on two different laptops (doctor saves on one browser; patient checks on the same one).
3. Processing panel shows **Speech recognition · Whisper · whisper-1** for doctor and patient recordings.
4. Try the URL without the access code → code screen; with it → app.
5. Hammer test: 30 quick requests → visitor limit message, app still up.
6. Write the link + code into the submission form and README.

## Phase F — during judging, then shut down

- Open the link ~1 minute before any live demo (scale-from-zero takes ~10–20 s).
- Watch spend: OpenAI → Usage; Azure → Cost Management; Gemini → AI Studio usage.
- If a key leaks or usage spikes: delete the key at the provider, create a new one, update the Azure secret,
  create a new revision.
- After the hackathon: set the Container App's max replicas to 0 or delete `swasthya-rg`; delete the live keys.

## Expected cost

| Item | Free allowance | Expected for the hackathon |
|---|---|---|
| Azure Container Apps | 180,000 vCPU-s + 360,000 GiB-s + 2M requests / month | ₹0 |
| Azure logs (Log Analytics) | small free allowance | ~₹0 |
| GitHub Actions + ghcr.io | free for public repos | ₹0 |
| OpenAI Whisper | none (prepaid credit) | < $1 of the minimum top-up |
| Gemini | free tier, no card | ₹0 (falls back when the daily quota ends) |

## Risks and fallbacks

| Risk | What the app does / what we do |
|---|---|
| OpenAI credit runs out or Whisper fails | Automatic fallback to Gemini for speech (built, tested) |
| `whisper-1` retired by OpenAI (it is deprecated) | Same fallback; later move to `gpt-live-transcribe` |
| Gemini daily quota used up | On-device extraction, rule-based replies, Edge voice; mic falls back only if Whisper works |
| Stranger finds the link | Access code + per-visitor limits + daily cap |
| Judges open it cold | ~20 s wake-up; README says so |
| Records disappear | By design: stored per browser; demo starts clean |
