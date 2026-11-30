import type { NormalizedAmazonData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, rows, text, webUrl } from "./fields";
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

async function findAsin(query: string, domain: string) {
  const search = await scrapingdogGet<Record<string, unknown>>("/amazon/search", { query, domain }, 10_000)
    .catch(() => null);
  const organic = rows(search?.results).find(item => item.sponsored !== true
    && item.is_sponsored !== true && /^[A-Z0-9]{10}$/i.test(text(item.asin) ?? "")
    && (!text(item.title) || matchesProductQuery(text(item.title)!, query)));
  if (organic) return text(organic.asin)?.toUpperCase();

  const results = await scrapingdogGet<Record<string, unknown>>("/google", {
    query: "amazon.in " + query, country: "in", advance_search: true,
  }, 12_000);
  for (const item of rows(results.organic_results)) {
    const link = webUrl(item.link) ?? webUrl(item.url);
    if (!link) continue;
    const url = new URL(link);
    if (!/(^|\.)amazon\.in$/i.test(url.hostname)) continue;
    const itemTitle = text(item.title);
    if (itemTitle && !matchesProductQuery(itemTitle, query)) continue;
    const asin = url.pathname.match(/\/dp\/([A-Z0-9]{10})(?:\/|$)/i)?.[1];
    if (asin) return asin.toUpperCase();
  }
}

export async function fetchAmazonData({ query, asin, domain = "in" }: {
  query: string; asin?: string | null; domain?: string;
}): Promise<NormalizedAmazonData> {
  const directAsin = text(asin)?.toUpperCase();
  asin = directAsin ?? await findAsin(query.trim(), domain);
  if (!asin) return { asin: null, reviews: [], defectSnippets: [] };
  const product = await scrapingdogGet<Record<string, unknown>>("/amazon/product", {
    domain, asin, country: domain === "in" ? "in" : "us",
  });
  const title = text(product.title);
  if (!directAsin && query.trim() && title && isMismatchedMerch(title, query)) {
    return { asin: null, reviews: [], defectSnippets: [] };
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
  };
}
