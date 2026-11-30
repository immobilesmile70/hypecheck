import type { AuditEvidence, AuditReport, ContradictionItem } from "@/types/audit";

type Claim = ContradictionItem["hypeClaim"];
type Review = ContradictionItem["realityCheck"]["quotes"][number];
export type Excerpt =
  | { id: string; side: "hype"; text: string; claim: Claim }
  | { id: string; side: "reality"; text: string; review: Review };

const sponsorPattern = /\b(?:sponsored|discount code|use my code|link in (?:the )?(?:description|bio)|sent this over|paid promotion|partnered with|affiliate link)\b/gi;
export function sponsorHits(text: string) {
  return Array.from(text.matchAll(sponsorPattern), match => match[0].toLowerCase());
}

function httpUrl(value?: string) {
  return value && /^https?:\/\//i.test(value) && URL.canParse(value) ? value : undefined;
}

export function excerptsFrom(evidence: AuditEvidence): Excerpt[] {
  const excerpts: Excerpt[] = [];
  function hype(id: string, claim: Claim) {
    if (claim.quote.trim()) excerpts.push({ id, side: "hype", text: claim.quote, claim });
  }
  function reality(id: string, review: Review) {
    if (review.text.trim()) excerpts.push({ id, side: "reality", text: review.text, review: { ...review, url: httpUrl(review.url) } });
  }
  for (const [i, video] of (evidence.youtube?.videos ?? []).entries()) {
    for (const [j, segment] of video.transcript.entries()) {
      hype("youtube-" + i + "-" + j, { source: "youtube", quote: segment.text, videoId: video.videoId,
        timestampSec: Number.isFinite(segment.startSec) && segment.startSec >= 0 ? segment.startSec : undefined,
        author: video.creator, sponsoredSignal: sponsorHits(segment.text).length > 0 });
    }
    if (video.transcript.reduce((n, segment) => n + segment.text.trim().length, 0) < 120) {
      for (const [field, quote] of [["title", video.title], ["description", video.description]] as const) {
        if (quote && !video.transcript.some(segment => segment.text.trim() === quote.trim())) {
          hype(`youtube-${i}-${field}`, { source: "youtube", quote, videoId: video.videoId,
            author: video.creator, sponsoredSignal: sponsorHits(quote).length > 0 });
        }
      }
    }
  }
  if (evidence.aiOverview?.text) hype("overview", { source: "ai_overview", quote: evidence.aiOverview.text });
  evidence.amazon?.reviews.forEach((r, i) => reality("amazon-" + i,
    { ...r, source: "amazon", url: r.url ?? evidence.amazon?.url }));
  for (const source of ["flipkart", "myntra"] as const) {
    const listing = evidence[source];
    listing?.reviews.forEach((review, i) => reality(source + "-" + i,
      { ...review, source, url: review.url ?? listing.url ?? undefined }));
  }
  for (const post of evidence.x?.posts ?? []) {
    const author = post.author ?? post.handle;
    const id = "x-" + post.tweetId;
    if (post.matchedPhrases.length) {
      hype(id, { source: "x", quote: post.text, url: httpUrl(post.url), author, sponsoredSignal: true });
    } else reality(id, { source: "x", text: post.text, url: post.url, author });
  }
  evidence.maps?.reviews.forEach((r, i) => reality("maps-" + i, { ...r, source: "google_maps" }));
  evidence.reddit?.threads.forEach((r, i) => reality("reddit-" + i, { text: r.snippet, url: r.url, source: "reddit" }));
  return excerpts;
}

