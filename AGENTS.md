# AGENTS.md — HYPECHECK Repository & Orchestration Rules

## Mission
**HYPECHECK** is a 20-hour hackathon web-data application deployed on **Vercel** that exposes the gap between social-media hype (Instagram Reels, YouTube Shorts/reviews, Google AI Overviews) and real-world verified reality (Amazon critical reviews, Google Maps low-rated reviews, Reddit discussions) for both **Products** and **Places**.

## Team & Branch Ownership (Strict Boundaries)
All 3 developers work in parallel using Codex (`6.2 Sol` for architecture/logic, `Astra` for UI/boilerplate/tests). **Antigravity** acts as the central Evaluator & Orchestrator inspecting code across branches before merges into `main`.

| Role | Branch | Owned Paths | Must NOT Edit |
| :--- | :--- | :--- | :--- |
| **Member 1 (Lead / Data & Integration)** | `feat/data-integration` | `src/types/*`, `src/lib/scrapingdog/*`, `src/lib/cache.ts`, `data/presets/*`, `AGENTS.md`, `README.md` | `src/components/*`, `src/lib/ai/*` |
| **Member 2 (AI Engine & Pipeline)** | `feat/ai-pipeline` | `src/lib/ingest/*`, `src/lib/ai/*`, `src/app/api/*` | `src/components/*`, `src/lib/scrapingdog/*` |
| **Member 3 (Frontend UI/UX)** | `feat/frontend-ui` | `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/*`, `src/hooks/*` | `src/app/api/*`, `src/lib/*` |

**Contract Lock Rule:** `src/types/audit.ts` is the single source of truth. Only Member 1 modifies it after checking compatibility with Member 2 and Member 3.

## Technical Guardrails (Enforced by Antigravity)
1. **Zero Secret Leaks:** `SCRAPINGDOG_API_KEY`, `LLM_API_KEY` (OpenRouter/Groq/OpenAI), `BLOB_READ_WRITE_TOKEN`, and Redis credentials must ONLY exist in server-side code (`src/app/api/*`, `src/lib/*`). Never prefix them with `NEXT_PUBLIC_`.
2. **Scrapingdog Credit Conservation:** Free-tier credits are strictly limited.
   - Every Scrapingdog call MUST go through `src/lib/cache.ts`.
   - Never trigger Scrapingdog calls inside React `useEffect` hooks on page load.
   - Always support `presetId` lookups from `data/presets/*` with **0 API credits**.
3. **Vercel Serverless Safety:**
   - Every route calling Scrapingdog or LLMs MUST export `export const runtime = "nodejs";` and `export const maxDuration = 60;`.
   - Never use `fs.writeFileSync` or write to local disk at runtime (Vercel filesystem is read-only; read-only imports of `data/presets/*.json` are allowed; runtime cache must use Upstash Redis with an in-memory `Map` fallback).
   - Run independent Scrapingdog endpoints concurrently via `Promise.allSettled()`. Partial failure of 1–2 sources must NEVER crash an audit.
4. **Verified Scrapingdog Endpoints:**
   - Google Lens (Screenshots): `GET https://api.scrapingdog.com/google_lens` (`url=https://lens.google.com/uploadbyurl?url=<PUBLIC_BLOB_URL>`, `product=true`, `visual_matches=true`)
   - Google Search (Reddit + SERP): `GET https://api.scrapingdog.com/google` (`advance_search=true`, `country=in`)
   - Google AI Mode: `/google/ai_mode` (`query`, `country=in`, `language=en`), with inline `ai_overview` from `/google` as a fallback.
   - Amazon Search & Product: `/amazon/search` (`query`, `domain=in`) -> ASIN -> `/amazon/product` (`domain=in`, `country=in`) for listing details and sampled customer reviews.
   - Swiggy Instamart Search: `/swiggy/instamart/search` (`query`, `pincode=560001`) for local prices and stock.
   - Google Maps Search & Reviews: `/google_maps` -> `data_id` -> `/google_maps/reviews` (`sort_by=ratingLow`)
   - YouTube Search & Transcripts: `/youtube/search`, `/youtube/transcripts` (works for standard videos and YouTube Shorts IDs)
5. **Graceful Instagram Handling:** Instagram Reel links often auth-wall metadata. Attempt lightweight `og:title` / `og:description` extraction; if blocked, emit SSE

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
