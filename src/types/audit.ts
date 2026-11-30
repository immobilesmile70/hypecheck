import { z } from "zod";

/** Shared wire contract for the API, saved presets, and browser. */
export const EntityTypeSchema = z.enum(["PRODUCT", "PLACE"]);
export const InputModeSchema = z.enum(["text", "url", "screenshot"]);
export const SourceKeySchema = z.enum([
  "google_lens", "amazon", "flipkart", "myntra", "swiggy_instamart", "x", "google_maps", "youtube", "google_reddit", "google_ai_overview",
]);
export type EntityType = z.infer<typeof EntityTypeSchema>;
export type InputMode = z.infer<typeof InputModeSchema>;
export type SourceKey = z.infer<typeof SourceKeySchema>;

const imageInputUrl = z.union([
  z.url(),
  z.string().regex(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/).max(7_500_000),
]);

export const AuditRequestSchema = z.object({
  inputType: InputModeSchema,
  query: z.string().optional(),
  imageUrl: imageInputUrl.optional(),
  presetId: z.string().min(1).optional(),
  forceLive: z.boolean().optional(),
});
export type AuditRequest = z.infer<typeof AuditRequestSchema>;

export const RouterPlanSchema = z.object({
  entityName: z.string(),
  entityType: EntityTypeSchema,
  locationHint: z.string().nullable(),
  asin: z.string().nullable(),
  videoId: z.string().nullable(),
  flipkartUrl: z.string().nullable().optional(),
  myntraUrl: z.string().nullable().optional(),
  tweetId: z.string().nullable().optional(),
  selectedApis: z.array(SourceKeySchema),
  queries: z.object({
    primary: z.string(), reddit: z.string(), youtube: z.string(), maps: z.string().optional(),
  }),
});
export type RouterPlan = z.infer<typeof RouterPlanSchema>;

const realityQuoteSchema = z.object({
  text: z.string(),
  source: z.enum(["amazon", "flipkart", "myntra", "swiggy_instamart", "google_maps", "reddit", "x", "youtube"]),
  rating: z.number().optional(),
  verified: z.boolean().optional(),
  url: z.url().optional(),
  author: z.string().optional(),
});

export const ContradictionItemSchema = z.object({
  id: z.string(),
  aspect: z.string(),
  severity: z.enum(["high", "medium", "low"]),
  hypeClaim: z.object({
    quote: z.string(),
    source: z.enum(["youtube", "ai_overview", "social", "x", "listing"]),
    author: z.string().optional(),
    url: z.url().optional(),
    videoId: z.string().optional(),
    timestampSec: z.number().nonnegative().optional(),
    sponsoredSignal: z.boolean().optional(),
  }),
  realityCheck: z.object({
    summary: z.string(), statLabel: z.string().optional(), quotes: z.array(realityQuoteSchema),
  }),
});
export type ContradictionItem = z.infer<typeof ContradictionItemSchema>;

const status = z.object({
  status: z.enum(["ok", "skipped", "failed", "cached"]),
  count: z.number().int().nonnegative(),
  note: z.string().optional(),
});
const legacyDefault = status.default({ status: "skipped", count: 0 });

export const AuditReportSchema = z.object({
  id: z.string(),
  entityName: z.string(),
  entityType: EntityTypeSchema,
  imageUrl: z.url().optional(),
  cached: z.boolean(),
  generatedAt: z.iso.datetime({ offset: true }),
  verdictLabel: z.enum(["OVERHYPED", "MIXED REALITY", "LEGIT HYPE", "INSUFFICIENT DATA"]),
  verdictSummary: z.string(),
  scores: z.object({
    hypeScore: z.number(), realityScore: z.number(), hypeGap: z.number(), confidence: z.number(),
  }),
  sponsorSignals: z.object({
    detected: z.boolean(), matchedPhrases: z.array(z.string()), flaggedCreators: z.array(z.string()),
  }),
  contradictions: z.array(ContradictionItemSchema),
  redFlags: z.array(z.object({ label: z.string(), frequency: z.string(), source: SourceKeySchema })),
  alternatives: z.array(z.object({ name: z.string(), reason: z.string(), sourceUrl: z.url().optional() })),
  sourceStatus: z.strictObject({
    amazon: status, google_lens: status, google_maps: status, youtube: status,
    google_reddit: status, google_ai_overview: status,
    flipkart: legacyDefault, myntra: legacyDefault, swiggy_instamart: legacyDefault, x: legacyDefault,
  } satisfies Record<SourceKey, z.ZodType>),
  rawEvidence: z.object({
    amazon: z.array(z.unknown()).optional(), maps: z.array(z.unknown()).optional(),
    amazonListing: z.unknown().optional(), instamart: z.array(z.unknown()).optional(),
    flipkart: z.array(z.unknown()).optional(), myntra: z.array(z.unknown()).optional(), x: z.array(z.unknown()).optional(),
    youtube: z.array(z.unknown()).optional(), reddit: z.array(z.unknown()).optional(),
    aiOverview: z.unknown().optional(),
  }),
});
export type AuditReport = z.infer<typeof AuditReportSchema>;

