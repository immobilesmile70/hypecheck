# Prompt 01: Data Connectors, Caching, Presets & Integration Lead (Member 1)

You are **Member 1 (Lead / Data Layer & Code Integration)** working on branch `feat/data-integration` in the **HYPECHECK** repository.

Read `AGENTS.md` and `src/types/audit.ts` first. Strictly stay inside your owned directories (`src/types/*`, `src/lib/scrapingdog/*`, `src/lib/cache.ts`, `data/presets/*`). Do NOT modify Member 2's (`src/lib/ai/*`, `src/app/api/*`) or Member 3's (`src/components/*`) files unless resolving an approved integration merge.

## Primary Responsibilities

### 1. Credit-Safe Caching Layer (`src/lib/cache.ts`)
- Implement `withCache<T>(namespace: string, params: Record<string, unknown>, ttlSeconds: number, fetcher: () => Promise<T>): Promise<{ data: T; cached: boolean }>`.
- Use **Upstash Redis** (`@upstash/redis`) when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set.
- Automatically fall back to a process-level in-memory `Map` cache (with TTL expiry) when Redis env vars are absent—**never** use `fs.writeFileSync` so Vercel production never throws `EROFS`.
- Build deterministic SHA-256 cache keys from normalized, sorted parameters.
- Add a global safety toggle: if `process.env.ENABLE_LIVE_SCRAPING === "false"`, never hit Scrapingdog and throw a typed `LiveScrapingDisabledError` unless cached.

### 2. Resilient Scrapingdog Base Client (`src/lib/scrapingdog/client.ts`)
- Implement `scrapingdogGet<T>(endpoint: string, params: Record<string, string | number | boolean | undefined>, timeoutMs?: number)`.
- Enforce `AbortController` timeouts (default 20–25s per individual call so the overall route stays well under Vercel's 60s limit).
- Retry once ONLY on transient `429` or `502/503` errors with short backoff (800ms); never waste retries on `400/401/403`.
- Include a 0-credit helper `checkRemainingCredits()` hitting `GET https://api.scrapingdog.com/account`.

### 3. Typed & Normalized Scrapingdog Connectors (`src/lib/scrapingdog/*`)
Implement clean, normalized modules matching the exact types in `src/types/audit.ts`:
- `lens.ts` -> `fetchGoogleLens(publicImageUrl: string)`:
  - Calls `/google_lens` with `url=https://lens.google.com/uploadbyurl?url=${encodeURIComponent(publicImageUrl)}`, `product=true`, `visual_matches=true`.
  - Extracts top visual/product match titles, prices, thumbnails, and candidate URLs.
- `amazon.ts` -> `fetchAmazonData({ query, asin, domain = "in" })`:
  - If `asin` is missing, calls `/amazon/search` to resolve the top relevant ASIN, price, rating, and image.
  - Calls `/amazon/reviews` with `domain`, `asin`, `filter_by_star=critical`, `reviewer_type=avp_only_reviews`.
  - Computes deterministic stats: average rating, total ratings, critical review samples, verified purchase flag, and recurring defect snippets.
- `maps.ts` -> `fetchGoogleMapsData({ query, locationHint })`:
  - Calls `/google_maps` to locate the target place, rating, review count, address, category, and `data_id`.
  - Calls `/google_maps/reviews` with `data_id` and `sort_by=ratingLow` to surface real negative visitor experiences.
- `youtube.ts` -> `fetchYouTubeData({ query, videoId })`:
  - If `videoId` is given (e.g., from a YouTube link or YouTube Short), fetches `/youtube/transcripts` directly for that video.
  - Otherwise calls `/youtube/search` (top 2 review/vlog videos) and fetches `/youtube/transcripts` in parallel (`Promise.allSettled`).
  - **Deterministic Sponsor Detector:** Scan transcripts/descriptions for sponsor/affiliate phrases (`"sponsored"`, `"discount code"`, `"use my code"`, `"link in description"`, `"link in bio"`, `"sent this over"`, `"paid promotion"`, `"partnered with"`) and preserve `{ text, startSec }` timestamp chunks so the frontend can deep-link straight to claims.
- `google.ts` -> `fetchGoogleRedditAndOverview({ primaryQuery, redditQuery, country = "in" })`:
  - Calls `/google` (`advance_search=true`) for Reddit/forum reality (`site:reddit.com`) and extracts organic Reddit threads + `discussion_and_forums` snippets.
  - Calls `/google` for `primaryQuery` to check for an `ai_overview` reference (`scrapingdog_link` / `url`); if present, **immediately** calls `/google/ai_overview` within the same request (before its 2-minute expiry) to capture Google's AI hype/consensus text and cited sources.
- Export everything cleanly from `src/lib/scrapingdog/index.ts`.

### 4. High-Impact Demo Presets (`data/presets/*`)
Create 3 rich, realistic, schema-valid `AuditReport` JSON presets (and expose `getPresetById`, `listPresets` in `data/presets/index.ts`):
1. `viral-skincare-serum` (Product — Instagram-hyped skincare/beauty product with sponsor cues, clickable YouTube timestamps, critical Amazon reviews, and Reddit alternatives).
2. `viral-budget-earbuds` (Product — heavily promoted budget tech gadget exposing battery/mic defects).
3. `viral-aesthetic-cafe` (Place — Instagram-famous cafe/restaurant exposing overpriced menu, long queues, and 1-star Google Maps reality).

### 5. Integration & Antigravity Coordination Protocol
- Write lightweight unit tests or a CLI smoke script (`scripts/test-connectors.ts`) that tests normalizers against mocked Scrapingdog payloads (0 credits consumed) plus an optional `--live` flag for 1 real verification run.
- Keep `src/types/audit.ts` backward-compatible; if any field adjustment is needed, document it clearly at the top of your PR description so Antigravity can alert Member 2 and Member 3 immediately.

## Verification Before Committing
1. Run `npm run typecheck`, `npm run lint`, and `npm run build`.
2. Confirm all 3 presets validate against the `AuditReport` Zod schema.
3. Confirm no raw API keys or `fs.writeFileSync` exist anywhere in `src/lib/`.