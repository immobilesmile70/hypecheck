import type { NormalizedMyntraData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { bestListing, listingAlternatives, listingUrl, normalizeListing } from "./marketplace";

export async function fetchMyntraData({ query, myntraUrl }: {
  query?: string; myntraUrl?: string | null;
}): Promise<NormalizedMyntraData> {
  let url = listingUrl(myntraUrl, "myntra.com");
  let searchFallback: Record<string, unknown> | undefined;
  let alternatives: NormalizedMyntraData["alternatives"];
  const term = query?.trim();
  if (!url && term) {
    const slug = term.toLowerCase().replace(/\s+/g, "-");
    const search = await scrapingdogGet<Record<string, unknown>>("/myntra/search", {
      url: "https://www.myntra.com/" + encodeURIComponent(slug) + "?rawQuery=" + encodeURIComponent(term),
    });
    const best = bestListing(search, "myntra.com", term);
    url = best?.url;
    searchFallback = best?.item;
    alternatives = listingAlternatives(search, "myntra.com", term, url);
  }
  if (!url) return { url: null, reviews: [] };
  return { ...normalizeListing(await scrapingdogGet("/myntra/product", { url }), url, searchFallback),
    ...(alternatives?.length ? { alternatives } : {}) };
}
