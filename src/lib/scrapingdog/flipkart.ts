import type { NormalizedFlipkartData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { bestListing, listingAlternatives, listingUrl, normalizeListing } from "./marketplace";

export async function fetchFlipkartData({ query, flipkartUrl }: {
  query?: string; flipkartUrl?: string | null;
}): Promise<NormalizedFlipkartData> {
  let url = listingUrl(flipkartUrl, "flipkart.com");
  let searchFallback: Record<string, unknown> | undefined;
  let alternatives: NormalizedFlipkartData["alternatives"];
  if (!url && query?.trim()) {
    const search = await scrapingdogGet<Record<string, unknown>>("/flipkart/search", {
      url: "https://www.flipkart.com/search?q=" + encodeURIComponent(query.trim()),
    });
    const best = bestListing(search, "flipkart.com", query);
    url = best?.url;
    searchFallback = best?.item;
    alternatives = listingAlternatives(search, "flipkart.com", query, url);
  }
  if (!url) return { url: null, reviews: [] };
  return { ...normalizeListing(await scrapingdogGet("/flipkart/product", { url }), url, searchFallback),
    ...(alternatives?.length ? { alternatives } : {}) };
}