/** Each SSE data frame carries one event. A result or error ends the demo stream. */
export const AuditStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stage"), stage: z.string(), status: z.enum(["running", "done", "skipped", "error"]),
    detail: z.string(), source: SourceKeySchema.optional(),
  }),
  z.object({ type: z.literal("router"), plan: RouterPlanSchema }),
  z.object({
    type: z.literal("fallback_required"), reason: z.string(),
    suggestedAction: z.enum(["upload_screenshot", "enter_name"]),
  }),
  z.object({ type: z.literal("result"), report: AuditReportSchema }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type AuditStreamEvent = z.infer<typeof AuditStreamEventSchema>;

/** Server-side connector outputs. Missing source metadata stays absent. */
type Review = Omit<z.infer<typeof realityQuoteSchema>, "source">;
/** A nearby or competing option collected alongside the audited subject. */
export interface NormalizedAlternative {
  name: string;
  url?: string;
  rating?: number;
  totalRatings?: number;
  price?: string;
  reason?: string;
}
export interface NormalizedFlipkartData {
  url: string | null;
  title?: string;
  brand?: string;
  price?: string;
  imageUrl?: string;
  averageRating?: number;
  totalRatings?: number;
  reviews: Review[];
  alternatives?: NormalizedAlternative[];
  specifications?: Record<string, string>;
}
export type NormalizedMyntraData = NormalizedFlipkartData;
export interface NormalizedXData {
  posts: Array<{
    tweetId: string; text: string; url: string; author?: string; handle?: string;
    likes?: number; retweets?: number; views?: number; createdAt?: string; matchedPhrases: string[];
  }>;
}
export interface NormalizedAmazonData {
  asin: string | null;
  title?: string;
  brand?: string;
  availability?: string;
  url?: string;
  price?: string;
  imageUrl?: string;
  averageRating?: number;
  totalRatings?: number;
  reviews: Review[];
  defectSnippets: string[];
  features?: string[];
  alternatives?: NormalizedAlternative[];
}
export interface NormalizedInstamartData {
  spinId: string | null;
  title?: string;
  brand?: string;
  quantity?: string;
  price?: string;
  mrp?: string;
  imageUrl?: string;
  averageRating?: number;
  totalRatings?: number;
  inStock?: boolean;
  url?: string;
  pincode?: string;
}
export interface NormalizedMapsData {
  dataId: string | null;
  name?: string;
  address?: string;
  category?: string;
  rating?: number;
  reviewCount?: number;
  reviews: Review[];
  alternatives?: NormalizedAlternative[];
}
export interface NormalizedYouTubeData {
  videos: Array<{
    videoId: string; title: string; creator?: string; description?: string;
    transcript: Array<{ text: string; startSec: number }>;
    comments?: Array<{ text: string; author?: string; likes?: number; url?: string }>;
    matchedPhrases: string[];
  }>;
}
export interface NormalizedRedditData {
  threads: Array<{ title: string; url: string; snippet: string }>;
}
export interface NormalizedAiOverviewData {
  text: string;
  sources: Array<{ title: string; url: string }>;
}
export interface NormalizedLensData {
  matches: Array<{ title: string; source?: string; url?: string; thumbnail?: string; price?: string }>;
}

/** A failed or skipped connector can be omitted by the pipeline. */
export interface AuditEvidence {
  amazon?: NormalizedAmazonData;
  instamart?: NormalizedInstamartData;
  flipkart?: NormalizedFlipkartData;
  myntra?: NormalizedMyntraData;
  x?: NormalizedXData;
  maps?: NormalizedMapsData;
  youtube?: NormalizedYouTubeData;
  reddit?: NormalizedRedditData;
  aiOverview?: NormalizedAiOverviewData;
  lens?: NormalizedLensData;
}
