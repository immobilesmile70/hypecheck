import type { NormalizedFlipkartData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { firstListing, listingUrl, normalizeListing } from "./marketplace";

export async function fetchFlipkartData({ query, flipkartUrl }: {
  query?: string; flipkartUrl?: string | null;
}): Promise<NormalizedFlipkartData> {
  let url = listingUrl(flipkartUrl, "flipkart.com");
  if (!url && query?.trim()) {
    const search = await scrapingdogGet<Record<string, unknown>>("/flipkart/search", {
      url: "https://www.flipkart.com/search?q=" + encodeURIComponent(query.trim()),
    });
    url = firstListing(search, "flipkart.com");
  }
  if (!url) return { url: null, reviews: [] };
  return normalizeListing(await scrapingdogGet("/flipkart/product", { url }), url);
}