/** Share the model's character budget across sources so long transcripts cannot crowd out reviews. */
export function modelExcerpts(excerpts: Excerpt[]) {
  const groups = new Map<string, Excerpt[]>();
  for (const item of excerpts) {
    const key = item.side === "hype" ? item.claim.source : item.review.source;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  const selected: Array<{ id: string; text: string }> = [];
  for (const group of groups.values()) {
    let remaining = Math.floor(11_500 / groups.size);
    for (const item of group) {
      const excerpt = { id: item.id, text: item.text.slice(0, 700) };
      const size = JSON.stringify(excerpt).length + 1;
      if (remaining < size) continue;
      selected.push(excerpt);
      remaining -= size;
    }
  }
  return selected;
}

/** Stock and price are listing facts, separate from customer review excerpts. */
export function instamartListing(evidence: AuditEvidence) {
  const listing = evidence.instamart;
  return listing?.spinId || listing?.title ? listing : undefined;
}

export function metricsFor(evidence: AuditEvidence, excerpts: Excerpt[], sourceStatus: AuditReport["sourceStatus"]) {
  const videos = evidence.youtube?.videos ?? [];
  const creators = new Set<string>();
  const phrases = new Set<string>();
  let transcriptHits = 0;
  for (const video of videos) {
    const hits = video.transcript.flatMap(segment => sponsorHits(segment.text));
    transcriptHits += hits.length;
    const signals = [...hits, ...sponsorHits(video.title), ...sponsorHits(video.description ?? ""), ...video.matchedPhrases];
    for (const phrase of signals) phrases.add(phrase);
    if (signals.length && video.creator) creators.add(video.creator);
  }
  for (const post of evidence.x?.posts ?? []) {
    post.matchedPhrases.forEach(phrase => phrases.add(phrase));
    const author = post.author ?? post.handle;
    if (post.matchedPhrases.length && author) creators.add(author);
  }
  // Connector samples prioritize critical feedback. Prefer the listing-wide rating where supplied.
  const reviews = [evidence.flipkart, evidence.myntra, evidence.maps, evidence.amazon].flatMap(source => source?.reviews ?? []);
  const ratings = reviews.flatMap(r => r.rating !== undefined && r.rating >= 1 && r.rating <= 5 ? [r.rating] : []);
  const primaryRating = [evidence.flipkart?.averageRating, evidence.myntra?.averageRating, evidence.maps?.rating,
    evidence.amazon?.averageRating].find(value => value !== undefined && value >= 1 && value <= 5);
  const listingRatings = [primaryRating, instamartListing(evidence)?.averageRating]
    .filter((value): value is number => value !== undefined && value >= 1 && value <= 5);
  const ratingSample = listingRatings.length ? listingRatings : ratings;
  const rating = ratingSample.length ? ratingSample.reduce((sum, value) => sum + value, 0) / ratingSample.length : undefined;
  const hype = excerpts.filter(item => item.side === "hype");
  const realityItems = excerpts.filter(item => item.side === "reality");
  const negativeText = /\b(?:fake|waste|worst|bad|scam|sticky|broken|overpriced|disappointed|useless|not worth|hair ?fall|side effect|poor|issue|problem|slow|cold|rude)\b/i;
  const positiveText = /\b(?:effective|genuine|worth|love|great|best|good|excellent|works|recommend|tasty|clean|amazing|helpful|solid)\b/i;
  const negHits = realityItems.filter(item => negativeText.test(item.text)).length;
  const posHits = realityItems.filter(item => positiveText.test(item.text)).length;
  const sentimentFallback = realityItems.length
    ? Math.max(15, Math.min(90, Math.round(52 + 28 * (posHits - negHits) / realityItems.length)))
    : 50;
  const ratingScore = rating === undefined ? sentimentFallback : Math.round(25 * (rating - 1));
  const realityScore = rating !== undefined && negHits > posHits && ratings.length === 0
    ? Math.max(15, ratingScore - Math.round(20 * negHits / Math.max(1, realityItems.length)))
    : ratingScore;
  const promotional = hype.filter(item => /\b(best|perfect|amazing|must[- ](?:have|visit)|flawless|incredible|love|excellent|game[- ]changer|shocking|viral|miracle|guaranteed|100%|regrowth|unboxing)\b/i.test(item.text));
  const hypeScore = hype.length
    ? Math.min(100, 42 + Math.round(45 * promotional.length / hype.length) + (phrases.size ? 13 : 0))
    : 40;
  const realityCount = realityItems.length;
  const comparable = (hype.length > 0 && (realityCount > 0 || rating !== undefined))
    || realityCount >= 2 || (realityCount > 0 && rating !== undefined);
  const successful = Object.values(sourceStatus).filter(s => s.status === "ok" && s.count > 0).length;
  const confidence = comparable ? Math.min(100, 10 * successful + 5 * Math.min(realityCount, 8) + 2 * Math.min(hype.length, 10)) : 0;
  const critical = evidence.amazon?.reviews.filter(r => r.rating !== undefined && r.rating <= 3).length ?? 0;
  if (evidence.amazon) sourceStatus.amazon.note = critical + " sampled Amazon reviews rated 3 stars or lower.";
  if (evidence.maps) {
    const rated = evidence.maps.reviews.filter(r => r.rating !== undefined && r.rating >= 1 && r.rating <= 5);
    const low = rated.filter(r => r.rating! <= 2).length;
    sourceStatus.google_maps.note = rated.length
      ? low + "/" + rated.length + " rated reviews in the low-sorted sample have 1–2 stars (" + Math.round(100 * low / rated.length) + "%)."
      : "No rated Maps reviews in this sample.";
  }
  if (evidence.youtube) sourceStatus.youtube.note = transcriptHits + " sponsor phrase hits in sampled transcript segments.";
  return { scores: { realityScore, hypeScore, hypeGap: hypeScore - realityScore, confidence }, comparable,
    realityCount, hypeCount: hype.length, sponsorSignals: { detected: phrases.size > 0, matchedPhrases: [...phrases], flaggedCreators: [...creators] } };
}
