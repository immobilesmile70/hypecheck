# Prompt 02: AI Router, Multi-API SSE Pipeline & Vercel Deployment Setup (Member 2)

You are **Member 2 (AI Engine & Pipeline Engineer)** working on branch `feat/ai-pipeline` in the **HYPECHECK** repository.

Read `AGENTS.md` and `src/types/audit.ts` first. Strictly stay inside your owned directories (`src/lib/ingest/*`, `src/lib/ai/*`, `src/app/api/*`). Import Member 1's Scrapingdog connectors from `src/lib/scrapingdog` (they are already stubbed with exact types so you can develop in parallel right now).

## Primary Responsibilities

### 1. Screenshot Upload Endpoint (`src/app/api/upload/route.ts`)
- Export `export const runtime = "nodejs";`.
- Accept `multipart/form-data` with an image file (`png`, `jpg`, `jpeg`, `webp`, max 5 MB).
- Upload directly to **Vercel Blob** (`put()` from `@vercel/blob` with `{ access: "public", addRandomSuffix: true }`).
- Return `{ imageUrl: blob.url }`.
- Handle missing `BLOB_READ_WRITE_TOKEN` with a clear, actionable JSON error (503) so local debugging is effortless.

### 2. Layer-1 Deterministic Input Normalizer (`src/lib/ingest/normalizeInput.ts`)
Parse `AuditRequest` before touching an LLM:
- **Preset shortcut:** If `presetId` is present, bypass all scrapers and return the cached preset cleanly.
- **Amazon URL:** Regex-extract `ASIN` (`/dp/([A-Z0-9]{10})` or `/gp/product/([A-Z0-9]{10})`) -> pre-tag `entityType: "PRODUCT"`.
- **Google Maps URL:** Extract place name from `/maps/place/<name>` -> pre-tag `entityType: "PLACE"`.
- **YouTube / YouTube Shorts URL:** Extract `videoId` from `youtube.com/shorts/<id>`, `youtube.com/watch?v=<id>`, or `youtu.be/<id>`. Immediately fetch the transcript/title via `fetchYouTubeData({ videoId })` so Layer 2 can determine whether the Short is hyping a `PRODUCT` or a `PLACE`.
- **Instagram Reel URL:** Perform a fast (4s timeout) server-side fetch with a standard browser User-Agent to parse `<meta property="og:title">` and `<meta property="og:description">`. If Meta blocks or returns login boilerplate, return `{ requiresFallback: true, reason: "Instagram blocked direct caption access — drop a screenshot of the reel for instant visual detection." }`.
- **Screenshot (`imageUrl`):** Call `fetchGoogleLens(imageUrl)` and extract top visual/product matches to pass into Layer 2.

### 3. Layer-2 Small LLM Hybrid Router (`src/lib/ai/router.ts`)
- Call a fast, low-latency JSON-mode LLM (`process.env.LLM_BASE_URL`, `process.env.LLM_MODEL`, `process.env.LLM_API_KEY`) using standard OpenAI-compatible `fetch` (zero heavy SDK bloat).
- Validate output strictly with Zod against `RouterPlan`.
- Decide:
  - `entityName` (clean canonical name)
  - `entityType`: `"PRODUCT"` vs `"PLACE"`
  - `locationHint` (city/area if `PLACE`)
  - `selectedApis`: minimal subset of `SourceKey[]` (`["amazon", "youtube", "google_reddit", "google_ai_overview"]` for products; `["google_maps", "youtube", "google_reddit", "google_ai_overview"]` for places)
  - Optimized queries (`primary`, `reddit` with `site:reddit.com`, `youtube`, and `maps`).
- Include a deterministic fallback router if the LLM call fails or times out (>8s) so the pipeline never stalls.

### 4. Contradiction & Hype-Gap Synthesizer (`src/lib/ai/synthesize.ts`)
- **Step A — Deterministic Metrics First (Never Hallucinate Numbers):**
  - Compute real counts from raw connector outputs (number of critical reviews, sponsor keyword hits from YouTube transcripts, Google Maps low-star ratio, source success/failure status).
  - Compute baseline `hypeScore` (0–100) vs `realityScore` (0–100) and `hypeGap = hypeScore - realityScore`.
