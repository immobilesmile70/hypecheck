# Prompt 05: Finish WIP Live Integration Fixes on `wip/live-fixes-flipkart-myntra-x-lens`

You are picking up a **work-in-progress branch** (`wip/live-fixes-flipkart-myntra-x-lens`) in the **HYPECHECK** repository. Read `AGENTS.md` and `prompts/04-live-fixes-flipkart-myntra-x-lens.md` for full background.

**CRITICAL GIT RULES:**
- Work on `wip/live-fixes-flipkart-myntra-x-lens` (`git checkout wip/live-fixes-flipkart-myntra-x-lens`).
- Commit your finished changes locally on this branch (or push to `wip/live-fixes-flipkart-myntra-x-lens`), and **DO NOT push directly to `main`**—Antigravity will review, test, and merge into `main`.

---

## Current State (Already Implemented)

Most of Prompt 04 is already implemented and **passes `npm run typecheck` and `npm run lint`**:
- `src/types/audit.ts`: Added `flipkart`, `myntra`, `x` to `SourceKeySchema`, `RouterPlanSchema`, `AuditReportSchema`, and `AuditEvidence` while keeping legacy `amazon` presets valid.
- `src/lib/scrapingdog/`: Added `flipkart.ts`, `myntra.ts`, `x.ts`, `marketplace.ts`, updated `client.ts`, `index.ts`, and hardened `lens.ts` (`exact_matches: true`, 25s timeout, multi-field extraction).
- `src/lib/ingest/`: Added `publicPage.ts` (SSRF-safe redirect & `<head>` metadata reader) and updated `normalizeInput.ts` (25s Lens timeout, Flipkart/Myntra/X/Amazon/Maps/YouTube/IG/generic URL handling).
- `src/lib/ai/` & `src/app/api/audit/`: Updated `router.ts`, `evidence.ts`, `synthesize.ts`, `collect.ts`, and `route.ts` to replace `amazon` with `flipkart` + `myntra` + `x`, include YouTube titles/descriptions, and reduce false `"INSUFFICIENT DATA"` verdicts.
- `src/components/` & `src/hooks/`: Updated `auditDisplay.ts`, `ContradictionCard.tsx`, `EvidenceDrawer.tsx`, `SmartOmnibox.tsx`, `useAuditStream.ts`, and `useAuditStream.test.ts`.

---

## Leftover Tasks You Must Finish

### 1. Fix the 4 Failing Tests & Update Mocks in `src/app/api/audit/pipeline.test.ts`
Currently `npm test` fails 4 tests in `src/app/api/audit/pipeline.test.ts`:
1. **Update `vi.mock("@/lib/scrapingdog", ...)`** at the top of `pipeline.test.ts` to mock `fetchFlipkartData`, `fetchMyntraData`, and `fetchXData` alongside the existing mocks (`fetchAmazonData` is no longer called by `collect.ts`).
2. **Prevent live network calls during unit tests:** Mock `@/lib/ingest/publicPage` (or `readPublicPage`) in `pipeline.test.ts` so `normalizeInput` tests for `amazon.in/dp/...` and generic/spoofed URLs (`instagram.com.example.org`) never perform real DNS/HTTPS requests in Vitest.
3. **Update the 4 outdated assertions in `pipeline.test.ts`:**
   - Line ~79 (`https://instagram.com.example.org/reel/xyz`): now resolves as a generic public web page (`kind: "ready"`) rather than `"fallback"`, while real `instagram.com` still bounds to 1 fetch to `https://www.instagram.com/reel/xyz/`.
   - Line ~108 (`emits completed source frames...`): expects the current selected APIs (`google_maps`, `youtube`, `x`, `google_reddit`, `google_ai_overview`) and mocks `fetchXData` cleanly; remove the stale `expect(connectors.fetchAmazonData).not.toHaveBeenCalled()`.
   - Lines ~118 & ~123 (`routeAudit` tests): expect the updated `selectedApis` including `"x"`, `"google_reddit"`, `"google_ai_overview"`.

### 2. Add Offline Unit Tests for New Connectors & Edge Cases (0 Scrapingdog Credits)
1. **`src/lib/scrapingdog/connectors.test.ts`:**
   - `fetchFlipkartData`: `/flipkart/search` skipping sponsored listings -> `/flipkart/product` normalization (title, brand, price, rating, ratingCount, imageUrl, certified-buyer reviews, specifications), plus direct `flipkartUrl` reuse (1 call).
   - `fetchMyntraData`: `/myntra/search` -> `/myntra/product` normalization, plus empty search results returning `{ url: null, reviews: [] }` cleanly.
   - `fetchXData`: direct `tweetId` -> `/x/post`, plus `/google` `(site:x.com OR site:twitter.com)` discovery -> `/x/post` with sponsor phrase detection (`#ad`, `use my code`).
   - `fetchGoogleLens`: verify `exact_matches: true`, `country: "in"`, `language: "en"`, `knowledge_graph` / `name` / `snippet` extraction, and sanitized error propagation when `data.error` is returned.
2. **`src/app/api/audit/pipeline.test.ts`:**
   - Link normalization tests for Flipkart (`flipkart.com/.../p/...`), Myntra (`myntra.com/.../12345/buy`), X (`x.com/.../status/12345`), shortened links (`fkrt.it`, `maps.app.goo.gl`) via mocked `readPublicPage`, and generic D2C product pages.
   - Screenshot ingest tests: Lens match returning `flipkartUrl`/`myntraUrl` hint, Lens failure falling back to typed `query` when present (`hints.lensFailure`), and Lens error emitted as `google_lens` `error` stage when no `query` exists.
   - Synthesis test: genuine/underhyped product with Flipkart/Myntra reviews + Reddit/X and **no YouTube transcripts or AI Overview** returns a real verdict (`LEGIT HYPE` or `MIXED REALITY`), NOT `"INSUFFICIENT DATA"`.

### 3. Verify Edge Cases in `src/lib/ai/evidence.ts` & `src/lib/ingest/publicPage.ts`
- Confirm that if Flipkart/Myntra returns a real listing with `averageRating` (e.g., `4.4`) and YouTube returns title/description (or `realityCount === 0` with `rating !== undefined` and `hype.length > 0`), `comparable` in `evidence.ts` doesn't unnecessarily fall back to `"INSUFFICIENT DATA"` when evidence exists.
- Confirm `npm run build` succeeds cleanly (including Next.js server/client component bundling with `node:dns` / `node:net` in `publicPage.ts` remaining strictly server-only).

### 4. Final Verification Commands (All Must Pass)
Run in order:
1. `npm run typecheck`
2. `npm run lint`
3. `npm test`
4. `npm run build`

Then verify `git status` is clean and commit on `wip/live-fixes-flipkart-myntra-x-lens` (push to `wip/live-fixes-flipkart-myntra-x-lens` if desired, never to `main`).
