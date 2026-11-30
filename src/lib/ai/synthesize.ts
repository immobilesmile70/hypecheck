import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AuditReportSchema, type AuditEvidence, type AuditReport, type RouterPlan, type SourceKey } from "@/types/audit";
import { excerptsFrom, metricsFor, modelExcerpts } from "./evidence";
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
  return { amazon: evidence.amazon?.reviews.length, google_maps: evidence.maps?.reviews.length,
    youtube: evidence.youtube?.videos.length, google_reddit: evidence.reddit?.threads.length,
    google_ai_overview: evidence.aiOverview && Number(!!evidence.aiOverview.text.trim()),
    google_lens: evidence.lens?.matches.length };
}

export async function synthesize(plan: RouterPlan, evidence: AuditEvidence, failures: Partial<Record<SourceKey, string>> = {},
  signal = new AbortController().signal): Promise<AuditReport> {
  const sourceStatus = {} as AuditReport["sourceStatus"];
  for (const [key, count] of Object.entries(sourceCounts(evidence))) {
    const source = key as SourceKey;
    sourceStatus[source] = failures[source] ? { status: "failed", count: 0, note: failures[source] }
      : count === undefined ? { status: "skipped", count: 0 } : { status: "ok", count };
  }
  const excerpts = excerptsFrom(evidence);
  const { scores, sponsorSignals, comparable, realityCount, hypeCount } = metricsFor(evidence, excerpts, sourceStatus);
  const report: AuditReport = {
    id: randomUUID(), generatedAt: new Date().toISOString(), cached: false,
    entityType: plan.entityType, entityName: evidence.amazon?.title || evidence.maps?.name || plan.entityName,
    scores, sponsorSignals, sourceStatus, contradictions: [], redFlags: [], alternatives: [],
    verdictLabel: comparable ? (scores.hypeGap >= 20 ? "OVERHYPED" :
      scores.realityScore >= 65 && scores.hypeGap <= 0 ? "LEGIT HYPE" : "MIXED REALITY") : "INSUFFICIENT DATA",
    verdictSummary: comparable ? "Compared " + hypeCount + " promotional-source excerpts with " + realityCount + " customer excerpts. Scores describe this sample."
      : "Too little evidence to compare promotional claims with customer experiences.",
    rawEvidence: { amazon: evidence.amazon?.reviews, maps: evidence.maps?.reviews, youtube: evidence.youtube?.videos,
      reddit: evidence.reddit?.threads, aiOverview: evidence.aiOverview },
  };
  if (evidence.amazon?.imageUrl && /^https?:\/\//i.test(evidence.amazon.imageUrl) && URL.canParse(evidence.amazon.imageUrl)) {
    report.imageUrl = evidence.amazon.imageUrl;
  }
  if (!excerpts.length) return report;
  const selected = modelExcerpts(excerpts);
  const draft = await jsonModel(synthesisSchema, [
    "Produce JSON {verdictLabel,verdictSummary,contradictions,redFlags,alternatives}. Use only the supplied excerpts.",
    "Use OVERHYPED, LEGIT HYPE, MIXED REALITY, or INSUFFICIENT DATA. Write a short qualitative summary without numbers, quotes, or URLs.",
    "contradictions: [{aspect,severity,hypeId,hypeQuote,realityId,realityQuote}]. Pair opposing claims on the same aspect.",
    "Copy quotes exactly, including punctuation. Severity is high, medium, or low.",
    "redFlags: [{phrase,reviewId}]. Give a short exact problem phrase repeated in multiple reviews from one source.",
    "alternatives: [{name,reviewId,recommendation}]. Copy the exact sentence explicitly recommending that named alternative.",
    "Use empty arrays where unsupported. Never supply URLs, timestamps, counts, or identifiers other than the supplied excerpt IDs.",
  ].join(" "), { entity: plan.entityName, scores, excerpts: selected }, signal);
  if (!draft) return report;

  const all = new Map(excerpts.map(item => [item.id, item]));
  const shown = new Map(selected.map(item => [item.id, item.text]));
  const qualitative = (text: string) => !/["“”\d]|https?:|www\.|[a-z]\.[a-z]{2,}\b/i.test(text);
  if (comparable && qualitative(draft.verdictSummary)) {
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
  return report;
}
