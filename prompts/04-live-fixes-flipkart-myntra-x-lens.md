# Prompt 04: Live Integration Fixes — Flipkart, Myntra, X Post Scraper, Google Lens & Link Resolution

You are integrating a targeted cross-cutting upgrade **directly on branch `main`** in the **HYPECHECK** repository.

**CRITICAL GIT RULE:**
- Checkout `main` (`git checkout main`), implement and verify all changes cleanly, and **commit locally on `main`** (`git commit -m "..."`).
- **DO NOT run `git push`.** Antigravity will inspect your local commit, run final verification, and push to `origin/main`.

Read `AGENTS.md`, `src/types/audit.ts`, `src/lib/ingest/normalizeInput.ts`, `src/lib/scrapingdog/client.ts`, `src/lib/scrapingdog/lens.ts`, `src/lib/ai/router.ts`, `src/lib/ai/evidence.ts`, `src/lib/ai/synthesize.ts`, and `src/app/api/audit/route.ts` before editing.

---

## Live Issues Observed in Production (Fix All 5)

1. **Link Audits Fail (`"This link could not be identified. Enter the product or place name."`):**
   - `normalizeInput.ts` only accepts full `amazon.*`, `google.*/maps/place/...`, `youtube.com`/`youtu.be`, and `instagram.com/reel/...` URLs. Flipkart, Myntra, X/Twitter, Instagram `/p/` posts, shortened links (`fkrt.it`, `amzn.in`, `amzn.to`, `maps.app.goo.gl`), and D2C/brand/review URLs all fail.
2. **Image / Screenshot Audits Fail (`"Screenshot was successfully uploaded to blob"` -> fails in Lens):**
   - `normalizeInput.ts` wraps `fetchGoogleLens` in a `10_000` ms `within()` timeout, whereas Scrapingdog `/google_lens` routinely takes 12–22s. `lens.ts` also omits `exact_matches: true` and doesn't inspect all result arrays/fields or surface real errors.
3. **Amazon API Unavailable -> Replace with Flipkart & Myntra APIs:**
   - Replace live `amazon` routing with Scrapingdog's **Flipkart** (`/flipkart/search`, `/flipkart/product`) and **Myntra** (`/myntra/search`, `/myntra/product`) APIs. Keep `"amazon"` in `SourceKeySchema` and `rawEvidence` as optional legacy support so existing `data/presets/*.json` files remain 100% schema-valid.
4. **Add X (Twitter) Post Scraper API:**
   - Integrate Scrapingdog's **X Post Scraper** (`GET https://api.scrapingdog.com/x/post` with `tweetId` and `parsed: true`) both for direct X/Twitter post URLs and for discovering real X discussions via `/google` (`site:x.com OR site:twitter.com`).
5. **Underhyped / Real Products Returning `"INSUFFICIENT DATA"` & Searching Too Few Sources:**
   - `evidence.ts` marks `comparable = hype.length > 0 && realityCount > 0`, and `excerptsFrom()` ignores YouTube video titles/descriptions (when transcripts are missing), Flipkart/Myntra ratings/reviews, and X posts. As a result, genuinely underhyped or niche products without YouTube captions or AI Overviews return `"INSUFFICIENT DATA"`.

---

## Required Changes

### 1. Shared Wire Contract (`src/types/audit.ts`)
Keep existing presets (`sample-product.json`, `viral-skincare-serum.json`, `viral-budget-earbuds.json`, `viral-aesthetic-cafe.json`) 100% valid while extending the contract:
- Extend `SourceKeySchema` to include `"flipkart"`, `"myntra"`, and `"x"` (alongside `"google_lens"`, `"amazon"`, `"google_maps"`, `"youtube"`, `"google_reddit"`, `"google_ai_overview"`).
- Extend `RouterPlanSchema`:
  - Add optional/nullable `flipkartUrl: z.string().nullable().optional()`, `myntraUrl: z.string().nullable().optional()`, `tweetId: z.string().nullable().optional()` (or carry them cleanly in `RouterPlan` so `collect.ts` passes direct URLs/IDs straight to connectors without extra search calls).
