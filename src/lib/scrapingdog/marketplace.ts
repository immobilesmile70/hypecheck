import type { NormalizedAlternative, NormalizedFlipkartData } from "@/types/audit";
import { number, row, rows, text, webUrl } from "./fields";

type Item = Record<string, unknown>;

export function listingUrl(value: unknown, domain: string) {
  const path = text(value);
  if (!path || !URL.canParse(path, "https://www." + domain)) return undefined;
  const url = new URL(path, "https://www." + domain);
  if (url.hostname !== domain && !url.hostname.endsWith("." + domain)) return undefined;
  if (url.port || !webUrl(url.href)) return undefined;
  return url.href;
}

function flagged(value: unknown) {
  return value === true || value === 1 || /^(true|1|yes|sponsored|ad)$/i.test(text(value) ?? "");
}

function isAdListing(item: Item, url: string) {
  if ([item.sponsored, item.is_sponsored, item.isSponsored, item.ad, item.isPLA].some(flagged)) return true;
  if (text(item.adId)) return true;
  // Flipkart sponsored search placements carry `iid=en_` on the product URL without a `sponsored` boolean.
  try {
    const parsed = new URL(url);
    if (parsed.hostname.endsWith("flipkart.com") && /^en_/i.test(parsed.searchParams.get("iid") ?? "")) return true;
  } catch { /* ignore */ }
  return false;
}

const merchPattern = /\b(?:t[- ]?shirts?|tees?|hoodies?|sweatshirts?|kurtas?|kurtis?|shirts?|tops?|dresses?|jeans|trousers?|posters?|wall\s*art|stickers?|keychains?|fridge\s*magnets?|phone\s*cases?|back\s*covers?|mobile\s*covers?|coffee\s*mugs?|printed\s*mugs?|typography|printed|apparel|clothing|merch|cases?|covers?|bumpers?|tempered\s*glass|screen\s*protectors?|screen\s*guards?|lens\s*protectors?|chargers?|adapters?|cables?|straps?|bands?|pouches?|sleeves?|skins?|stands?|mounts?|holders?|docks?|ear\s*tips?|dummy)\b/i;

export function isMismatchedMerch(candidate: string, query: string) {
  if (merchPattern.test(candidate) && !merchPattern.test(query)) return true;
  // Reject "Accessory for <Device>" / "Compatible with <Device>" listings when searching for the device itself.
  const qWords = query.trim().toLowerCase().match(/[a-z0-9]{2,}/g) ?? [];
  if (qWords.length >= 1 && !/\b(?:for|compatible|fits)\b/i.test(query)) {
    const escaped = qWords.slice(0, 3).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
    if (new RegExp(`\\b(?:for|compatible\\s+with|fits)\\s+(?:apple\\s+|samsung\\s+)?${escaped}\\b`, "i").test(candidate)) {
      return true;
    }
  }
  return false;
}

function queryTokens(value: string) {
  return [...new Set((value.toLowerCase().match(/[a-z0-9]{2,}/g) ?? [])
    .filter(w => !/^(?:for|the|and|with|men|women|pack|online|india|buy|ml|gm|kg|cm)$/.test(w)))];
}

export function matchesProductQuery(candidate: string, query: string) {
  if (!candidate.trim()) return false;
  if (isMismatchedMerch(candidate, query)) return false;
  const tokens = queryTokens(query);
  if (!tokens.length) return true;
  const lower = candidate.toLowerCase();
  const hits = tokens.filter(t => lower.includes(t)).length;
  const required = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.6);
  return hits >= required;
}

function itemTitle(item: Item) {
  return text(item.title) ?? text(item.productName) ?? text(item.product) ?? text(item.name) ?? "";
}

