import type { NormalizedMyntraData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { firstListing, listingUrl, normalizeListing } from "./marketplace";

export async function fetchMyntraData({ query, myntraUrl }: {
  query?: string; myntraUrl?: string | null;
}): Promise<NormalizedMyntraData> {
  let url = listingUrl(myntraUrl, "myntra.com");
  const term = query?.trim();
  if (!url && term) {
    const slug = term.toLowerCase().replace(/\s+/g, "-");
    const search = await scrapingdogGet<Record<string, unknown>>("/myntra/search", {
      url: "https://www.myntra.com/" + encodeURIComponent(slug) + "?rawQuery=" + encodeURIComponent(term),
    });
    url = firstListing(search, "myntra.com");
  }
  if (!url) return { url: null, reviews: [] };
  return normalizeListing(await scrapingdogGet("/myntra/product", { url }), url);
}