- Extend `realityQuoteSchema.source` to `"amazon" | "flipkart" | "myntra" | "google_maps" | "reddit" | "x"` and `hypeClaim.source` to `"youtube" | "ai_overview" | "social" | "x"`.
- Extend `AuditReportSchema.rawEvidence` with optional `flipkart`, `myntra`, and `x` arrays (`z.array(z.unknown()).optional()`).
- Add TypeScript interfaces for server-side connectors:
  - `NormalizedFlipkartData`: `{ url: string | null; title?: string; brand?: string; price?: string; imageUrl?: string; averageRating?: number; totalRatings?: number; reviews: Review[]; specifications?: Record<string, string> }`
  - `NormalizedMyntraData`: `{ url: string | null; title?: string; brand?: string; price?: string; imageUrl?: string; averageRating?: number; totalRatings?: number; reviews: Review[]; specifications?: Record<string, string> }`
  - `NormalizedXData`: `{ posts: Array<{ tweetId: string; text: string; url: string; author?: string; handle?: string; likes?: number; retweets?: number; views?: number; createdAt?: string; matchedPhrases: string[] }> }`
- Add `flipkart?: NormalizedFlipkartData; myntra?: NormalizedMyntraData; x?: NormalizedXData;` to `AuditEvidence`.

### 2. Scrapingdog Client & Connectors (`src/lib/scrapingdog/*`)
Every Scrapingdog call MUST go through `scrapingdogGet` / `withCache` in `src/lib/cache.ts`. Never expose `SCRAPINGDOG_API_KEY`.
1. **`src/lib/scrapingdog/client.ts`:**
   - Add `"/flipkart/search"`, `"/flipkart/product"`, `"/myntra/search"`, `"/myntra/product"`, and `"/x/post"` to the `Endpoint` union type.
2. **`src/lib/scrapingdog/lens.ts`:**
   - Pass `url: "https://lens.google.com/uploadbyurl?url=" + encodeURIComponent(image)`, `product: true`, `visual_matches: true`, `exact_matches: true`, `country: "in"`, `language: "en"`.
   - Extract candidates defensively across `result.product_results`, `result.visual_matches`, `result.exact_matches`, `result.lens_results`, and `result.knowledge_graph` (falling back to `text(item.title) ?? text(item.name) ?? text(item.snippet)` so matches without a `title` key still yield candidate names).
   - Preserve any `url` on matches so downstream routing can see if Lens found a direct Flipkart/Myntra/Maps link!
3. **`src/lib/scrapingdog/flipkart.ts` (`fetchFlipkartData`):**
   - Endpoint 1: `GET /flipkart/search` with `{ url: "https://www.flipkart.com/search?q=" + encodeURIComponent(query.trim()) }` when no direct `flipkartUrl` is supplied. Extract the top organic product URL (`product_url` / `link` / `url` from `results` / `search_results` / `products`, skipping sponsored entries if flagged).
   - Endpoint 2: `GET /flipkart/product` with `{ url: targetUrl }`.
   - Normalize `product_results` (or top-level response fields): `title`, `brand`, `price` (from `pricing.current_price` / `price` / `current_price`), `imageUrl` (from `images[0]` / `image`), `averageRating` (`rating`), `totalRatings` (`rating_count` / `reviews_count`), `specifications`, and `reviews` (check `reviews`, `customer_reviews`, `top_reviews`, `rating_reviews` arrays for `{ review | text | comment | title, author | user | name, rating, verified | certified_buyer, link | url }`).
4. **`src/lib/scrapingdog/myntra.ts` (`fetchMyntraData`):**
   - Endpoint 1: `GET /myntra/search` with `{ url: "https://www.myntra.com/" + encodeURIComponent(slug) + "?rawQuery=" + encodeURIComponent(query.trim()) }` when no direct `myntraUrl` is supplied. Extract the top matching product URL (`link` / `url` / `landingPageUrl` from `results` / `products` / `search_results`).
   - Endpoint 2: `GET /myntra/product` with `{ url: targetUrl }`.
   - Normalize `title`, `brand`, `price`, `imageUrl`, `averageRating`, `totalRatings`, `specifications`, and any `reviews` / `customer_reviews`. If Myntra search returns no matching items (e.g., electronics/appliances), return `{ url: null, reviews: [] }` cleanly instead of throwing.