export function bestListing(response: Item, domain: string, query?: string): { url: string; item: Item } | undefined {
  const data = { ...response, ...row(response.result) };
  const candidates: Array<{ url: string; item: Item; score: number; hasText: boolean; hasRating: boolean; index: number }> = [];
  const tokens = query ? queryTokens(query) : [];
  const items = [data.results, data.search_results, data.products].flatMap(rows);

  items.forEach((item, index) => {
    let url: string | undefined;
    for (const link of [item.product_url, item.link, item.url, item.landingPageUrl]) {
      url = listingUrl(link, domain);
      if (url) break;
    }
    if (!url || isAdListing(item, url)) return;
    const title = itemTitle(item).toLowerCase();
    const brand = (text(item.brand) ?? "").toLowerCase();
    const pathWords = new URL(url).pathname.toLowerCase().replace(/[^a-z0-9]+/g, " ");
    const combinedText = (title + " " + brand).trim();
    const haystack = combinedText || pathWords;
    if (query && isMismatchedMerch(haystack + " " + pathWords, query)) return;
    const score = tokens.length ? tokens.filter(t => haystack.includes(t)).length : 1;
    const hasRating = number(item.rating) !== undefined;
    candidates.push({ url, item, score, hasText: Boolean(combinedText), hasRating, index });
  });

  if (!candidates.length) return undefined;
  if (tokens.length) {
    const strictMin = tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.6);
    const asksCombo = /\b(?:combo|bundle|hamper)\b/i.test(query ?? "");
    const matched = candidates.filter(c => c.score >= (c.hasText ? strictMin : 1));
    if (!matched.length) return undefined;
    const rank = (c: typeof matched[number]) => {
      const label = itemTitle(c.item);
      const comboPenalty = !asksCombo && /\b(?:combo|bundle|hamper)\b/i.test(label) ? 50 : 0;
      const extraWords = (label.match(/\S+/g)?.length ?? 0);
      return c.score * 100 - extraWords - comboPenalty;
    };
    matched.sort((a, b) => (rank(b) - rank(a)) || (Number(b.hasRating) - Number(a.hasRating)) || (a.index - b.index));
    return { url: matched[0].url, item: matched[0].item };
  }
  return { url: candidates[0].url, item: candidates[0].item };
}

export function firstListing(response: Item, domain: string, query?: string) {
  return bestListing(response, domain, query)?.url;
}

/** Keep the other matching organic listings so the report can offer a real alternative. */
export function listingAlternatives(response: Item, domain: string, query?: string, excludeUrl?: string): NormalizedAlternative[] {
  const data = { ...response, ...row(response.result) };
  const items = [data.results, data.search_results, data.products].flatMap(rows);
  const alternatives: NormalizedAlternative[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    let url: string | undefined;
    for (const link of [item.product_url, item.link, item.url, item.landingPageUrl]) {
      url = listingUrl(link, domain);
      if (url) break;
    }
    if (!url || url === excludeUrl || isAdListing(item, url)) continue;
    const title = itemTitle(item).trim();
    if (!title || title.split(/\s+/).length < 2 || seen.has(url)) continue;
    // Competing listings rarely repeat every query word, so only reject obvious merch/accessory mismatches.
    if (query && isMismatchedMerch(title, query)) continue;
    seen.add(url);
    alternatives.push({ name: title, url,
      rating: number(item.rating) ?? number(item.averageRating),
      totalRatings: number(item.rating_count) ?? number(item.reviews_count) ?? number(item.totalRatings) ?? number(item.reviews),
      price: simpleValue(item.price) ?? simpleValue(item.offer_price) ?? simpleValue(item.discounted_price) });
  }
  return alternatives.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)
    || (b.totalRatings ?? 0) - (a.totalRatings ?? 0)).slice(0, 4);
}

function simpleValue(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : text(value);
}

