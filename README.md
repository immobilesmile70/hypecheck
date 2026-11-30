# HYPECHECK — Hype vs. Reality Web Data Engine

Expose the gap between influencer/social hype and verified real-world feedback for **Products** and **Places** in seconds.

Drop a product name, place name, Amazon/Maps/YouTube Shorts/Instagram Reel link, or an ad screenshot. HYPECHECK routes the entity across multiple live **Scrapingdog** APIs, compares promotional claims against verified critical reviews and unfiltered Reddit threads, and surfaces timestamped contradictions.

## Architecture Overview

1. **Unified Omnibox Ingestion:** Accepts plain text, URLs (Amazon, Google Maps, YouTube/Shorts, Instagram Reels with screenshot fallback), and ad/reel screenshots (uploaded to **Vercel Blob** for **Scrapingdog Google Lens**).
2. **2-Layer Hybrid Router:** Deterministic URL regex extraction first, followed by a fast JSON-mode LLM router that classifies `PRODUCT` vs. `PLACE` and selects the minimal Scrapingdog API chain.
3. **Parallel Multi-API Orchestration (SSE):** Streams real-time stage updates while executing Scrapingdog endpoints in parallel via `Promise.allSettled()`:
   - **Products:** Amazon Search/Product + Swiggy Instamart Search for applicable categories + YouTube Search/Transcripts + Google Search (Reddit) + Google AI Mode
   - **Places:** Google Maps Search/Low-Rated Reviews + YouTube Vlogs + Google Search (Reddit) + Google AI Mode
4. **Contradiction & Hype-Gap Synthesis:** Combines deterministic signals (sponsor-cue hits, critical review ratios, rating deltas) with structured LLM extraction to build side-by-side Contradiction Cards with clickable YouTube timestamps and Reddit-recommended alternatives.

## Tech Stack
- **Framework:** Next.js (App Router), TypeScript, Tailwind CSS
- **Hosting & Storage:** Vercel, Vercel Blob (public URLs for Google Lens), Upstash Redis (credit-saving response cache)
- **Data Layer:** Scrapingdog APIs (Google Lens, Google Search, Google AI Mode, Amazon, Swiggy Instamart, Google Maps, YouTube)
- **AI Layer:** Fast JSON-mode LLM via OpenRouter / Groq (Zod-validated schemas)

## Local Setup

```bash
git clone https://github.com/immobilesmile70/hypecheck.git
cd hypecheck
npm ci
npm run dev
```

Open `http://localhost:3000` and select **Run sample audit**. The initial skeleton streams three stages and a fictional product report from `data/presets/sample-product.json`. It runs without credentials. Next.js serves the app and routes. `npm test` runs the contract and stream tests with Vitest and Vite.

## Environment Variables (`.env.example`)

For live integration work, copy `.env.example` to `.env.local` and fill in the server-side credentials.

```bash
SCRAPINGDOG_API_KEY=
LLM_API_KEY=
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_MODEL=openrouter/free
BLOB_READ_WRITE_TOKEN=
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=
ENABLE_LIVE_SCRAPING=true
```

## Team Workflow
- `main`: Protected integration branch deployed automatically to Vercel Production.
- `feat/data-integration`: Scrapingdog connectors, cache layer, preset demo fixtures, shared types.
- `feat/ai-pipeline`: Input normalizer, Blob upload, Hybrid LLM Router, SSE `/api/audit` route, synthesizer.
- `feat/frontend-ui`: Omnibox, live SSE pipeline stepper, Reality Audit dashboard, evidence drawer.

Run checks before opening any PR:
```bash
npm run typecheck
npm run lint
npm run build
```