5. **`src/lib/scrapingdog/x.ts` (`fetchXData`):**
   - If `tweetId` is provided, call `GET /x/post` with `{ tweetId, parsed: true }` directly.
   - Otherwise, run `GET /google` with `{ query: "(site:x.com OR site:twitter.com) " + query.trim(), country: "in", advance_search: true }` to locate up to 3 `/status/<tweetId>` URLs in `organic_results`, then call `GET /x/post` (`{ tweetId, parsed: true }`) concurrently via `Promise.allSettled()`.
   - Normalize `tweet_id`, `tweet` (text), `post_url`, `profile_name`, `profile_handle`, `likes`, `retweets`, `views`, `created_at`, and scan `tweet` for sponsor/affiliate phrases (`sponsored`, `discount code`, `use my code`, `link in bio`, `paid promotion`, `partnered with`, `#ad`, `affiliate`).
6. **`src/lib/scrapingdog/index.ts`:**
   - Export `fetchFlipkartData`, `fetchMyntraData`, `fetchXData` alongside `fetchGoogleLens`, `fetchGoogleMapsData`, `fetchYouTubeData`, `fetchGoogleRedditAndOverview`, `checkRemainingCredits`, and keep `fetchAmazonData` exported only if needed for backward compatibility.

### 3. Input Normalizer & Screenshot Timeout Fix (`src/lib/ingest/normalizeInput.ts`)
1. **Fix Screenshot Google Lens Timeout & Fallback:**
   - Increase the Lens timeout in `normalizeInput` from `10_000` to `25_000` ms.
   - If `request.imageUrl` is provided:
     - Extract candidate titles and URLs from `fetchGoogleLens(request.imageUrl)`.
     - If Lens returns matches without clean titles, use match `source` / `url` host/path or `request.query` (if user also provided text) before failing!
     - If Lens throws or times out, attach a descriptive failure note rather than silently returning a vague error.
     - If Lens finds a Flipkart, Myntra, or Google Maps URL among top matches, capture that `flipkartUrl` / `myntraUrl` hint!
2. **Support ALL Relevant Links (No More `"This link could not be identified"` Dead Ends):**
   - **Flipkart URLs** (`flipkart.com`, `dl.flipkart.com`, `fkrt.it`): extract product slug from `/<slug>/p/...` + store canonical `flipkartUrl`, pre-tag `entityType: "PRODUCT"`. (For `fkrt.it` / `dl.flipkart.com` short links, safely follow up to 3 HTTPS redirects first, blocking loopback/private/link-local IPs!)
   - **Myntra URLs** (`myntra.com`): extract brand/product slug from URL path + store `myntraUrl`, pre-tag `entityType: "PRODUCT"`.
   - **X / Twitter URLs** (`x.com`, `twitter.com`): regex-extract `status/(\d+)` -> `tweetId`, immediately call `fetchXData({ tweetId })` so Layer 2 has the full post text to identify the hyped product or place!
   - **Amazon URLs** (`amazon.*`, `amzn.in`, `amzn.to`): safely resolve `amzn.*` short links via redirect helper; extract product slug from URL (or `<title>` fallback) and treat as a normal `PRODUCT` query routed to Flipkart/Myntra/YouTube/X/Reddit/AI Overview (since Amazon API is unavailable).
   - **Google Maps URLs** (`google.*/maps/...`, `maps.google.*`, `maps.app.goo.gl`, `goo.gl/maps`): resolve shortened Maps links safely via redirect helper; extract place name from `/maps/place/<name>` or `?q=<name>` -> pre-tag `entityType: "PLACE"`.
   - **YouTube / Shorts** (`youtube.com`, `youtu.be`): keep `/shorts/`, `/watch?v=`, `youtu.be/`, and also support `/live/<id>`. If `fetchYouTubeData` transcript is empty, still use `video.title` + `video.description` (or YouTube oEmbed `https://www.youtube.com/oembed?url=...&format=json` lightweight fallback if Scrapingdog returns no title) so video links never dead-end!
   - **Instagram** (`instagram.com`): support `/reel/`, `/reels/`, `/p/`, `/tv/`. Keep the 4s `og:title`/`og:description` fetch; on login wall, emit `upload_screenshot` fallback as before.
   - **Any Other Public Product/Place HTTP(S) URL (D2C brand page, Nykaa, Meesho, Zomato, blog, etc.):**
     - Instead of returning `enterName("This link could not be identified...")`, perform a safe (4s timeout, HTTPS/HTTP only, SSRF-safe public host check, max 128 KB head read) fetch for `<title>` / `og:title` / `og:description`, or fall back to readable words from the URL hostname + path slug so the audit actually runs!

