import { z } from "zod";
import type { InputHints } from "@/lib/ingest/normalizeInput";
import { RouterPlanSchema, type EntityType, type RouterPlan, type SourceKey } from "@/types/audit";
import { jsonModel } from "./jsonModel";

const query = z.string().trim().min(1).max(400);
const categorySchema = z.enum(["electronics", "consumable", "fashion_beauty", "general", "place"]).optional();
const planSchema = RouterPlanSchema.strict().extend({
  entityName: query, locationHint: query.nullable(),
  category: categorySchema,
  queries: z.strictObject({ primary: query, reddit: query, youtube: query, maps: query.optional() }),
}).refine(plan => {
  const allowed = sourcesFor(plan.entityType, "", true, true);
  return plan.selectedApis.length === new Set(plan.selectedApis).size
    && plan.selectedApis.every(source => allowed.includes(source))
    && /(?:^|\s)site:reddit\.com(?:\s|$)/i.test(plan.queries.reddit)
    && (plan.entityType !== "PLACE" || !!plan.queries.maps);
});

const instamartCategory = /\b(?:grocer(?:y|ies)|food|beverages?|drinks?|coke|cola|pepsi|sprite|fanta|soda|juice|water|tea|coffee|milk|curd|yogurt|snacks?|chips|cookies?|biscuits?|chocolate|bread|butter|cheese|paneer|rice|flour|atta|cereal|oats|muesli|noodles?|pasta|spices?|honey|jam|ketchup|supplements?|protein|creatine|vitamins?|electrolytes?|skincare|skin care|personal care|serum|sunscreen|moisturi[sz]ers?|shampoo|soaps?|face wash|body wash|toothpaste|sanitary pads?|household|detergents?|cleaners?|dishwash(?:ing)?|tissues?)\b/i;

const fashionBeautyCategory = /\b(?:shirts?|t[- ]?shirts?|tees?|hoodies?|sweatshirts?|jeans|trousers?|dresses?|kurtas?|kurtis?|jackets?|shoes?|sneakers?|footwear|sandals?|heels?|watches?|bags?|backpacks?|wallets?|sunglasses|jewellery|jewelry|fashion|apparel|clothing|skincare|skin care|makeup|lipstick|foundation|perfume|fragrance|serum|sunscreen|moisturi[sz]ers?|shampoo|conditioner|hair oil|face wash|lotion|cream|beauty|grooming|accessories)\b/i;

const electronicsCategory = /\b(?:iphones?|smartphones?|phones?|mobiles?|android|samsung\s+galaxy|oneplus|pixel|redmi|realme|xiaomi|vivo|oppo|motorola|nothing\s+phone|earbuds?|airpods?|headphones?|earphones?|neckbands?|speakers?|soundbars?|laptops?|macbooks?|notebooks?|tablets?|ipads?|kindles?|smartwatches?|watches?\s+ultra|cameras?|dslr|gopro|ps5|xbox|nintendo|consoles?|monitors?|keyboards?|mice|mouse|routers?|printers?|ssd|gpu|chargers?|power\s*banks?|trimmers?|hair\s*dryers?|air\s*fryers?|refrigerators?|washers?|microwaves?|vacuums?|appliances?|televisions?|tvs?)\b/i;

function sourcesFor(
  entityType: EntityType,
  subject: string,
  directMyntra: boolean,
  includeInstamart = false,
  category?: z.infer<typeof categorySchema>,
): SourceKey[] {
  const community: SourceKey[] = ["youtube", "x", "google_reddit", "google_ai_overview"];
  if (entityType === "PLACE" || category === "place") return ["google_maps", ...community];
  const electronics = category === "electronics" || electronicsCategory.test(subject);
  const accessory = /\b(?:bags?|covers?|cases?|sleeves?|accessories)\b/i;
  const marketplaces: SourceKey[] = ["amazon", "flipkart"];
  const isConsumable = category === "consumable" || instamartCategory.test(subject);
  const isFashionOrBeauty = category === "fashion_beauty"
    || fashionBeautyCategory.test(subject)
    || (!electronics && !isConsumable && accessory.test(subject));
  if (directMyntra || (isFashionOrBeauty && !electronics)) marketplaces.push("myntra");
  if (!electronics && (includeInstamart || isConsumable)) marketplaces.push("swiggy_instamart");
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
    "Return one JSON RouterPlan: entityName, entityType (PRODUCT or PLACE), category (electronics|consumable|fashion_beauty|general|place), locationHint (city/area or null),",
    "asin and videoId (given IDs or null), selectedApis, queries {primary, reddit, youtube, maps?}.",
    "Honor the input type hint when present. Identify the subject from the title, caption or visual matches.",
    "Always include youtube, x, google_reddit, and google_ai_overview. Add google_maps for places and amazon and flipkart for products.",
    "Include myntra ONLY for fashion_beauty (clothing, footwear, beauty, skincare, bags, accessories).",
    "Include swiggy_instamart ONLY for consumable (groceries, food, beverages, snacks, supplements, personal care, skincare, household consumables).",
    "Keep queries.reddit short (3-5 core brand+product words plus site:reddit.com, never long SEO pack/size words) and keep queries.youtube concise.",
    "Include a maps query for places.",
  ].join(" "), { query: hints.query, context: hints.context, typeHint: hints.entityType, asin: hints.asin, videoId: hints.videoId }, signal);
  const direct = { asin: hints.asin ?? null, videoId: hints.videoId ?? null, tweetId: hints.tweetId ?? null,
    flipkartUrl: hints.flipkartUrl ?? null, myntraUrl: hints.myntraUrl ?? null };
  if (proposed && (!hints.entityType || proposed.entityType === hints.entityType)) {
    const { category, ...rest } = proposed;
    return { ...rest, ...direct,
      selectedApis: sourcesFor(proposed.entityType, proposed.entityName,
        !!hints.myntraUrl || proposed.selectedApis.includes("myntra"),
        proposed.selectedApis.includes("swiggy_instamart"),
        category),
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
