# HYPECHECK — End-to-End Verification & Demo Test Checklist

Use this checklist to verify HYPECHECK locally and on Vercel Preview/Production while conserving Scrapingdog free-tier credits.

---

## 1. Automated CI / Local Checks (0 Credits)

Run from the repository root (`d:\Web Projects\hypecheck`):

- [ ] `npm run typecheck` passes with zero errors (`tsc --noEmit`).
- [ ] `npm run lint` passes with zero errors (`eslint .`).
- [ ] `npm test` passes the connector, cache, upload, audit pipeline, stream and evidence card tests with mocked providers.
- [ ] `npm run build` completes cleanly (`next build`).
- [ ] Confirm no secrets use `NEXT_PUBLIC_*` and `.env.local` is not tracked by Git (`git status`).

---

## 2. Offline / Demo-Mode UI Verification (`ENABLE_LIVE_SCRAPING=false`, 0 Credits)

Start locally (`npm run dev`) or open your Vercel URL before enabling live scraping:

- [ ] `GET /api/health` returns `200 OK` with `{ "ok": true, "mode": "demo" }` (or `"live"` when enabled).
- [ ] **Landing Page & Featured Card:**
  - [ ] Home page loads with zero Scrapingdog network requests on mount.
  - [ ] Sliding the divider left reveals three illustrative oats reviews. **Open featured investigation** opens the `fine-oats` report.
- [ ] **All 3 Demo Chips (Zero-Credit Safety Net):**
  - [ ] **Oats** (`fine-oats`) -> `PRODUCT`, `MIXED REALITY`, Hype Gap `+29 pts`, Sponsor signal `"use my code"`, linked oats recipe chapter in the evidence drawer.
  - [ ] **Budget earbuds** (`viral-budget-earbuds`) -> `PRODUCT`, `OVERHYPED`, Hype Gap `+46 pts`, Sponsor signal `"discount code"`.
  - [ ] **Aesthetic café** (`viral-aesthetic-cafe`) -> `PLACE`, `OVERHYPED`, Hype Gap `+42 pts`, Sponsor signal `"partnered with"`.
- [ ] **YouTube Timestamp Modal:**
  - [ ] Clicking any timestamp chip (`▶ MM:SS`) opens the modal with the embedded YouTube player at `?start=<sec>&autoplay=1` plus an **Open on YouTube** fallback link.
  - [ ] Closing the modal (`X` button or `Esc`) stops playback.
- [ ] **Interactive Report Features:**
  - [ ] Clicking an item under **Buy instead / Visit instead** starts a new audit for that alternative.
  - [ ] **Source health** shows only successful or cached sources with evidence.
  - [ ] The evidence drawer offers a tab for each populated source. Click a tab or use `ArrowLeft`, `ArrowRight`, `Home`, and `End` to read its cards. A report with no records has no drawer.
  - [ ] While an audit runs, the scan indicator and active stages are visible. With reduced motion enabled, the indicators are static.
  - [ ] Clicking **New audit** or **HYPECHECK** logo cancels any active stream and returns to the idle landing state.
- [ ] **Responsive & Accessibility Checks:**
  - [ ] Desktop projector (`1280×720` / `1440×900`): clean 2-column contradiction layout, no horizontal overflow.
  - [ ] Mobile (`390×844`): Omnibox, demo chips, verdict meters, and split cards stack cleanly.
  - [ ] **Method** dialog opens and closes via keyboard/click.

---

## 3. Screenshot Upload & Vercel Blob Verification (0 Scrapingdog Credits)

Requires `BLOB_READ_WRITE_TOKEN` configured in `.env.local` / Vercel:

- [ ] **Missing token check (if testing without Blob):** `POST /api/upload` returns `503` with a clear `BLOB_READ_WRITE_TOKEN` setup error.
- [ ] **Valid image upload:**
  - [ ] Click paperclip button to attach a `.png`, `.jpg`, or `.webp` (< 5 MB) -> preview thumbnail renders (`Screenshot Attached` badge).
  - [ ] Drag-and-drop an image onto the Omnibox -> preview thumbnail renders.
  - [ ] Copy an image to clipboard and press `Ctrl+V` / `Cmd+V` inside the Omnibox -> preview thumbnail renders.
  - [ ] Submitting triggers `POST /api/upload`, returns `{ imageUrl }`, and the returned `blob.url` opens publicly in an incognito browser tab (required for Google Lens).
