import type { NormalizedFlipkartData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { bestListing, listingUrl, normalizeListing } from "./marketplace";

export async function fetchFlipkartData({ query, flipkartUrl }: {
  query?: string; flipkartUrl?: string | null;
}): Promise<NormalizedFlipkartData> {
  let url = listingUrl(flipkartUrl, "flipkart.com");
  let searchFallback: Record<string, unknown> | undefined;
  if (!url && query?.trim()) {
    const search = await scrapingdogGet<Record<string, unknown>>("/flipkart/search", {
      url: "https://www.flipkart.com/search?q=" + encodeURIComponent(query.trim()),
    });
    const best = bestListing(search, "flipkart.com", query);
    url = best?.url;
    searchFallback = best?.item;
  }
  if (!url) return { url: null, reviews: [] };
  return normalizeListing(await scrapingdogGet("/flipkart/product", { url }), url, searchFallback);
}
