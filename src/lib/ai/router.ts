import { z } from "zod";
import type { InputHints } from "@/lib/ingest/normalizeInput";
import { RouterPlanSchema, type EntityType, type RouterPlan, type SourceKey } from "@/types/audit";
import { jsonModel } from "./jsonModel";

const query = z.string().trim().min(1).max(400);
const planSchema = RouterPlanSchema.strict().extend({
  entityName: query, locationHint: query.nullable(),
  queries: z.strictObject({ primary: query, reddit: query, youtube: query, maps: query.optional() }),
}).refine(plan => {
  const allowed = sourcesFor(plan.entityType);
  return plan.selectedApis.length === new Set(plan.selectedApis).size
    && plan.selectedApis.every(source => allowed.includes(source))
    && plan.selectedApis.includes(allowed[0])
    && plan.selectedApis.some(source => source === "youtube" || source === "google_ai_overview")
    && /(?:^|\s)site:reddit\.com(?:\s|$)/i.test(plan.queries.reddit)
    && (plan.entityType !== "PLACE" || !!plan.queries.maps);
});

function sourcesFor(entityType: EntityType): SourceKey[] {
  return [entityType === "PLACE" ? "google_maps" : "amazon", "youtube", "google_reddit", "google_ai_overview"];
}

export async function routeAudit(hints: InputHints, signal = new AbortController().signal): Promise<RouterPlan> {
  const proposed = await jsonModel(planSchema, [
    "Return one JSON RouterPlan: entityName, entityType (PRODUCT or PLACE), locationHint (city/area or null),",
    "asin and videoId (given IDs or null), selectedApis, queries {primary, reddit, youtube, maps?}.",
    "Honor the input type hint when present. Identify the subject from the title, caption or visual matches.",
    "Use the smallest appropriate set: amazon for products or google_maps for places, plus youtube or google_ai_overview",
    "for hype claims and google_reddit if relevant. Include youtube for a supplied video.",
    "Include site:reddit.com in the reddit query and a maps query for places.",
  ].join(" "), { query: hints.query, context: hints.context, typeHint: hints.entityType, asin: hints.asin, videoId: hints.videoId }, signal);
  if (proposed && (!hints.entityType || proposed.entityType === hints.entityType)
    && (!hints.videoId || proposed.selectedApis.includes("youtube"))) {
    return { ...proposed, asin: hints.asin ?? null, videoId: hints.videoId ?? null,
      locationHint: proposed.entityType === "PLACE" ? proposed.locationHint : null };
  }

  const entityName = hints.query.trim().slice(0, 200);
  const looksLikePlace = /\b(caf[eé]|restaurant|hotel|park|museum|resort|beach|temple|fort|bakery|bistro|waterfall|mall|garden|palace|market|visit)\b/iu;
  const entityType = hints.entityType ?? (looksLikePlace.test(entityName + " " + (hints.context ?? "")) ? "PLACE" : "PRODUCT");
  const locationHint = entityType === "PLACE" ? entityName.match(/(?:,\s*|\bin\s+)([^,]+)$/i)?.[1]?.trim() ?? null : null;
  return {
    entityName, entityType, locationHint, asin: hints.asin ?? null, videoId: hints.videoId ?? null,
    selectedApis: sourcesFor(entityType),
    queries: { primary: entityName, reddit: entityName + " reviews site:reddit.com", youtube: entityName + " review",
      ...(entityType === "PLACE" ? { maps: entityName } : {}) },
  };
}
