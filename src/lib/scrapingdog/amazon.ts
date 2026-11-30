import type { NormalizedAlternative, NormalizedAmazonData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, row, rows, text, webUrl } from "./fields";
import { isMismatchedMerch, matchesProductQuery } from "./marketplace";

function verified(value: unknown) {
  if (typeof value === "boolean") return value;
  const badge = text(value)?.toLowerCase();
  if (badge === "verified purchase" || badge === "true") return true;
  if (badge === "not verified" || badge === "false") return false;
  return undefined;
}

/** Keep verbatim snippets where a two-word phrase recurs in distinct review texts. */
function recurringSnippets(reviews: NormalizedAmazonData["reviews"]) {
  const byPhrase = new Map<string, Set<string>>();
  const filler = /^(?:the|and|for|was|with|this|that|have|but|very|they|from|after)$/;
  for (const { text: quote } of reviews) {
    const words = quote.toLowerCase().match(/[a-z]+/g) ?? [];
    for (let i = 1; i < words.length; i++) {
      if (filler.test(words[i]) || filler.test(words[i-1])) continue;
      const phrase = words[i-1] + " " + words[i];
      const quotes = byPhrase.get(phrase) ?? new Set<string>();
      quotes.add(quote);
      byPhrase.set(phrase, quotes);
    }
  }
  return [...new Set([...byPhrase.values()].filter(quotes => quotes.size > 1).map(quotes => [...quotes][0]))].slice(0, 5);
}

function cleanCopy(value: string) {
  return value.replace(/<[^>]*>/g, " ").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
}

function featureList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(item => {
      const direct = text(item);
      if (direct) return [direct];
      const record = row(item);
      const nested = text(record.text) ?? text(record.title) ?? text(record.snippet) ?? text(record.value);
      return nested ? [nested] : [];
    });
  }
  const single = text(value);
  return single ? [single] : [];
}

/** Marketing bullets and the opening description sentences are claims, not review evidence. */
function productFeatures(product: Record<string, unknown>) {
  const values = [
    ...featureList(product.feature_bullets),
    ...featureList(product.about_this_item),
    ...featureList(product.features),
  ].map(cleanCopy);
  const description = text(product.description);
  if (description) values.push(...cleanCopy(description).split(/(?<=[.!?])\s+/).slice(0, 2));
  return [...new Set(values.filter(value => value.length >= 12 && value.length <= 400))].slice(0, 8);
}

function amazonAlternatives(response: Record<string, unknown>, domain: string, query: string,
  excludeAsin?: string): NormalizedAlternative[] {
  const alternatives = rows(response.results).flatMap(item => {
    if (item.sponsored === true || item.is_sponsored === true) return [];
    const asin = text(item.asin)?.toUpperCase();
    if (!asin || !/^[A-Z0-9]{10}$/.test(asin) || asin === excludeAsin) return [];
    const title = text(item.title)?.trim();
    // Competing products need not repeat every query word; keep the organic result set.
    if (!title || title.split(/\s+/).length < 2 || isMismatchedMerch(title, query)) return [];
    const url = webUrl(item.link) ?? webUrl(item.url) ?? (domain ? "https://www.amazon." + domain + "/dp/" + asin : undefined);
    return [{ name: title, url, rating: number(item.rating) ?? number(item.average_rating),
      totalRatings: number(item.reviews) ?? number(item.rating_count) ?? number(item.total_reviews),
      price: text(item.price) }];
  });
  return alternatives.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)
    || (b.totalRatings ?? 0) - (a.totalRatings ?? 0)).slice(0, 4);
}

async function findAsin(query: string, domain: string) {
  const search = await scrapingdogGet<Record<string, unknown>>("/amazon/search", { query, domain }, 10_000)
    .catch(() => null);
  const organic = search ? rows(search.results).find(item => item.sponsored !== true
    && item.is_sponsored !== true && /^[A-Z0-9]{10}$/i.test(text(item.asin) ?? "")
    && (!text(item.title) || matchesProductQuery(text(item.title)!, query))) : undefined;
  const asin = text(organic?.asin)?.toUpperCase();
  const alternatives = search ? amazonAlternatives(search, domain, query, asin) : [];
  if (asin) return { asin, alternatives };

  const results = await scrapingdogGet<Record<string, unknown>>("/google", {
    query: "amazon." + domain + " " + query, country: domain === "in" ? "in" : "us", advance_search: true,
  }, 12_000);
  for (const item of rows(results.organic_results)) {
    const link = webUrl(item.link) ?? webUrl(item.url);
    if (!link) continue;
    const url = new URL(link);
    if (!new RegExp("(^|\\.)amazon\\." + domain + "$", "i").test(url.hostname)) continue;
    const itemTitle = text(item.title);
    if (itemTitle && !matchesProductQuery(itemTitle, query)) continue;
    const found = url.pathname.match(/\/dp\/([A-Z0-9]{10})(?:\/|$)/i)?.[1];
    if (found) return { asin: found.toUpperCase(), alternatives };
  }
  return { asin: undefined, alternatives };
}

export async function fetchAmazonData({ query, asin, domain = "in" }: {
  query: string; asin?: string | null; domain?: string;
}): Promise<NormalizedAmazonData> {
  const directAsin = text(asin)?.toUpperCase();
  let alternatives: NormalizedAlternative[] = [];
  if (directAsin) {
    // A direct product URL still deserves alternatives; search by the routed product name.
    const searchable = query.trim() && !/^https?:\/\//i.test(query.trim()) && !/^[A-Z0-9]{10}$/i.test(query.trim());
    if (searchable) {
      const search = await scrapingdogGet<Record<string, unknown>>("/amazon/search", {
        query: query.trim(), domain,
      }, 10_000).catch(() => null);
      if (search) alternatives = amazonAlternatives(search, domain, query, directAsin);
    }
    asin = directAsin;
  } else {
    const found = await findAsin(query.trim(), domain);
    asin = found.asin;
    alternatives = found.alternatives;
  }
  if (!asin) return { asin: null, reviews: [], defectSnippets: [], alternatives };
  const product = await scrapingdogGet<Record<string, unknown>>("/amazon/product", {
    domain, asin, country: domain === "in" ? "in" : "us",
  });
  const title = text(product.title);
  if (!directAsin && query.trim() && title && isMismatchedMerch(title, query)) {
    return { asin: null, reviews: [], defectSnippets: [], alternatives };
  }
  const reviews = rows(product.customer_reviews).flatMap(item => {
    const quote = text(item.review_snippet) ?? text(item.review) ?? text(item.review_title);
    if (!quote) return [];
    return [{ text: quote, author: text(item.customer_name) ?? text(item.user), rating: number(item.rating),
      verified: verified(item.verified_purchase ?? item.verified),
      url: webUrl(item.review_url) ?? webUrl(item.link) }];
  });
  return {
    asin, title: text(product.title), brand: text(product.brand), availability: text(product.availability_status),
    price: text(product.price) ?? text(product.list_price) ?? (number(product.price ?? product.list_price)?.toString()),
    url: webUrl(product.url) ?? (/^[a-z.]+$/i.test(domain) ? "https://www.amazon." + domain + "/dp/" + asin : undefined),
    imageUrl: webUrl(Array.isArray(product.images) ? product.images[0] : undefined),
    averageRating: number(product.average_rating), totalRatings: number(product.total_reviews),
    reviews, defectSnippets: recurringSnippets(reviews.filter(review => review.rating !== undefined && review.rating <= 3)),
    features: productFeatures(product), alternatives,
  };
}
