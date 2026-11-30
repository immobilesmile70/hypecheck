import type { AuditEvidence, AuditReport, ContradictionItem, RouterPlan } from "@/types/audit";
import type { Excerpt } from "./evidence";
import { instamartListing, listingRating } from "./evidence";

type Reality = Extract<Excerpt, { side: "reality" }>;
type Hype = Extract<Excerpt, { side: "hype" }>;

const aspects = [
  { label: "Battery life", pattern: /\b(?:batter(?:y|ies)|charg(?:e|ing)|backup|playtime|runtime|standby)\b/i },
  { label: "Sound quality", pattern: /\b(?:sound|audio|bass|treble|volume|mic(?:rophone)?|call quality|noise cancel(?:lation|ling)?|anc|clarity)\b/i },
  { label: "Build quality", pattern: /\b(?:build|plastic|flimsy|sturdy|durab\w*|broke|cracked|fell apart)\b/i },
  { label: "Fit and comfort", pattern: /\b(?:fit|comfort\w*|size|tight|loose|pain\w*|hurt\w*|ear|ears|wear\w*)\b/i },
  { label: "Fabric and finish", pattern: /\b(?:fabric|material|stitch\w*|colour|color|fade\w*|shrink\w*|wash\w*|texture)\b/i },
  { label: "Performance", pattern: /\b(?:performance|speed|lag\w*|slow|heat\w*|hot|hang\w*|crash\w*|freez\w*)\b/i },
  { label: "Camera", pattern: /\b(?:camera|photo\w*|video|lens|low light|selfie)\b/i },
  { label: "Display", pattern: /\b(?:display|screen|brightness|touch|resolution)\b/i },
  { label: "Price and value", pattern: /\b(?:price|pricing|expensive|overpriced|value|worth|cheap|cost)\b/i },
  { label: "Delivery and packaging", pattern: /\b(?:delivery|shipping|packag\w*|arrived|late|damaged|missing)\b/i },
  { label: "Wait time", pattern: /\b(?:wait\w*|queue|delay\w*|slow service|service was slow)\b/i },
  { label: "Cleanliness", pattern: /\b(?:clean\w*|hygien\w*|dirty|smell\w*|washroom|restroom|sticky)\b/i },
  { label: "Customer service", pattern: /\b(?:service|support|staff|response|refund|return|warranty|replace\w*)\b/i },
  { label: "Taste and freshness", pattern: /\b(?:taste|flavou?r|texture|smell\w*|fresh\w*|stale|sour|bitter|sweet)\b/i },
  { label: "Ingredients and safety", pattern: /\b(?:ingredient\w*|chemical\w*|side effect\w*|allerg\w*|rash|itch\w*)\b/i },
  { label: "Portion and quantity", pattern: /\b(?:portion|quantity|serving\w*|pack\w*|ml|grams?)\b/i },
  { label: "Ambience", pattern: /\b(?:ambien\w*|atmosphere|noise\w*|music|seating|decor|crowd\w*)\b/i },
] as const;