function specifications(value: unknown) {
  const entries: Array<[string, string]> = [];
  if (Array.isArray(value)) {
    for (const spec of rows(value)) {
      const key = text(spec.key) ?? text(spec.name) ?? text(spec.type);
      const val = simpleValue(spec.value);
      if (key && val) entries.push([key, val]);
    }
  } else {
    for (const [key, v] of Object.entries(row(value))) {
      const val = simpleValue(v);
      if (val) entries.push([key, val]);
    }
  }
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function buyerBadge(value: unknown) {
  if (typeof value === "boolean") return value;
  const badge = text(value);
  if (/^(true|certified buyer|verified(?: purchase| buyer)?)$/i.test(badge ?? "")) return true;
  if (/^(false|not verified)$/i.test(badge ?? "")) return false;
}

function myntraAlbumImage(media: unknown) {
  for (const album of rows(row(media).albums)) {
    for (const img of rows(album.images)) {
      const link = webUrl(img.secureSrc) ?? webUrl(img.imageURL) ?? webUrl(img.src);
      if (link) return link;
    }
  }
}

export function normalizeListing(response: Item, url: string, fallback: Item = {}): NormalizedFlipkartData {
  const data = { ...response, ...row(response.result) };
  const product = { ...data, ...row(Array.isArray(data.product_results) ? data.product_results[0] : data.product_results) };
  const ratingsObj = row(product.ratings);
  const reviewInfo = row(ratingsObj.reviewInfo);
  const ratingsReviews = row(product.ratings_reviews);

  const reviews = [
    product.reviews, product.customer_reviews, product.top_reviews, product.rating_reviews,
    reviewInfo.topReviews, reviewInfo.topImageReviews,
  ].flatMap(rows);

  const seen = new Set<string>();
  const normalizedReviews = reviews.flatMap(r => {
    const quote = text(r.review) ?? text(r.text) ?? text(r.comment) ?? text(r.reviewText) ?? text(r.body) ?? text(r.title);
    const author = text(r.author) ?? text(r.user) ?? text(r.name) ?? text(r.userName);
    const key = JSON.stringify([author, quote]);
    if (!quote || seen.has(key)) return [];
    seen.add(key);
    return [{ text: quote, author, rating: number(r.rating) ?? number(r.userRating) ?? number(r.stars),
      verified: buyerBadge(r.verified ?? r.certified_buyer),
      url: webUrl(r.link) ?? webUrl(r.url) ?? url }];
  });

  const image = Array.isArray(product.images) ? product.images[0] : undefined;
  const pricing = row(product.pricing);
  const priceObj = row(product.price);
  const price = pricing.current_price ?? priceObj.discounted ?? priceObj.mrp ?? product.price ?? product.current_price ?? product.mrp ?? fallback.price;

  const avgRating = number(product.rating) ?? number(product.averageRating)
    ?? number(ratingsObj.averageRating) ?? number(ratingsReviews.rating) ?? number(ratingsReviews.average_rating)
    ?? number(fallback.rating);
  const rawTotal = number(product.rating_count) ?? number(product.reviews_count)
    ?? number(product.ratingCount) ?? number(product.totalRatings) ?? number(ratingsObj.totalCount)
    ?? number(ratingsReviews.ratings_count) ?? number(fallback.ratings_count) ?? number(fallback.ratingCount);
  const totalRatings = rawTotal && rawTotal > 0 ? rawTotal : (number(fallback.ratings_count) ?? number(fallback.ratingCount));

  return { url,
    title: text(product.title) ?? text(product.name) ?? text(product.productName) ?? text(fallback.title) ?? text(fallback.productName),
    brand: text(product.brand) ?? text(row(product.brand).name) ?? text(fallback.brand),
    price: simpleValue(price) ?? simpleValue(row(price).value),
    imageUrl: webUrl(product.main_image) ?? webUrl(image) ?? webUrl(row(image).url) ?? webUrl(row(image).src)
      ?? myntraAlbumImage(product.media) ?? webUrl(product.image) ?? webUrl(product.imageUrl)
      ?? webUrl(fallback.image) ?? webUrl(fallback.searchImage),
    averageRating: avgRating && avgRating >= 1 && avgRating <= 5 ? Math.round(avgRating * 100) / 100 : undefined,
    totalRatings,
    reviews: normalizedReviews, specifications: specifications(product.specifications) };
}
