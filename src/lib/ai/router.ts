import { z } from "zod";
import type { InputHints } from "@/lib/ingest/normalizeInput";
import { RouterPlanSchema, type EntityType, type RouterPlan, type SourceKey } from "@/types/audit";
import { jsonModel } from "./jsonModel";

const query = z.string().trim().min(1).max(400);
const planSchema = RouterPlanSchema.strict().extend({
  entityName: query, locationHint: query.nullable(),
  queries: z.strictObject({ primary: query, reddit: query, youtube: query, maps: query.optional() }),
}).refine(plan => {
  const allowed = sourcesFor(plan.entityType, "", true, true);
  return plan.selectedApis.length === new Set(plan.selectedApis).size
    && plan.selectedApis.every(source => allowed.includes(source))
    && /(?:^|\s)site:reddit\.com(?:\s|$)/i.test(plan.queries.reddit)
    && (plan.entityType !== "PLACE" || !!plan.queries.maps);
});

const instamartCategory = /\b(?:grocer(?:y|ies)|food|beverages?|drinks?|snacks?|chips|cookies?|biscuits?|chocolate|tea|coffee|milk|curd|yogurt|juice|soda|rice|flour|atta|cereal|oats|noodles?|spices?|supplements?|protein|creatine|vitamins?|skincare|skin care|personal care|serum|sunscreen|moisturi[sz]ers?|shampoo|soaps?|face wash|body wash|toothpaste|sanitary pads?|household|detergents?|cleaners?|dishwash(?:ing)?|tissues?)\b/i;

function sourcesFor(entityType: EntityType, subject: string, directMyntra: boolean, includeInstamart = false): SourceKey[] {
  const community: SourceKey[] = ["youtube", "x", "google_reddit", "google_ai_overview"];
  if (entityType === "PLACE") return ["google_maps", ...community];
  const electronics = /\b(?:earbuds?|headphones?|laptops?|phones?|chargers?|speakers?|refrigerators?|washers?|appliances?|televisions?)\b/i;
  const accessory = /\b(?:bags?|covers?|cases?|sleeves?|accessories)\b/i;
  const marketplaces: SourceKey[] = ["amazon", "flipkart"];
  if (directMyntra || !electronics.test(subject) || accessory.test(subject)) marketplaces.push("myntra");
  if (!electronics.test(subject) && (includeInstamart || instamartCategory.test(subject))) marketplaces.push("swiggy_instamart");
  return [...marketplaces, ...community];
}

function coreSubject(name: string) {
  const cleaned = name
    .replace(/\b\d+\s*(?:ml|g|gm|kg|l|oz|tabs?|caps?|pack)\b/gi, " ")
    .replace(/\b(?:for\s+men(?:\s*(?:&|and)\s*women)?|with\s+[^,|]+|ultrasorb\s+tech)\b/gi, " ")
    .replace(/[|•–—]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = cleaned.split(" ").filter(Boolean);
  const sliced = words.length > 5 ? words.slice(0, 5) : words;
  while (sliced.length > 2 && /^(?:for|with|and|of|in|to|on|by|from)$/i.test(sliced.at(-1)!)) sliced.pop();
  return sliced.join(" ") || name;
}

export async function routeAudit(hints: InputHints, signal = new AbortController().signal): Promise<RouterPlan> {
  const proposed = await jsonModel(planSchema, [
    "Return one JSON RouterPlan: entityName, entityType (PRODUCT or PLACE), locationHint (city/area or null),",
    "asin and videoId (given IDs or null), selectedApis, queries {primary, reddit, youtube, maps?}.",
    "Honor the input type hint when present. Identify the subject from the title, caption or visual matches.",
    "Always include youtube, x, google_reddit, and google_ai_overview. Add google_maps for places and amazon and flipkart for products.",
    "Include myntra for clothing, footwear, beauty, accessories, lifestyle and ambiguous products.",
    "Include swiggy_instamart only for groceries, food, beverages, snacks, supplements, personal care, skincare and household consumables.",
    "Keep queries.reddit short (3-5 core brand+product words plus site:reddit.com, never long SEO pack/size words) and keep queries.youtube concise.",
    "Include a maps query for places.",
  ].join(" "), { query: hints.query, context: hints.context, typeHint: hints.entityType, asin: hints.asin, videoId: hints.videoId }, signal);
  const direct = { asin: hints.asin ?? null, videoId: hints.videoId ?? null, tweetId: hints.tweetId ?? null,
    flipkartUrl: hints.flipkartUrl ?? null, myntraUrl: hints.myntraUrl ?? null };
  if (proposed && (!hints.entityType || proposed.entityType === hints.entityType)) {
    return { ...proposed, ...direct,
      selectedApis: sourcesFor(proposed.entityType, proposed.entityName,
        !!hints.myntraUrl || proposed.selectedApis.includes("myntra"), proposed.selectedApis.includes("swiggy_instamart")),
      locationHint: proposed.entityType === "PLACE" ? proposed.locationHint : null };
  }

  const entityName = hints.query.trim().slice(0, 200);
  const shortName = coreSubject(entityName);
  const looksLikePlace = /\b(caf[eé]|restaurant|hotel|park|museum|resort|beach|temple|fort|bakery|bistro|waterfall|mall|garden|palace|market|visit)\b/iu;
  const entityType = hints.entityType ?? (looksLikePlace.test(entityName + " " + (hints.context ?? "")) ? "PLACE" : "PRODUCT");
  const locationHint = entityType === "PLACE" ? entityName.match(/(?:,\s*|\bin\s+)([^,]+)$/i)?.[1]?.trim() ?? null : null;
  return {
    entityName, entityType, locationHint, ...direct,
    selectedApis: sourcesFor(entityType, entityName, !!hints.myntraUrl),
    queries: { primary: shortName, reddit: shortName + " site:reddit.com", youtube: shortName + " review",
      ...(entityType === "PLACE" ? { maps: entityName } : {}) },
  };
}
