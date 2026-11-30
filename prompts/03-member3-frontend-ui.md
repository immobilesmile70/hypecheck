# Prompt 03: Frontend UI/UX, Smart Omnibox & Interactive Audit Experience (Member 3)

You are **Member 3 (Frontend UI/UX Engineer)** working on branch `feat/frontend-ui` in the **HYPECHECK** repository.

## Mandatory First Step: Apply Attached Frontend Design / Taste Skill
Before writing a single line of CSS or JSX, **read and strictly follow the attached frontend design / taste skill** provided in your context.
- Reject generic AI SaaS templates (no purple/indigo gradient blobs, no bland generic bento grids, no cookie-cutter cards or stock placeholder fluff).
- Craft a sharp, intentional, high-contrast **editorial-investigative dark-mode interface** (think forensic consumer watchdog meets modern precision instrumentation) with purposeful typography, crisp hairline borders, subtle tactile button feedback (`scale(1.03)` / `scale(0.97)` transitions), smooth scroll fade masks where lists scroll, and clear visual hierarchy so judges immediately grasp the verdict within 3 seconds.

Read `AGENTS.md` and `src/types/audit.ts` first. Strictly stay inside your owned directories (`src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`, `src/components/*`, `src/hooks/*`).

## Primary Responsibilities

### 1. SSE Audit Client Hook (`src/hooks/useAuditStream.ts`)
- Connect via `fetch("/api/audit", { method: "POST", ... })` and read the `ReadableStream` line-by-line parsing `data: <JSON>` into `AuditStreamEvent` objects (do not use `EventSource` since we POST JSON payloads).
- Manage clean state:
  - `status`: `"idle" | "uploading" | "streaming" | "fallback" | "complete" | "error"`
  - `stages`: ordered live progress array (`stage`, `status`, `detail`, `source`)
  - `routerPlan`: `RouterPlan | null` (displays detected `PRODUCT` or `PLACE` + chosen APIs live)
  - `fallbackPrompt`: `{ reason: string; suggestedAction: string } | null` (for Instagram Reel fallback)
  - `report`: `AuditReport | null`
  - `error`: `string | null`
- Support `AbortController` so starting a new search cancels any in-flight stream cleanly.

### 2. View 1 — The Smart Omnibox (`src/components/SmartOmnibox.tsx`)
Build a single, zero-friction entry bar that handles every input seamlessly:
- **Auto-detect badge:** As the user types or pastes, visually detect and badge the input type (`Amazon Link`, `Google Maps Link`, `YouTube Short`, `Instagram Reel`, `Product / Place Text`, or `Screenshot Attached`).
- **Screenshot input:** Support **click-to-upload**, **drag-and-drop**, AND **Ctrl+V / Cmd+V clipboard paste** directly into the Omnibox! Show an instant thumbnail preview, upload via `POST /api/upload` to obtain `imageUrl`, then launch `/api/audit`.
- **Instant Demo Chips:** Directly below the Omnibox, render 3 crisp one-click chips mapped to Member 1's pre-cached presets (`viral-skincare-serum`, `viral-budget-earbuds`, `viral-aesthetic-cafe`) tagged as `Product` or `Place` so live demos work even on shaky venue Wi-Fi.
- **Graceful Instagram Fallback Banner:** If the stream emits `fallback_required` (e.g., Meta blocked an Insta Reel link), smoothly slide open an inline dropzone prompting *"Instagram blocked direct access — drop or paste a screenshot of the reel here"* without losing context.

### 3. View 2 — Live Pipeline Stepper (`src/components/PipelineStepper.tsx`)
Scraping takes 10–15 seconds—turn that wait into the coolest part of the demo:
- Display the detected entity pill (`PRODUCT` vs `PLACE`) and active Scrapingdog API badges (`Google Lens`, `Amazon`, `Google Maps`, `YouTube`, `Reddit`, `AI Overview`) as soon as the `router` event arrives.
- Animate each stage transitioning live from `running` -> `done` / `skipped` / `error` with concise status details (*"Pulled 18 verified critical Amazon reviews"*, *"Parsed YouTube transcript + flagged 2 sponsor cues"*).

### 4. View 3 — The Reality Audit Report (`src/components/AuditReportView.tsx`)
Structure results for instant scannability above the fold:
1. **Verdict Hero & Hype Gap Meter:**
   - Bold verdict stamp (`OVERHYPED`, `MIXED REALITY`, `LEGIT HYPE`, `INSUFFICIENT DATA`), entity badge (`PRODUCT` / `PLACE`), cached vs. live indicator, and crisp 1-sentence executive takeaway.
   - Visual side-by-side **Hype Score vs. Reality Score** gauge showing the numeric **Hype Gap Delta** (`-42 pts`).
   - **Sponsor / Shill Alert Strip:** If `sponsorSignals.detected` is true, highlight the matched phrases (`"use my code"`, `"sponsored"`) and flagged creator names.
2. **Split Contradiction Cards (`src/components/ContradictionCard.tsx`) — The Centerpiece:**
   - Two-column forensic layout per aspect (e.g., *Battery Life*, *Service & Value*):
     - **Left Column ("THE HYPE"):** Exact creator/AI quote, source badge, sponsor flag if detected, and a **clickable timestamp button** (`▶ 04:18`) when `videoId` and `timestampSec` exist.
     - **Right Column ("THE REALITY"):** Severity indicator, deterministic stat badge (e.g., `"Flagged in 42% of critical reviews"`), and verbatim Amazon / Google Maps / Reddit quotes with verified/star badges and outbound source links.
   - **Embedded YouTube Timestamp Drawer/Modal:** Clicking any `▶ MM:SS` timestamp badge opens a clean embedded YouTube iframe (`https://www.youtube.com/embed/${videoId}?start=${timestampSec}&autoplay=1`) right inside the UI so judges watch the exact hyped claim next to the contradicting buyer reviews.
3. **Recurring Red Flags & "Buy / Visit Instead" Alternatives:**
   - Compact two-column section pairing top complaint frequencies with concrete Reddit-recommended alternatives (clickable to launch a fresh HYPECHECK audit on that alternative!).
4. **Source Health & Raw Evidence Drawer (`src/components/EvidenceDrawer.tsx`):**
   - Show exact status pills for each Scrapingdog API (`ok`, `cached`, `failed`, `skipped`) so partial failures degrade transparently.
   - Collapsible tabbed raw evidence viewer (`Amazon`, `Maps`, `YouTube`, `Reddit`, `AI Overview`) proving zero hallucinations.

## Verification Before Committing
1. Test the entire UI flow against the skeleton `/api/audit` SSE route AND with simulated `error` / `fallback_required` / `PLACE` / `PRODUCT` states.
2. Verify responsive layout on both desktop projector resolution (`1280x720` / `1440x900`) and mobile viewport (`390x844`).
3. Confirm keyboard paste (`Ctrl+V` screenshot) and YouTube timestamp embed playback work cleanly.
4. Run `npm run typecheck`, `npm run lint`, and `npm run build` with zero errors before pushing to `feat/frontend-ui`.