import type { AuditEvidence, AuditReport, ContradictionItem } from "@/types/audit";
import { sampleTranscript } from "@/lib/transcript";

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

const claimLike = /\b(?:best|perfect|amazing|must[- ](?:have|buy|try)|flawless|incredible|game[- ]changer|revolutionary|premium|advanced|ultimate|guaranteed|100%|long[- ]lasting|superior|unbeatable|no\.?\s*1|#1|battery|charg(?:e|ing)|playtime|sound|audio|bass|noise|cancel(?:lation|ling)?|anc|mic(?:rophone)?|camera|display|screen|performance|speed|quality|durable|waterproof|fit|comfort|price|value|delivery|taste|texture|service|clean|hygiene|portion|wait|ambience|original|genuine|organic|natural|clinically|dermatologist|paraben|sulphate|free)\b/i;

/** Product-page copy is a promotional claim, not a customer review. */
export function listingClaims(evidence: AuditEvidence) {
  const claims: Array<{ id: string; text: string }> = [];
  const amazon = evidence.amazon;
  if (amazon?.title && amazon.title.trim().split(/\s+/).length >= 3 && claimLike.test(amazon.title)) {
    claims.push({ id: "listing-amazon-title", text: amazon.title.trim() });
  }
  for (const [index, feature] of (amazon?.features ?? []).entries()) {
    if (claims.length >= 6) break;
    if (feature.trim().length >= 12) claims.push({ id: "listing-amazon-feature-" + index, text: feature.trim() });
  }
  for (const source of ["flipkart", "myntra"] as const) {
    const title = evidence[source]?.title?.trim();
    if (title && title.split(/\s+/).length >= 3 && claimLike.test(title)) {
      claims.push({ id: "listing-" + source + "-title", text: title });
    }
  }
  return claims;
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
    const windows = sampleTranscript(video.transcript, 6);
    windows.forEach((window, j) => hype("youtube-" + i + "-" + j, {
      source: "youtube", quote: window.text, videoId: video.videoId, timestampSec: window.startSec,
      author: video.creator, sponsoredSignal: sponsorHits(window.text).length > 0,
    }));
    const transcriptChars = video.transcript.reduce((n, segment) => n + segment.text.trim().length, 0);
    const alreadySaid = (value: string) => windows.some(window => window.text.includes(value.trim()));
    if (video.title && (transcriptChars < 120 || claimLike.test(video.title)) && !alreadySaid(video.title)) {
      hype("youtube-" + i + "-title", { source: "youtube", quote: video.title, videoId: video.videoId,
        author: video.creator, sponsoredSignal: sponsorHits(video.title).length > 0 });
    }
    if (transcriptChars < 120 && video.description && !alreadySaid(video.description)) {
      hype("youtube-" + i + "-description", { source: "youtube", quote: video.description, videoId: video.videoId,
        author: video.creator, sponsoredSignal: sponsorHits(video.description).length > 0 });
    }
    (video.comments ?? []).forEach((comment, j) => reality("youtube-comment-" + i + "-" + j, {
      text: comment.text, source: "youtube", author: comment.author, url: comment.url,
    }));
  }
  if (evidence.aiOverview?.text) hype("overview", { source: "ai_overview", quote: evidence.aiOverview.text });
  for (const claim of listingClaims(evidence)) {
    const author = claim.id.startsWith("listing-flipkart") ? evidence.flipkart?.brand
      : claim.id.startsWith("listing-myntra") ? evidence.myntra?.brand : evidence.amazon?.brand;
    hype(claim.id, { source: "listing", quote: claim.text, author });
  }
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

function spread<T>(items: T[], max: number) {
  if (items.length <= max || max <= 0) return items.slice(0, Math.max(0, max));
  if (max === 1) return [items[Math.floor((items.length - 1) / 2)]];
  const picked = new Set<number>();
  for (let i = 0; i < max; i++) picked.add(Math.round((i * (items.length - 1)) / (max - 1)));
  return [...picked].sort((a, b) => a - b).map(index => items[index]);
}

/** Share the model's character budget across sources and sample the whole source, not just its opening. */
export function modelExcerpts(excerpts: Excerpt[]) {
  const groups = new Map<string, Excerpt[]>();
  for (const item of excerpts) {
    const key = item.side === "hype" ? item.claim.source : item.review.source;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  const budget = 11_500;
  const selected: Array<{ id: string; text: string }> = [];
  const chosen = new Set<string>();
  const perGroup = Math.floor(budget / Math.max(1, groups.size));
  const sizeOf = (item: Excerpt) => JSON.stringify({ id: item.id, text: item.text.slice(0, 700) }).length + 1;

  function fill(group: Excerpt[], allowance: number) {
    const average = group.reduce((sum, item) => sum + sizeOf(item), 0) / Math.max(1, group.length);
    const maxItems = Math.max(1, Math.floor(allowance / Math.max(60, average)));
    let remaining = allowance;
    for (const item of spread(group, maxItems)) {
      if (chosen.has(item.id)) continue;
      const size = sizeOf(item);
      if (remaining < size) continue;
      selected.push({ id: item.id, text: item.text.slice(0, 700) });
      chosen.add(item.id);
      remaining -= size;
    }
    return remaining;
  }

  for (const group of groups.values()) fill(group, perGroup);
  let remaining = budget - selected.reduce((sum, item) => sum + JSON.stringify(item).length + 1, 0);
  if (remaining > 0) {
    for (const group of groups.values()) {
      remaining = fill(group, remaining);
      if (remaining <= 0) break;
    }
  }
  return selected;
}

/** Stock and price are listing facts, separate from customer review excerpts. */
export function instamartListing(evidence: AuditEvidence) {
  const listing = evidence.instamart;
  return listing?.spinId || listing?.title ? listing : undefined;
}

function validRating(value?: number) {
  return value !== undefined && value >= 1 && value <= 5 ? value : undefined;
}

/** Prefer the listing-wide rating, weighting sources by their public rating counts when supplied. */
export function listingRating(evidence: AuditEvidence) {
  const entries = [
    { rating: validRating(evidence.amazon?.averageRating), count: evidence.amazon?.totalRatings },
    { rating: validRating(evidence.flipkart?.averageRating), count: evidence.flipkart?.totalRatings },
    { rating: validRating(evidence.myntra?.averageRating), count: evidence.myntra?.totalRatings },
    { rating: validRating(evidence.maps?.rating), count: evidence.maps?.reviewCount },
    { rating: validRating(evidence.instamart?.averageRating), count: evidence.instamart?.totalRatings },
  ].flatMap(entry => entry.rating === undefined ? [] : [{ rating: entry.rating, weight: entry.count && entry.count > 0 ? entry.count : 1 }]);
  if (!entries.length) return undefined;
  const weight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  return entries.reduce((sum, entry) => sum + entry.rating * entry.weight, 0) / weight;
}

export function metricsFor(evidence: AuditEvidence, excerpts: Excerpt[], sourceStatus: AuditReport["sourceStatus"]) {
  const videos = evidence.youtube?.videos ?? [];
  const creators = new Set<string>();
  const phrases = new Set<string>();
  let transcriptHits = 0;
  let sponsorVideos = 0;
  for (const video of videos) {
    const hits = video.transcript.flatMap(segment => sponsorHits(segment.text));
    transcriptHits += hits.length;
    const signals = [...hits, ...sponsorHits(video.title), ...sponsorHits(video.description ?? ""), ...video.matchedPhrases];
    for (const phrase of signals) phrases.add(phrase);
    if (signals.length) {
      sponsorVideos++;
      if (video.creator) creators.add(video.creator);
    }
  }
  let sponsorPosts = 0;
  for (const post of evidence.x?.posts ?? []) {
    post.matchedPhrases.forEach(phrase => phrases.add(phrase));
    const author = post.author ?? post.handle;
    if (post.matchedPhrases.length) {
      sponsorPosts++;
      if (author) creators.add(author);
    }
  }
  // Connector samples prioritize critical feedback. Prefer the listing-wide rating where supplied.
  const reviews = [evidence.flipkart, evidence.myntra, evidence.maps, evidence.amazon].flatMap(source => source?.reviews ?? []);
  const reviewRatings = reviews.flatMap(review => {
    const rating = validRating(review.rating);
    return rating === undefined ? [] : [rating];
  });
  const rating = listingRating(evidence);
  const hype = excerpts.filter(item => item.side === "hype");
  const realityItems = excerpts.filter(item => item.side === "reality");
  const negativeText = /\b(?:fake|waste|worst|bad|scam|sticky|broken|broke|cracked|overpriced|disappointed|disappointing|useless|not worth|hair ?fall|side effect|poor|issue|problem|slow|cold|rude|leak(?:s|ing|ed)?|flimsy|drain(?:s|ed|ing)?|lag(?:s|gy|ging)?|uncomfortable|painful|hurt(?:s|ing)?|itch(?:y|ing)?|rash|allerg(?:y|ic)|smell(?:s|ed)?|stale|dirty|late|delayed|damaged|missing|refund|return|warranty)\b/i;
  const positiveText = /\b(?:effective|genuine|worth|love|great|best|good|excellent|works|recommend|tasty|clean|amazing|helpful|solid|comfort\w*|soft|durable|held (?:up|its shape)|true to size|fits? well|no issues?)\b/i;
  let positive = 0;
  let negative = 0;
  let neutral = 0;
  for (const item of realityItems) {
    const rating = validRating(item.review.rating);
    if (rating !== undefined) {
      if (rating <= 2) negative++;
      else if (rating >= 4) positive++;
      else neutral++;
    } else if (negativeText.test(item.text)) negative++;
    else if (positiveText.test(item.text)) positive++;
    else neutral++;
  }
  const totalSentiment = positive + negative + neutral;
  const sentimentScore = totalSentiment ? Math.max(10, Math.min(90, Math.round(52 + 38 * (positive - negative) / totalSentiment))) : undefined;
  const ratingScore = rating === undefined ? undefined : Math.round(25 * (rating - 1));
  const reviewRating = reviewRatings.length ? reviewRatings.reduce((sum, value) => sum + value, 0) / reviewRatings.length : undefined;
  const reviewScore = reviewRating === undefined ? undefined : Math.round(25 * (reviewRating - 1));
  let realityScore = 50;
  if (ratingScore !== undefined && reviewScore !== undefined && sentimentScore !== undefined) {
    realityScore = Math.round(0.6 * ratingScore + 0.25 * reviewScore + 0.15 * sentimentScore);
  } else if (ratingScore !== undefined && sentimentScore !== undefined) {
    realityScore = Math.round(0.8 * ratingScore + 0.2 * sentimentScore);
  } else if (ratingScore !== undefined) {
    realityScore = ratingScore;
  } else if (reviewScore !== undefined && sentimentScore !== undefined) {
    realityScore = Math.round(0.6 * reviewScore + 0.4 * sentimentScore);
  } else if (reviewScore !== undefined) {
    realityScore = reviewScore;
  } else if (sentimentScore !== undefined) {
    realityScore = sentimentScore;
  }
  realityScore = Math.max(0, Math.min(100, realityScore));

  const promotional = hype.filter(item => /\b(?:best|perfect|amazing|must[- ](?:have|visit)|flawless|incredible|love|excellent|game[- ]changer|shocking|viral|miracle|guaranteed|100%|regrowth|unboxing|premium|advanced|ultimate|revolutionary|superior|unbeatable)\b/i.test(item.text));
  const sourceKinds = new Set(hype.map(item => item.claim.source));
  const sponsorRatio = sourceKinds.size ? Math.min(1, (sponsorVideos + sponsorPosts) / sourceKinds.size) : 0;
  const volume = Math.min(1, hype.length / 10);
  const hypeScore = hype.length
    ? Math.max(0, Math.min(100, Math.round(30 + 40 * promotional.length / hype.length + 20 * sponsorRatio + 10 * volume)))
    : 0;
  const realityCount = realityItems.length;
  const comparable = (hype.length > 0 && (realityCount > 0 || rating !== undefined))
    || realityCount >= 2 || (realityCount > 0 && rating !== undefined);
  const successful = Object.values(sourceStatus).filter(s => s.status === "ok" && s.count > 0).length;
  const confidence = comparable
    ? Math.min(100, 12 + 9 * successful + 4 * Math.min(realityCount, 10) + 3 * Math.min(hype.length, 8) + (rating !== undefined ? 8 : 0))
    : 0;
  const critical = evidence.amazon?.reviews.filter(r => r.rating !== undefined && r.rating <= 3).length ?? 0;
  if (evidence.amazon) {
    const defects = evidence.amazon.defectSnippets.length ? " Recurring defects: " + evidence.amazon.defectSnippets.slice(0, 2).join("; ") + "." : "";
    sourceStatus.amazon.note = critical + " sampled Amazon reviews rated 3 stars or lower." + defects;
  }
  if (evidence.maps) {
    const rated = evidence.maps.reviews.filter(r => r.rating !== undefined && r.rating >= 1 && r.rating <= 5);
    const low = rated.filter(r => r.rating! <= 2).length;
    sourceStatus.google_maps.note = rated.length
      ? low + "/" + rated.length + " rated reviews in the low-sorted sample have 1–2 stars (" + Math.round(100 * low / rated.length) + "%)."
      : "No rated Maps reviews in this sample.";
  }
  if (evidence.youtube) {
    const commentCount = videos.reduce((sum, video) => sum + (video.comments?.length ?? 0), 0);
    sourceStatus.youtube.note = transcriptHits + " sponsor phrase hits in sampled transcript segments."
      + (commentCount ? " " + commentCount + " viewer comments." : "");
  }
  return { scores: { realityScore, hypeScore, hypeGap: hypeScore - realityScore, confidence }, comparable,
    realityCount, hypeCount: hype.length, sponsorSignals: { detected: phrases.size > 0, matchedPhrases: [...phrases], flaggedCreators: [...creators] } };
}
