import { z } from "zod";
import type { InputHints } from "@/lib/ingest/normalizeInput";
import { RouterPlanSchema, type EntityType, type RouterPlan, type SourceKey } from "@/types/audit";
import { jsonModel } from "./jsonModel";

const query = z.string().trim().min(1).max(400);
const planSchema = RouterPlanSchema.strict().extend({
  entityName: query, locationHint: query.nullable(),
  queries: z.strictObject({ primary: query, reddit: query, youtube: query, maps: query.optional() }),
}).refine(plan => {
  const allowed = sourcesFor(plan.entityType, "", true);
  return plan.selectedApis.length === new Set(plan.selectedApis).size
    && plan.selectedApis.every(source => allowed.includes(source))
    && /(?:^|\s)site:reddit\.com(?:\s|$)/i.test(plan.queries.reddit)
    && (plan.entityType !== "PLACE" || !!plan.queries.maps);
});

function sourcesFor(entityType: EntityType, subject: string, directMyntra: boolean): SourceKey[] {
  const community: SourceKey[] = ["youtube", "x", "google_reddit", "google_ai_overview"];
  if (entityType === "PLACE") return ["google_maps", ...community];
  const electronics = /\b(?:earbuds?|headphones?|laptops?|phones?|chargers?|speakers?|refrigerators?|washers?|appliances?|televisions?)\b/i;
  const accessory = /\b(?:bags?|covers?|cases?|sleeves?|accessories)\b/i;
  return directMyntra || !electronics.test(subject) || accessory.test(subject)
    ? ["flipkart", "myntra", ...community] : ["flipkart", ...community];
}

export async function routeAudit(hints: InputHints, signal = new AbortController().signal): Promise<RouterPlan> {
  const proposed = await jsonModel(planSchema, [
    "Return one JSON RouterPlan: entityName, entityType (PRODUCT or PLACE), locationHint (city/area or null),",
    "asin and videoId (given IDs or null), selectedApis, queries {primary, reddit, youtube, maps?}.",
    "Honor the input type hint when present. Identify the subject from the title, caption or visual matches.",
    "Always include youtube, x, google_reddit, and google_ai_overview. Add google_maps for places and flipkart for products.",
    "Include myntra for clothing, footwear, beauty, accessories, lifestyle and ambiguous products.",
    "Include site:reddit.com in the reddit query and a maps query for places.",
  ].join(" "), { query: hints.query, context: hints.context, typeHint: hints.entityType, asin: hints.asin, videoId: hints.videoId }, signal);
  const direct = { asin: hints.asin ?? null, videoId: hints.videoId ?? null, tweetId: hints.tweetId ?? null,
    flipkartUrl: hints.flipkartUrl ?? null, myntraUrl: hints.myntraUrl ?? null };
  if (proposed && (!hints.entityType || proposed.entityType === hints.entityType)) {
    return { ...proposed, ...direct,
      selectedApis: sourcesFor(proposed.entityType, proposed.entityName, !!hints.myntraUrl || proposed.selectedApis.includes("myntra")),
      locationHint: proposed.entityType === "PLACE" ? proposed.locationHint : null };
  }

  const entityName = hints.query.trim().slice(0, 200);
  const looksLikePlace = /\b(caf[eé]|restaurant|hotel|park|museum|resort|beach|temple|fort|bakery|bistro|waterfall|mall|garden|palace|market|visit)\b/iu;
  const entityType = hints.entityType ?? (looksLikePlace.test(entityName + " " + (hints.context ?? "")) ? "PLACE" : "PRODUCT");
  const locationHint = entityType === "PLACE" ? entityName.match(/(?:,\s*|\bin\s+)([^,]+)$/i)?.[1]?.trim() ?? null : null;
  return {
    entityName, entityType, locationHint, ...direct,
    selectedApis: sourcesFor(entityType, entityName, !!hints.myntraUrl),
    queries: { primary: entityName, reddit: entityName + " reviews site:reddit.com", youtube: entityName + " review",
      ...(entityType === "PLACE" ? { maps: entityName } : {}) },
  };
}