### 4. Multi-Source Router, Evidence Scoring & SSE Route (`src/lib/ai/*`, `src/app/api/audit/*`)
1. **`src/lib/ai/router.ts`:**
   - Replace `"amazon"` with `"flipkart"` and `"myntra"` + `"x"`:
     - `PRODUCT` allowed sources: `["flipkart", "myntra", "youtube", "x", "google_reddit", "google_ai_overview"]`.
     - `PLACE` allowed sources: `["google_maps", "youtube", "x", "google_reddit", "google_ai_overview"]`.
   - Deterministic fallback and LLM prompt MUST select a broad set (not just 1–2 sources):
     - Products: always include `flipkart`, `youtube`, `x`, `google_reddit`, `google_ai_overview`, plus `myntra` for fashion/apparel/beauty/skincare/footwear/accessories/lifestyle or ambiguous products (or include `myntra` when `myntraUrl` is present).
     - Places: `google_maps`, `youtube`, `x`, `google_reddit`, `google_ai_overview`.
   - Preserve `flipkartUrl`, `myntraUrl`, `tweetId`, `videoId` in `RouterPlan`.
2. **`src/lib/ai/evidence.ts` & `src/lib/ai/synthesize.ts`:**
   - Extract reality excerpts from **Flipkart** reviews (`source: "flipkart"`), **Myntra** reviews (`source: "myntra"`), **Google Maps** reviews (`source: "google_maps"`), **Reddit** threads (`source: "reddit"`), and **X posts** (`source: "x"` — include X posts on reality/community side unless flagged as promotional/sponsored, or make X posts available with `author`, `url`, and engagement context!).
   - Extract hype/claim excerpts from **YouTube** transcripts **AND** YouTube video `title` / `description` (when transcript is empty or short, so videos without captions still contribute claims!), **AI Overview**, and sponsored **X posts**.
   - **Fix `"INSUFFICIENT DATA"` for genuine / underhyped products:**
     - Compute `rating` from `evidence.flipkart?.averageRating ?? evidence.myntra?.averageRating ?? evidence.maps?.rating ?? evidence.amazon?.averageRating` (falling back to individual review ratings if present).
     - Compute `realityCount` including Flipkart, Myntra, Maps, Reddit, and X community excerpts.
     - Do **NOT** require `hype.length > 0` to give a verdict when real-world evidence exists! Specifically:
       - Mark `comparable = (hype.length > 0 && realityCount > 0) || realityCount >= 2 || (realityCount >= 1 && rating !== undefined)`.
       - Only output `"INSUFFICIENT DATA"` when total evidence is truly empty/insufficient (e.g., `realityCount === 0` and no `rating`, or `< 2` total excerpts with no `rating`).
       - When a genuine/underhyped product has solid ratings/reviews/Reddit/X feedback and little/no promotional hype (`hype.length === 0` or low promotional cues), compute `hypeScore` realistically (e.g., `35`–`50` when unhyped) and evaluate `LEGIT HYPE` vs `MIXED REALITY` vs `OVERHYPED` accurately!
   - Update `sourceCounts`, `sourceStatus` notes (Flipkart, Myntra, X, Maps, YouTube, Reddit, AI Overview, Lens), and `rawEvidence` (`flipkart`, `myntra`, `x`, `maps`, `youtube`, `reddit`, `aiOverview`, plus `amazon` if present).
   - Use `evidence.flipkart?.imageUrl ?? evidence.myntra?.imageUrl ?? evidence.amazon?.imageUrl` for `report.imageUrl`.
