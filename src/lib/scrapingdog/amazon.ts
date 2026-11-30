import type { NormalizedAmazonData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, rows, text, webUrl } from "./fields";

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

export async function fetchAmazonData({ query, asin, domain = "in" }: {
  query: string; asin?: string | null; domain?: string;
}): Promise<NormalizedAmazonData> {
  let product: Record<string, unknown> = {};
  if (!asin) {
    const search = await scrapingdogGet<Record<string, unknown>>("/amazon/search", { query: query.trim(), domain });
    const products = rows(search.results).filter(item => text(item.asin));
    product = products.find(item => !item.sponsored) ?? products[0] ?? {};
    asin = text(product.asin);
  }
  if (!asin) return { asin: null, reviews: [], defectSnippets: [] };
  const result = await scrapingdogGet<Record<string, unknown>>("/amazon/reviews", {
    domain, asin, filter_by_star: "critical", reviewer_type: "avp_only_reviews",
  });
  const reviews = rows(result.customer_reviews).flatMap(item => {
    const quote = text(item.review);
    if (!quote) return [];
    return [{ text: quote, author: text(item.user), rating: number(item.rating),
      verified: verified(item.verified_purchase ?? item.verified), url: webUrl(item.link) }];
  });
  return { asin, title: text(product.title), price: text(product.price_string) ?? text(product.price),
    imageUrl: webUrl(product.image), averageRating: number(result.rating) ?? number(product.stars),
    totalRatings: number(result.reviews) ?? number(product.total_reviews), reviews, defectSnippets: recurringSnippets(reviews) };
}
