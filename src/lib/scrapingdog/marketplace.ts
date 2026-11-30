import type { NormalizedFlipkartData } from "@/types/audit";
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

export function firstListing(response: Item, domain: string) {
  const data = { ...response, ...row(response.result) };
  for (const item of [data.results, data.search_results, data.products].flatMap(rows)) {
    if ([item.sponsored, item.is_sponsored, item.isSponsored, item.ad].some(flagged)) continue;
    for (const link of [item.product_url, item.link, item.url, item.landingPageUrl]) {
      const url = listingUrl(link, domain);
      if (url) return url;
    }
  }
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

export function normalizeListing(response: Item, url: string): NormalizedFlipkartData {
  const data = { ...response, ...row(response.result) };
  const product = { ...data, ...row(Array.isArray(data.product_results) ? data.product_results[0] : data.product_results) };
  const reviews = [product.reviews, product.customer_reviews, product.top_reviews, product.rating_reviews].flatMap(rows);
  const seen = new Set<string>();
  const normalizedReviews = reviews.flatMap(r => {
    const quote = text(r.review) ?? text(r.text) ?? text(r.comment) ?? text(r.title);
    const author = text(r.author) ?? text(r.user) ?? text(r.name);
    const key = JSON.stringify([author, quote]);
    if (!quote || seen.has(key)) return [];
    seen.add(key);
    return [{ text: quote, author, rating: number(r.rating), verified: buyerBadge(r.verified ?? r.certified_buyer),
      url: webUrl(r.link) ?? webUrl(r.url) ?? url }];
  });
  const image = Array.isArray(product.images) ? product.images[0] : undefined;
  const price = row(product.pricing).current_price ?? product.price ?? product.current_price;
  return { url, title: text(product.title) ?? text(product.name) ?? text(product.productName),
    brand: text(product.brand) ?? text(row(product.brand).name),
    price: simpleValue(price) ?? simpleValue(row(price).value),
    imageUrl: webUrl(image) ?? webUrl(row(image).url) ?? webUrl(row(image).src) ?? webUrl(product.image) ?? webUrl(product.imageUrl),
    averageRating: number(product.rating) ?? number(product.averageRating),
    totalRatings: number(product.rating_count) ?? number(product.reviews_count) ?? number(product.ratingCount) ?? number(product.totalRatings),
    reviews: normalizedReviews, specifications: specifications(product.specifications) };
}