3. **`src/app/api/audit/collect.ts` & `src/app/api/audit/route.ts`:**
   - Wire `flipkart`, `myntra`, and `x` into `collect()` via `Promise.allSettled()`, streaming live `stage` events as each completes.
   - Increase `sourceDeadline` slightly if needed within Vercel's 60s `maxDuration` (e.g., `Date.now() + 48_000` with `25_000` ms Lens budget during ingest, or `deadline - Date.now()` bounded cleanly) so Lens + parallel collection + 8s synthesis comfortably fit inside 60s.
   - If `fetchMyntraData` returns `{ url: null, reviews: [] }` (e.g. non-fashion electronics query not sold on Myntra), mark `myntra` stage as `"skipped"` (`"No matching Myntra listing."`) rather than `"failed"`.
   - Surface real Lens diagnostics in `stage` events if Lens fails/times out.

### 5. Frontend UI Updates (`src/components/*`, `src/hooks/*`)
Update UI components strictly to stay aligned with the expanded `SourceKey` & `rawEvidence`:
- **`src/components/auditDisplay.ts`:**
  - Add `flipkart: "Flipkart"`, `myntra: "Myntra"`, `x: "X (Twitter)"` to `sourceNames`.
  - Update `describeInput()` to badge `Flipkart Link`, `Myntra Link`, `X / Twitter Post` (and `Amazon Link`, `Google Maps Link`, `YouTube Short`, `YouTube Video`, `Instagram Reel`, `Web Link`).
- **`src/components/ContradictionCard.tsx`:**
  - Add labels for `"flipkart"`, `"myntra"`, `"x"` in quote source badges and `"x"` in `claimSource`.
- **`src/components/EvidenceDrawer.tsx`:**
  - Update `tabs` to show `Flipkart`, `Myntra`, `Maps`, `YouTube`, `X`, `Reddit`, `AI Overview` (and include `Amazon` when `report.rawEvidence.amazon` is populated, such as in saved demo presets!).
  - Filter `sourceStatus` grid cleanly so legacy `"amazon"` shows only when `status !== "skipped"` (or when present in a preset) instead of showing an unused `"amazon: skipped"` pill on every live Flipkart/Myntra audit.
- **`src/components/SmartOmnibox.tsx`:**
  - When a user attaches a screenshot AND/OR has text in the box, preserve `query` as fallback context alongside `imageUrl`.

---

## Verification & Local Commit Checklist

1. Update existing tests and add new offline mocked tests (0 Scrapingdog credits) covering:
   - Flipkart search + product normalizer (`flipkart.ts`)
   - Myntra search + product normalizer & graceful empty-listing skip (`myntra.ts`)
   - X Post Scraper direct `tweetId` + Google SERP discovery (`x.ts`)
   - Google Lens 25s ingest timeout + `exact_matches` / multi-field parsing (`lens.ts`, `normalizeInput.ts`)
   - Link normalization for Flipkart, Myntra, X, shortened redirects, and generic D2C/product web pages (`normalizeInput.ts`)
   - Underhyped / captionless product synthesis returning a real verdict (`LEGIT HYPE` / `MIXED REALITY`) instead of `INSUFFICIENT DATA` (`synthesize.ts` / `pipeline.test.ts`)
2. Run:
   - `npm run typecheck`
   - `npm run lint`
   - `npm test`
   - `npm run build`
3. Verify `git status` and commit all changes **locally on `main`** (`git commit`).
4. **STOP before `git push`** and report the commit hash and changed files so Antigravity can review before pushing to `origin/main`.
