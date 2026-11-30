import { randomUUID } from "node:crypto";
import { z } from "zod";
import { matchesProductQuery } from "@/lib/scrapingdog/marketplace";
import { AuditReportSchema, type AuditEvidence, type AuditReport, type RouterPlan, type SourceKey } from "@/types/audit";
import { excerptsFrom, instamartListing, metricsFor, modelExcerpts } from "./evidence";
import { deterministicAlternatives, deterministicContradictions, deterministicRedFlags } from "./fallbacks";
import { jsonModel } from "./jsonModel";

const id = z.string().min(1).max(64);
const quote = z.string().trim().min(1).max(700);
const label = z.string().trim().min(1).max(80);
const synthesisSchema = z.strictObject({
  verdictLabel: AuditReportSchema.shape.verdictLabel,
  verdictSummary: z.string().trim().min(1).max(360),
  contradictions: z.array(z.strictObject({
    aspect: label, severity: z.enum(["low", "medium", "high"]),
    hypeId: id, hypeQuote: quote, realityId: id, realityQuote: quote,
  })).max(8),
  redFlags: z.array(z.strictObject({ phrase: label, reviewId: id })).max(8),
  alternatives: z.array(z.strictObject({ name: label, reviewId: id, recommendation: quote })).max(6),
});

export function sourceCounts(evidence: AuditEvidence): Record<SourceKey, number | undefined> {
  return { amazon: evidence.amazon?.reviews.length, swiggy_instamart: instamartListing(evidence) ? 1 : undefined,
    google_maps: evidence.maps?.reviews.length,
    flipkart: evidence.flipkart?.reviews.length, myntra: evidence.myntra?.reviews.length,
    x: evidence.x?.posts.length,
    youtube: evidence.youtube?.videos.length, google_reddit: evidence.reddit?.threads.length,
    google_ai_overview: evidence.aiOverview && Number(!!evidence.aiOverview.text.trim()),
    google_lens: evidence.lens?.matches.length };
}

export function sourceStatuses(evidence: AuditEvidence, failures: Partial<Record<SourceKey, string>> = {}) {
  const sourceStatus = {} as AuditReport["sourceStatus"];
  for (const [key, count] of Object.entries(sourceCounts(evidence))) {
    const source = key as SourceKey;
    sourceStatus[source] = failures[source] ? { status: "failed", count: 0, note: failures[source] }
      : !count ? { status: "skipped", count: 0 } : { status: "ok", count };
  }
  for (const [source, name] of [["flipkart", "Flipkart"], ["myntra", "Myntra"]] as const) {
    const listing = evidence[source];
    if (!listing || failures[source]) continue;
    if (!listing.url && !listing.reviews.length) {
      sourceStatus[source] = { status: "skipped", count: 0, note: "No matching " + name + " listing." };
    } else {
      const rating = listing.averageRating !== undefined ? " Listing rating: " + listing.averageRating + "/5." : "";
      sourceStatus[source] = { status: "ok", count: listing.reviews.length, note: listing.reviews.length + " sampled reviews." + rating };
    }
  }
  const amazon = evidence.amazon;
  if (amazon && !failures.amazon && (amazon.title || amazon.price || amazon.availability || amazon.averageRating !== undefined)) {
    sourceStatus.amazon = { status: "ok", count: Math.max(1, amazon.reviews.length) };
  }
  if (evidence.maps?.rating !== undefined && !failures.google_maps) {
    sourceStatus.google_maps = { status: "ok", count: evidence.maps.reviews.length };
  }
  const instamart = instamartListing(evidence);
  if (instamart && !failures.swiggy_instamart) {
    const stock = instamart.inStock === undefined ? "" : instamart.inStock ? " In stock." : " Out of stock.";
    sourceStatus.swiggy_instamart.note = "Matched Instamart listing." + stock;
  }
  if (evidence.x) sourceStatus.x.note = evidence.x.posts.length + " posts, including " +
    evidence.x.posts.filter(p => p.matchedPhrases.length).length + " with sponsorship signals.";
  if (evidence.reddit) sourceStatus.google_reddit.note = "Sampled Reddit discussion snippets.";
  if (evidence.aiOverview?.text.trim()) sourceStatus.google_ai_overview.note = "Google AI summary with " + evidence.aiOverview.sources.length + " references.";
  if (evidence.lens && !failures.google_lens) sourceStatus.google_lens.note = "Visual matches for the supplied image.";
  return sourceStatus;
}

function marketplaceEvidence(listing?: AuditEvidence["flipkart"]) {
  if (!listing) return undefined;
  const { title, brand, price, imageUrl, averageRating, totalRatings, url, reviews } = listing;
  const records: unknown[] = reviews.map(review => ({ ...review, url: review.url ?? url ?? undefined }));
  if (title || price || averageRating !== undefined) {
    records.unshift({ title, brand, price, imageUrl, averageRating, totalRatings, url });
  }
  return records;
}