- [ ] **Invalid upload rejection:**
  - [ ] File > 5 MB returns `413`.
  - [ ] Non-image or spoofed MIME file (e.g., `.svg` or renamed `.txt`) fails magic-byte check (`415`).

---

## 4. Live Scrapingdog + OpenRouter + Redis Integration Tests

> **Credit tip:** Run **1** query per category below, then immediately re-run the **exact same query** to confirm Upstash Redis serves a cache hit (`0` extra Scrapingdog credits).

Set `ENABLE_LIVE_SCRAPING=true` in `.env.local` or Vercel, and verify `/api/health` returns `{ "ok": true, "mode": "live" }`:

- [ ] **0-Credit Balance Check:** Optionally verify Scrapingdog credits via `node -e` / account dashboard before running live queries.
- [ ] **Omnibox Auto-Detection Badges (before submit):**
  - [ ] Plain text -> `Product / Place Text`
  - [ ] `https://www.amazon.in/dp/...` -> `Amazon Link`
  - [ ] `https://www.google.com/maps/place/...` -> `Google Maps Link`
  - [ ] `https://www.youtube.com/shorts/...` -> `YouTube Short`
  - [ ] `https://www.youtube.com/watch?v=...` -> `YouTube Video`
  - [ ] `https://www.instagram.com/reel/...` -> `Instagram Reel`
- [ ] **Live Flow 1 — Product Text or Amazon URL:**
  - [ ] Submit a product name (e.g., `Boat Airdopes 141`) or full Amazon `.in` product URL.
  - [ ] Product audit activity updates as sources return. Check Amazon listing details and customer reviews, and check Instamart price and stock when a matching grocery or personal care listing is available.
  - [ ] Report renders real `rawEvidence` records, deterministic scores, and `cached: false` on first run.
  - [ ] Re-running the same query completes faster with Redis cache hits (0 additional Scrapingdog credits).
- [ ] **Live Flow 2 — Place Text or Google Maps URL:**
  - [ ] Submit a cafe/restaurant + city (e.g., `Third Wave Coffee Koramangala Bangalore`) or full `/maps/place/...` URL.
  - [ ] `PipelineStepper` displays `PLACE` + `Google Maps` (instead of `Amazon`).
  - [ ] Low-rated Google Maps reviews appear in `rawEvidence.maps` and contradictions/red flags.
- [ ] **Live Flow 3 — YouTube / YouTube Shorts URL:**
  - [ ] Submit a YouTube review or Shorts link (`youtube.com/shorts/<id>`).
  - [ ] `normalizeInput` resolves the original video first so Layer 2 routes accurately to `PRODUCT` or `PLACE`.
  - [ ] Contradiction cards preserve clickable `▶ MM:SS` timestamps from that video.
- [ ] **Live Flow 4 — Instagram Reel Fallback -> Screenshot -> Google Lens:**
  - [ ] Submit an Instagram Reel URL (`https://www.instagram.com/reel/...`).
  - [ ] When Instagram blocks metadata, UI smoothly shows the inline fallback banner (*"Instagram blocked direct caption access..."*) with **Choose a reel screenshot** (no crash, no `error` state).
  - [ ] Upload/paste a screenshot of the product/place from the Reel -> `/api/upload` -> Google Lens identifies candidates -> full audit completes.
- [ ] **Partial Failure Resilience:**
  - [ ] If one source is empty or times out, the API retains its diagnostic in `sourceStatus`. The report displays the evidence from the remaining successful sources.

---

## 5. Vercel Deployment Readiness Sign-Off

- [ ] Vercel Project connected to `immobilesmile70/hypecheck` (`main` branch).
- [ ] Vercel Blob store attached (`BLOB_READ_WRITE_TOKEN` present in Production, Preview, Development).
- [ ] Upstash Redis store attached (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` present in all environments).
- [ ] `SCRAPINGDOG_API_KEY`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`, and `ENABLE_LIVE_SCRAPING=true` set in Vercel Environment Variables and redeployed.
- [ ] Function logs confirm `/api/audit` streams SSE chunks cleanly within the 60s `maxDuration` limit (`curl -N` test on Preview/Production URL).
