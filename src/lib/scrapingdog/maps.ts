import type { NormalizedMapsData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, row, rows, text, webUrl } from "./fields";

export async function fetchGoogleMapsData({ query, locationHint }: {
  query: string; locationHint?: string | null;
}): Promise<NormalizedMapsData> {
  const hint = locationHint?.trim();
  const searchQuery = hint && !query.toLowerCase().includes(hint.toLowerCase()) ? query.trim() + " " + hint : query.trim();
  const search = await scrapingdogGet<Record<string, unknown>>("/google_maps", { query: searchQuery });
  const place = rows(search.search_results).find(item => text(item.data_id)) ?? row(search.place_results);
  const dataId = text(place.data_id);
  if (!dataId) return { dataId: null, reviews: [] };
  const result = await scrapingdogGet<Record<string, unknown>>("/google_maps/reviews", { data_id: dataId, sort_by: "ratingLow" });
  const reviews = rows(result.reviews_results).flatMap(item => {
    const snippet = text(item.snippet);
    return snippet ? [{ text: snippet, author: text(row(item.user).name), rating: number(item.rating), url: webUrl(item.link) }] : [];
  });
  return { dataId, name: text(place.title), address: text(place.address), category: text(place.type),
    rating: number(place.rating), reviewCount: number(place.reviews), reviews };
}
