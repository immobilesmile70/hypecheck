# Prompt 00: Initial Project Skeleton & Locked Contract (For Member 1)

You are initializing the **HYPECHECK** Next.js (App Router) + TypeScript hackathon repository on `main` so that **Antigravity** can evaluate the clean initial skeleton before 3 team members branch out in parallel.

Read `AGENTS.md` and `README.md` first and adhere strictly to all architectural rules.

## Objective
Scaffold the complete project skeleton, lock the shared TypeScript contract (`src/types/audit.ts`), create stubbed interfaces for every module boundary, and verify that `npm run typecheck` and `npm run build` succeed cleanly on the first commit.

## Required Deliverables

### 1. Project & Tooling Setup
- Initialize Next.js (App Router, TypeScript, Tailwind CSS, `src/` directory, ESLint).
- Install core dependencies: `zod`, `lucide-react`, `@vercel/blob`, `@upstash/redis`.
- Add `"typecheck": "tsc --noEmit"` to `package.json` scripts.
- Create `.env.example` matching `README.md` and ensure `.env.local` is in `.gitignore`.
- Create `next.config.ts` allowing remote images (`images: { unoptimized: true }`) so scraped product thumbnails and Vercel Blob screenshots render without domain errors during the hackathon.

### 2. Shared Contract (`src/types/audit.ts`) — Single Source of Truth
Create `src/types/audit.ts` with clean, documented TypeScript types AND matching Zod schemas where runtime validation is needed:
- `EntityType = "PRODUCT" | "PLACE"`
- `InputMode = "text" | "url" | "screenshot"`
- `SourceKey = "google_lens" | "amazon" | "google_maps" | "youtube" | "google_reddit" | "google_ai_overview"`
- `AuditRequest`: `{ inputType: InputMode; query?: string; imageUrl?: string; presetId?: string; forceLive?: boolean }`
- `RouterPlan`: `{ entityName: string; entityType: EntityType; locationHint: string | null; asin: string | null; videoId: string | null; selectedApis: SourceKey[]; queries: { primary: string; reddit: string; youtube: string; maps?: string } }`
- `AuditStreamEvent` (discriminated union for SSE):
  - `{ type: "stage"; stage: string; status: "running" | "done" | "skipped" | "error"; detail: string; source?: SourceKey }`
  - `{ type: "router"; plan: RouterPlan }`
  - `{ type: "fallback_required"; reason: string; suggestedAction: "upload_screenshot" | "enter_name" }`
  - `{ type: "result"; report: AuditReport }`
  - `{ type: "error"; message: string }`
- `ContradictionItem`: `{ id: string; aspect: string; severity: "high" | "medium" | "low"; hypeClaim: { quote: string; source: "youtube" | "ai_overview" | "social"; author?: string; url?: string; videoId?: string; timestampSec?: number; sponsoredSignal?: boolean }; realityCheck: { summary: string; statLabel?: string; quotes: Array<{ text: string; source: "amazon" | "google_maps" | "reddit"; rating?: number; verified?: boolean; url?: string; author?: string }> } }`
- `AuditReport`:
  - `id: string`, `entityName: string`, `entityType: EntityType`, `imageUrl?: string`, `cached: boolean`, `generatedAt: string`
  - `verdictLabel: "OVERHYPED" | "MIXED REALITY" | "LEGIT HYPE" | "INSUFFICIENT DATA"`
  - `verdictSummary: string`
  - `scores: { hypeScore: number; realityScore: number; hypeGap: number; confidence: number }`
  - `sponsorSignals: { detected: boolean; matchedPhrases: string[]; flaggedCreators: string[] }`
  - `contradictions: ContradictionItem[]`
  - `redFlags: Array<{ label: string; frequency: string; source: SourceKey }>`
  - `alternatives: Array<{ name: string; reason: string; sourceUrl?: string }>`
  - `sourceStatus: Record<SourceKey, { status: "ok" | "skipped" | "failed" | "cached"; count: number; note?: string }>`
  - `rawEvidence: { amazon?: unknown[]; maps?: unknown[]; youtube?: unknown[]; reddit?: unknown[]; aiOverview?: unknown }`
- Also define normalized scraper output interfaces (`NormalizedAmazonData`, `NormalizedMapsData`, `NormalizedYouTubeData`, `NormalizedRedditData`, `NormalizedAiOverviewData`, `NormalizedLensData`) so Member 1 and Member 2 compile cleanly against the exact same function signatures.

### 3. Clean Stubbed Module Boundaries (So All 3 Devs Can Start Immediately)
Create minimal compiling stubs with explicit `TODO` markers and JSDoc signatures:
- `src/lib/cache.ts` (cache helper interface `withCache<T>(key, ttlSec, fetcher)`)
- `src/lib/scrapingdog/client.ts` (base fetch wrapper + credit-check helper stub)
- `src/lib/scrapingdog/index.ts` (exports typed stub functions: `fetchGoogleLens`, `fetchGoogleRedditAndOverview`, `fetchAmazonData`, `fetchGoogleMapsData`, `fetchYouTubeData`)
- `data/presets/index.ts` + 1 minimal mock `AuditReport` fixture (`sample-product.json`) so Frontend can render immediately.
- `src/lib/ingest/normalizeInput.ts` (stub)
- `src/lib/ai/router.ts` & `src/lib/ai/synthesize.ts` (stubs)
- `src/app/api/upload/route.ts` (stub with `export const runtime = "nodejs";`)
- `src/app/api/audit/route.ts` (working SSE stub that streams 3 simulated stages and emits the sample `AuditReport` fixture, with `export const runtime = "nodejs"; export const maxDuration = 60;`)
- `src/app/api/health/route.ts` (returns `{ ok: true, mode: "skeleton" }`)
- `src/app/page.tsx` (minimal placeholder shell that proves SSE connection to `/api/audit` works)

## Verification Before Finishing
1. Run `npm run typecheck`, `npm run lint`, and `npm run build`.
2. Ensure zero TypeScript `any` in `src/types/audit.ts`.
3. Summarize the created file tree and explicitly confirm the repo is ready for Antigravity's initial skeleton evaluation and 3-way branching.