function matchingTitle(candidate: string | undefined, anchor: string) {
  if (!candidate) return undefined;
  return matchesProductQuery(candidate, anchor) ? candidate : undefined;
}

export async function synthesize(plan: RouterPlan, evidence: AuditEvidence, failures: Partial<Record<SourceKey, string>> = {},
  signal = new AbortController().signal): Promise<AuditReport> {
  const sourceStatus = sourceStatuses(evidence, failures);
  const excerpts = excerptsFrom(evidence);
  const instamart = instamartListing(evidence);
  const amazon = evidence.amazon;
  const maps = evidence.maps;
  let amazonListing: AuditReport["rawEvidence"]["amazonListing"];
  if (amazon && (amazon.title || amazon.price || amazon.availability || amazon.averageRating !== undefined)) {
    const { asin, title, brand, price, availability, imageUrl, averageRating, totalRatings, url } = amazon;
    amazonListing = { asin, title, brand, price, availability, imageUrl, averageRating, totalRatings, url };
  }
  const { scores, sponsorSignals, comparable, realityCount, hypeCount } = metricsFor(evidence, excerpts, sourceStatus);
  const realityBasis = realityCount ? realityCount + " review and community excerpts" : "customer ratings";
  const flipkartMatch = matchingTitle(evidence.flipkart?.title, plan.entityName);
  const myntraMatch = matchingTitle(evidence.myntra?.title, plan.entityName);
  const amazonMatch = matchingTitle(amazon?.title, plan.entityName);
  const instamartMatch = matchingTitle(instamart?.title, plan.entityName);
  const entityName = flipkartMatch
    || myntraMatch
    || evidence.maps?.name
    || amazonMatch
    || instamartMatch
    || plan.entityName;
  const report: AuditReport = {
    id: randomUUID(), generatedAt: new Date().toISOString(), cached: false,
    entityType: plan.entityType, entityName,
    scores, sponsorSignals, sourceStatus, contradictions: [], redFlags: [], alternatives: [],
    verdictLabel: comparable ? (hypeCount > 0 && scores.hypeGap >= 20 ? "OVERHYPED" :
      // A mediocre listing (below roughly 3.9/5) should not read as legitimate hype.
      scores.realityScore >= 72 && scores.hypeGap <= 0 ? "LEGIT HYPE" : "MIXED REALITY") : "INSUFFICIENT DATA",
    verdictSummary: comparable ? (hypeCount ? "Compared " + hypeCount + " claim excerpts with " + realityBasis + "."
      : "Based on " + realityCount + " review and community excerpts. No promotional claims appeared in this sample.")
      : "Too little evidence to compare promotional claims with customer experiences.",
    rawEvidence: { amazon: amazon?.reviews.map(review => ({ ...review, url: review.url ?? amazon.url })),
      amazonListing, instamart: instamart && [instamart],
      maps: maps?.rating === undefined ? maps?.reviews : [{
        title: maps.name, address: maps.address, averageRating: maps.rating, totalRatings: maps.reviewCount,
      }, ...maps.reviews], youtube: evidence.youtube?.videos,
      flipkart: marketplaceEvidence(evidence.flipkart), myntra: marketplaceEvidence(evidence.myntra), x: evidence.x?.posts,
      reddit: evidence.reddit?.threads, aiOverview: evidence.aiOverview },
  };
  const image = (flipkartMatch ? evidence.flipkart?.imageUrl : undefined)
    ?? (myntraMatch ? evidence.myntra?.imageUrl : undefined)
    ?? (amazonMatch ? amazon?.imageUrl : undefined)
    ?? (instamartMatch ? instamart?.imageUrl : undefined);
  if (image && /^https?:\/\//i.test(image) && URL.canParse(image)) {
    report.imageUrl = image;
  }
  if (!excerpts.length) {
    report.contradictions = deterministicContradictions(excerpts, evidence);
    report.redFlags = deterministicRedFlags(excerpts, evidence);
    report.alternatives = deterministicAlternatives(excerpts, evidence, plan);
    return report;
  }
  const selected = modelExcerpts(excerpts);
  const draft = await jsonModel(synthesisSchema, [
    "Produce JSON {verdictLabel,verdictSummary,contradictions,redFlags,alternatives}. Use only the supplied excerpts.",
    "Use OVERHYPED, LEGIT HYPE, MIXED REALITY, or INSUFFICIENT DATA. Write a short qualitative summary without numbers, quotes, or URLs.",
    "Reviews and ratings can support a verdict even when promotional evidence is scarce. Use OVERHYPED only for promotional claims contradicted by real experiences.",
    "Listing claims come from product marketing copy and are valid hype evidence. Reviews, viewer comments, and Reddit threads are reality evidence.",
    "Instamart listing fields, when supplied, describe price, stock and aggregate ratings at collection time. Do not present them as customer quotes.",
    "contradictions: [{aspect,severity,hypeId,hypeQuote,realityId,realityQuote}]. Pair opposing claims on the same aspect. Prefer a critical review that names the same feature as the claim.",
    "Copy quotes exactly, including punctuation. Severity is high, medium, or low.",
    "redFlags: [{phrase,reviewId}]. Give a short exact problem phrase repeated in multiple reviews from one source, or the dominant complaint aspect when no phrase repeats.",
    "alternatives: [{name,reviewId,recommendation}]. Copy the exact sentence explicitly recommending that named alternative.",
    "Use empty arrays where unsupported. Never supply URLs, timestamps, counts, or identifiers other than the supplied excerpt IDs.",
  ].join(" "), { entity: plan.entityName, scores, excerpts: selected,
    instamartListing: instamart && { title: instamart.title?.slice(0, 120), price: instamart.price?.slice(0, 40),
      inStock: instamart.inStock, averageRating: instamart.averageRating, totalRatings: instamart.totalRatings },
  }, signal, 12_000);
  if (!draft) {
    report.contradictions = deterministicContradictions(excerpts, evidence);
    report.redFlags = deterministicRedFlags(excerpts, evidence);
    report.alternatives = deterministicAlternatives(excerpts, evidence, plan);
    return report;
  }

  const all = new Map(excerpts.map(item => [item.id, item]));
  const shown = new Map(selected.map(item => [item.id, item.text]));
  const qualitative = (text: string) => !/["“”\d]|https?:|www\.|[a-z]\.[a-z]{2,}\b/i.test(text);
  if (comparable && draft.verdictLabel !== "INSUFFICIENT DATA" && (hypeCount > 0 || draft.verdictLabel !== "OVERHYPED") && qualitative(draft.verdictSummary)) {
    report.verdictLabel = draft.verdictLabel;
    report.verdictSummary = draft.verdictSummary;
  }
  for (const pair of draft.contradictions) {
    const hype = all.get(pair.hypeId), reality = all.get(pair.realityId);
    if (hype?.side !== "hype" || reality?.side !== "reality" || !qualitative(pair.aspect)
      || !shown.get(hype.id)?.includes(pair.hypeQuote) || !shown.get(reality.id)?.includes(pair.realityQuote)) continue;
    report.contradictions.push({
      id: hype.id + "/" + reality.id, aspect: pair.aspect, severity: pair.severity,
      hypeClaim: { ...hype.claim, quote: pair.hypeQuote },
      realityCheck: { summary: pair.realityQuote, quotes: [{ ...reality.review, text: pair.realityQuote }] },
    });
  }
  for (const { phrase, reviewId } of draft.redFlags) {
    const review = all.get(reviewId);
    if (review?.side !== "reality" || !shown.get(reviewId)?.includes(phrase)) continue;
    const sample = excerpts.filter(item => item.side === "reality" && item.review.source === review.review.source);
    const count = sample.filter(item => item.text.toLowerCase().includes(phrase.toLowerCase())).length;
    if (count >= 2) report.redFlags.push({ label: phrase, frequency: count + " of " + sample.length + " sampled excerpts",
      source: review.review.source === "reddit" ? "google_reddit" : review.review.source });
  }
  for (const { name, reviewId, recommendation } of draft.alternatives) {
    const review = all.get(reviewId);
    if (review?.side !== "reality" || !shown.get(reviewId)?.includes(recommendation)
      || !recommendation.includes(name) || name.toLowerCase() === report.entityName.toLowerCase()) continue;
    const before = recommendation.slice(0, recommendation.indexOf(name));
    const after = recommendation.slice(recommendation.indexOf(name) + name.length);
    if (/\b(?:not|never|avoid|cannot|can't|wouldn't|don't|hardly)\b/i.test(recommendation)) continue;
    if (!/\b(?:recommend|prefer|try|buy|visit|go (?:to|with)|switch(?:ed)? to)\s+(?:the\s+)?$/i.test(before)
      && !/^\s+(?:instead|is (?:better|worth (?:buying|visiting)))\b/i.test(after)) continue;
    report.alternatives.push({ name, reason: recommendation, sourceUrl: review.review.url });
  }
  if (!report.contradictions.length) report.contradictions = deterministicContradictions(excerpts, evidence);
  if (!report.redFlags.length) report.redFlags = deterministicRedFlags(excerpts, evidence);
  if (!report.alternatives.length) report.alternatives = deterministicAlternatives(excerpts, evidence, plan);
  return report;
}