const negative = /\b(?:fake|waste|worst|bad|scam|sticky|broken|broke|cracked|overpriced|disappointed|disappointing|useless|not worth|hair ?fall|side effect|poor|issue|problem|slow|cold|rude|leak(?:s|ing|ed)?|flimsy|drain(?:s|ed|ing)?|lag(?:s|gy|ging)?|uncomfortable|painful|hurt(?:s|ing)?|itch(?:y|ing)?|rash|allerg(?:y|ic)|smell(?:s|ed)?|stale|dirty|late|delayed|damaged|missing|refund|return|warranty|doesn'?t work|didn'?t work|does not work|fell apart)\b/i;
const strongNegative = /\b(?:worst|waste|scam|broken|broke|cracked|useless|refund|return|fake|danger\w*|rash|allerg\w*|fell apart|doesn'?t work|didn'?t work)\b/i;
const promotional = /\b(?:best|perfect|amazing|must[- ](?:have|buy|try)|flawless|incredible|game[- ]changer|revolutionary|premium|advanced|ultimate|guaranteed|100%|long[- ]lasting|superior|unbeatable|no\.?\s*1|#1)\b/i;

function aspectFor(value: string) {
  return aspects.find(aspect => aspect.pattern.test(value));
}

function isNegative(item: Reality) {
  return item.review.rating !== undefined ? item.review.rating <= 3 || negative.test(item.text) : negative.test(item.text);
}

function severityOf(item: Reality): ContradictionItem["severity"] {
  if (item.review.rating !== undefined && item.review.rating <= 2) return "high";
  if (strongNegative.test(item.text)) return "high";
  if (item.review.rating !== undefined && item.review.rating <= 3) return "medium";
  return "medium";
}

function promoScore(item: Hype) {
  return (item.claim.sponsoredSignal ? 6 : 0) + (promotional.test(item.text) ? 4 : 0)
    + (item.claim.source === "listing" ? 2 : 0) + Math.min(3, Math.floor(item.text.length / 120));
}

function rankNegative(item: Reality) {
  const rating = item.review.rating;
  return (rating === undefined ? 3 : 6 - rating) + (strongNegative.test(item.text) ? 2 : 0);
}

function trimQuote(value: string, max = 520) {
  const text = value.replace(/\s+/g, " ").trim();
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + "…";
}

function sourceKey(item: Reality): AuditReport["redFlags"][number]["source"] {
  return item.review.source === "reddit" ? "google_reddit" : item.review.source;
}

function majoritySource(items: Reality[]) {
  const counts = new Map<AuditReport["redFlags"][number]["source"], number>();
  for (const item of items) {
    const source = sourceKey(item);
    counts.set(source, (counts.get(source) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "amazon";
}

function ratingCount(evidence: AuditEvidence) {
  return evidence.amazon?.totalRatings ?? evidence.flipkart?.totalRatings ?? evidence.myntra?.totalRatings
    ?? evidence.maps?.reviewCount ?? instamartListing(evidence)?.totalRatings;
}

/** Pair real promotional claims with critical experiences on the same aspect when the model returns nothing. */
export function deterministicContradictions(excerpts: Excerpt[], evidence: AuditEvidence): ContradictionItem[] {
  const hype = excerpts.filter((item): item is Hype => item.side === "hype").sort((a, b) => promoScore(b) - promoScore(a));
  const reality = excerpts.filter((item): item is Reality => item.side === "reality").sort((a, b) => rankNegative(b) - rankNegative(a));
  const result: ContradictionItem[] = [];
  const usedHype = new Set<string>();
  const usedReality = new Set<string>();
  const seen = new Set<string>();

  function push(aspect: string, claim: Hype, review?: Reality, summary?: string) {
    const key = aspect.toLowerCase() + "|" + claim.text.slice(0, 80).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const quotes = review ? [{ ...review.review, text: trimQuote(review.text, 700) }] : [];
    result.push({
      id: "fallback-" + claim.id + (review ? "-" + review.id : ""),
      aspect,
      severity: review ? severityOf(review) : "low",
      hypeClaim: { ...claim.claim, quote: trimQuote(claim.text) },
      realityCheck: { summary: summary ?? trimQuote(review?.text ?? "", 220), quotes },
    });
  }

  for (const aspect of aspects) {
    if (result.length >= 5) break;
    const claim = hype.find(item => !usedHype.has(item.id) && aspect.pattern.test(item.text));
    const review = reality.find(item => !usedReality.has(item.id) && aspect.pattern.test(item.text) && isNegative(item));
    if (!claim || !review) continue;
    usedHype.add(claim.id);
    usedReality.add(review.id);
    push(aspect.label, claim, review);
  }

  if (!result.length && hype.length && reality.length) {
    const review = reality.find(isNegative);
    if (review) push(aspectFor(review.text)?.label ?? "Overall experience", hype[0], review);
  }

  // Without a critical quote, an aggregate rating below four stars still contradicts a strong claim.
  if (!result.length && hype.length && (!reality.length || !reality.some(isNegative))) {
    const rating = listingRating(evidence);
    if (rating !== undefined && rating < 4) {
      const count = ratingCount(evidence);
      const summary = "The listing averages " + rating.toFixed(1) + "/5"
        + (count ? " from " + count.toLocaleString("en-IN") + " ratings" : "") + ".";
      for (const claim of hype.slice(0, 2)) push(aspectFor(claim.text)?.label ?? "Overall rating", claim, undefined, summary);
    }
  }
  return result;
}

const stopWords = new Set(["the", "and", "for", "was", "with", "this", "that", "have", "but", "very", "they", "from",
  "after", "you", "your", "are", "not", "too", "its", "it's", "has", "had", "were", "will", "would", "can", "could",
  "just", "about", "into", "over", "under", "more", "most", "than", "then", "when", "what", "which", "who", "how",
  "all", "any", "also", "out", "get", "got", "one", "two", "use", "used", "using", "product", "item", "amazon",
  "flipkart", "myntra", "review", "reviews", "buy", "bought", "ordered", "order", "good", "great", "nice"]);

function ngrams(value: string) {
  const words = (value.toLowerCase().match(/[a-z][a-z0-9'-]{2,}/g) ?? []).filter(word => !stopWords.has(word));
  const phrases: string[] = [];
  for (let size = 2; size <= 3; size++) {
    for (let i = 0; i + size <= words.length; i++) phrases.push(words.slice(i, i + size).join(" "));
  }
  return phrases;
}

function sentenceCase(value: string) {
  return value ? value[0].toUpperCase() + value.slice(1) : value;
}

/** Find repeated complaint phrases, then fall back to the dominant complaint aspect. */
export function deterministicRedFlags(excerpts: Excerpt[], evidence: AuditEvidence): AuditReport["redFlags"] {
  const reality = excerpts.filter((item): item is Reality => item.side === "reality");
  const negativeItems = reality.filter(isNegative);
  const total = Math.max(1, negativeItems.length);
  const result: AuditReport["redFlags"] = [];
  const seen = new Set<string>();

  function add(label: string, count: number, source: AuditReport["redFlags"][number]["source"], frequency?: string) {
    const key = label.toLowerCase();
    if (seen.has(key) || result.length >= 4) return;
    seen.add(key);
    result.push({ label: sentenceCase(label), frequency: frequency ?? count + " of " + total + " sampled excerpts", source });
  }

  const counts = new Map<string, { reviews: Set<string>; items: Reality[] }>();
  for (const item of negativeItems) {
    for (const phrase of new Set(ngrams(item.text))) {
      const entry = counts.get(phrase) ?? { reviews: new Set<string>(), items: [] };
      entry.reviews.add(item.id);
      entry.items.push(item);
      counts.set(phrase, entry);
    }
  }
  const recurring = [...counts.entries()]
    .filter(([, entry]) => entry.reviews.size >= 2)
    .sort((a, b) => b[1].reviews.size - a[1].reviews.size || b[0].length - a[0].length);
  for (const [phrase, entry] of recurring) add(phrase, entry.reviews.size, majoritySource(entry.items));

  if (!result.length) {
    const aspectCounts = aspects.map(aspect => {
      const items = negativeItems.filter(item => aspect.pattern.test(item.text));
      return { aspect, items, count: items.length };
    }).filter(entry => entry.count > 0).sort((a, b) => b.count - a.count);
    const top = aspectCounts[0];
    if (top) add(top.aspect.label + " complaints", top.count, majoritySource(top.items));
  }

  for (const snippet of evidence.amazon?.defectSnippets ?? []) {
    const label = snippet.replace(/\s+/g, " ").trim().slice(0, 80);
    if (!label) continue;
    const matches = negativeItems.filter(item => item.text.toLowerCase().includes(label.toLowerCase())).length;
    add(label, Math.max(1, matches), "amazon");
  }
  return result;
}

const recommendationPattern = /\b(?:try|buy|get|switch(?:ed)? to|go for|prefer|recommend(?:ing)?|better(?: off)? with)\s+(?:the\s+)?([a-z0-9][a-z0-9&'’.-]*(?:\s+[a-z0-9][a-z0-9&'’.-]*){0,4})/gi;
const genericName = /^(?:it|this|that|them|one|me|us|him|her|again|more|less|something|anything|nothing|other|others|both|all|these|those|the|a|an)$/i;

function recommendation(value: string) {
  for (const match of value.matchAll(recommendationPattern)) {
    const raw = match[1] ?? "";
    const name = raw.replace(/\b(?:instead|next time|for|if|because|from|on|at|in|and|but|which|that|this|it|them|one|again|now|today|online|here|there)\b.*$/i, "").trim();
    if (name.length >= 3 && !genericName.test(name)) return { name, sentence: trimQuote(value, 300) };
  }
  return undefined;
}

function tokens(value: string) {
  return (value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter(word =>
    !/^(?:the|and|for|with|this|that|from|best|buy|new|pack|set|combo|price|online|india)$/.test(word));
}

function sameEntity(candidate: string, entity: string) {
  const a = tokens(candidate);
  const b = tokens(entity);
  if (!a.length || !b.length) return false;
  const lowerA = candidate.toLowerCase();
  const lowerB = entity.toLowerCase();
  if (lowerA === lowerB) return true;
  if ((lowerA.includes(lowerB) || lowerB.includes(lowerA)) && Math.abs(a.length - b.length) <= 1) return true;
  const shared = a.filter(word => b.includes(word)).length;
  return shared / new Set([...a, ...b]).size >= 0.7;
}

function validUrl(value?: string) {
  return value && /^https?:\/\//i.test(value) && URL.canParse(value) ? value : undefined;
}

/** Use collected marketplace/nearby listings first, then explicit review recommendations. */
export function deterministicAlternatives(excerpts: Excerpt[], evidence: AuditEvidence, plan: RouterPlan): AuditReport["alternatives"] {
  const result: AuditReport["alternatives"] = [];
  const seen = new Set<string>();
  function add(name: string, reason: string, sourceUrl?: string) {
    const clean = name.replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "");
    const key = clean.toLowerCase();
    if (clean.length < 3 || genericName.test(clean) || seen.has(key) || sameEntity(clean, plan.entityName)
      || result.length >= 4) return;
    seen.add(key);
    result.push({ name: clean, reason: trimQuote(reason, 300), ...(validUrl(sourceUrl) ? { sourceUrl } : {}) });
  }

  const collected = [
    ...(evidence.amazon?.alternatives ?? []),
    ...(evidence.flipkart?.alternatives ?? []),
    ...(evidence.myntra?.alternatives ?? []),
    ...(evidence.maps?.alternatives ?? []),
  ].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.totalRatings ?? 0) - (a.totalRatings ?? 0));
  for (const alternative of collected) {
    const reason = alternative.reason ?? (alternative.rating !== undefined
      ? "Rated " + alternative.rating.toFixed(1) + "/5"
        + (alternative.totalRatings ? " across " + alternative.totalRatings.toLocaleString("en-IN") + " ratings" : " nearby") + "."
      : "Listed as a comparable option in the same source.");
    add(alternative.name, reason, alternative.url);
  }

  const reality = excerpts.filter((item): item is Reality => item.side === "reality");
  for (const item of reality) {
    if (negative.test(item.text) && /\b(?:not|never|avoid|cannot|can'?t|wouldn'?t|don'?t|hardly)\b/i.test(item.text)) continue;
    const found = recommendation(item.text);
    if (found) add(found.name, found.sentence, item.review.url);
  }
  return result;
}