- **Step B — Structured LLM Synthesis:**
  - Feed compact, trimmed excerpts (never dump raw megabytes—cap to ~12k chars total) into the LLM to output Zod-validated JSON for:
    - `verdictLabel`, `verdictSummary`
    - `contradictions` (pairing exact YouTube/AI Overview hype claims—preserving exact `videoId` and `timestampSec` from transcripts—against verbatim Amazon/Maps/Reddit quotes)
    - `redFlags` (recurring issues with observed frequency)
    - `alternatives` ("Buy / Visit Instead" items explicitly recommended in Reddit/review threads)
- Never invent URLs, timestamps, or quotes not present in the scraped input payload.

### 5. Streaming SSE Audit Route (`src/app/api/audit/route.ts`)
- Export `export const runtime = "nodejs";` and `export const maxDuration = 60;`.
- Return `new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } })`.
- Emit structured `data: <JSON AuditStreamEvent>\n\n` events at every milestone:
  1. `ingest` (detecting input / Lens / IG fallback check)
  2. `router` (emits `RouterPlan` so UI shows which APIs were selected)
  3. Parallel Scrapingdog execution via `Promise.allSettled()` — emit individual `stage` `"done"` / `"error"` events **as each promise resolves** so the UI stepper ticks live!
  4. `synthesize` (computing hype gap & contradictions)
  5. `result` (final `AuditReport`)
- Wrap the entire stream in `try/catch` so unexpected errors cleanly emit `{ type: "error", message }` and close the controller.

## Verification Before Committing
1. Run `npm run typecheck`, `npm run lint`, and `npm run build`.
2. Test `/api/audit` locally with `curl -N` using both a `presetId` and a text query to verify valid SSE framing (`data: ...\n\n`).
3. Commit and push to `feat/ai-pipeline`, then notify Antigravity / Member 1 for PR review.

---

## Mandatory Post-Push Action: Vercel Setup Instructions
**Execute these exact steps immediately after committing and pushing your branch so the team's Preview and Production deployments work end-to-end:**

1. **Connect GitHub Repository on Vercel:**
   - Open [vercel.com/new](https://vercel.com/new), import the `HYPECHECK` GitHub repository, keep Framework Preset as **Next.js**, and deploy `main`.
2. **Create & Attach Vercel Blob Store (Required for Screenshot -> Google Lens):**
   - In the Vercel Project Dashboard -> **Storage** tab -> **Create Database / Store** -> select **Blob**.
   - Name it `HYPECHECK-screenshots`, attach it to **Production, Preview, and Development** environments.
   - Verify `BLOB_READ_WRITE_TOKEN` automatically appears under **Settings -> Environment Variables**.
3. **Create & Attach Upstash Redis (Required for Credit-Saving Cache):**
   - In **Storage** -> **Marketplace** -> select **Upstash Redis** (Free Tier).
   - Connect it to all environments (Production, Preview, Development).
   - Verify `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are populated in **Settings -> Environment Variables**.
4. **Add API Keys in Settings -> Environment Variables (All 3 Environments):**
   - `SCRAPINGDOG_API_KEY` = team Scrapingdog key
   - `LLM_API_KEY` = OpenRouter / Groq API key
   - `LLM_BASE_URL` = e.g. `https://openrouter.ai/api/v1` (or `https://api.groq.com/openai/v1`)
   - `LLM_MODEL` = e.g. `google/gemini-2.5-flash-lite` (or `llama-3.3-70b-versatile`)
   - `ENABLE_LIVE_SCRAPING` = `true`
5. **Verify Serverless Function Timeout & Streaming:**
   - Confirm `src/app/api/audit/route.ts` deploys with `maxDuration = 60` (Hobby plan allows up to 60s for Node.js functions).
   - Trigger a redeploy on the Preview URL after adding env vars.
6. **Live Smoke Check on Vercel Preview URL:**
   - Test `GET https://<preview-url>/api/health` -> returns `200 OK`.
   - Test uploading 1 small screenshot via `/api/upload` -> verify returned `blob.url` opens publicly in an incognito tab (Google Lens requires public access).
   - Test 1 preset audit + 1 live text audit via `/api/audit` and verify SSE chunks stream smoothly without buffering.
   - Pull env vars locally for teammates via `vercel env pull .env.local` (do NOT commit `.env.local`).