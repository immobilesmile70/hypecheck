import type { NormalizedAlternative, NormalizedMapsData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, row, rows, text, webUrl } from "./fields";

function placeUrl(place: Record<string, unknown>) {
  const placeId = text(place.place_id);
  if (placeId) return "https://www.google.com/maps/place/?q=place_id:" + encodeURIComponent(placeId);
  const title = text(place.title);
  if (!title) return undefined;
  const address = text(place.address);
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(title + (address ? " " + address : ""));
}

function nearbyAlternatives(search: Record<string, unknown>, dataId: string | null, name?: string): NormalizedAlternative[] {
  const alternatives = rows(search.search_results).flatMap(place => {
    const id = text(place.data_id);
    const title = text(place.title);
    const rating = number(place.rating);
    if (!title || (id && id === dataId) || (name && title.toLowerCase() === name.toLowerCase())) return [];
    if (rating !== undefined && (rating < 3.8 || rating > 5)) return [];
    return [{ name: title, url: placeUrl(place), rating, totalRatings: number(place.reviews) }];
  });
  return alternatives.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)
    || (b.totalRatings ?? 0) - (a.totalRatings ?? 0)).slice(0, 3);
}

export async function fetchGoogleMapsData({ query, locationHint }: {
  query: string; locationHint?: string | null;
}): Promise<NormalizedMapsData> {
  const hint = locationHint?.trim();
  const searchQuery = hint && !query.toLowerCase().includes(hint.toLowerCase()) ? query.trim() + " " + hint : query.trim();
  const search = await scrapingdogGet<Record<string, unknown>>("/google_maps", {
    query: searchQuery, country: "in", language: "en",
  });
  const place = rows(search.search_results).find(item => text(item.data_id)) ?? row(search.place_results);
  const dataId = text(place.data_id);
  if (!dataId) return { dataId: null, reviews: [] };
  const result = await scrapingdogGet<Record<string, unknown>>("/google_maps/reviews", { data_id: dataId, sort_by: "ratingLow" });
  const reviews = rows(result.reviews_results).flatMap(item => {
    const snippet = text(item.snippet);
    return snippet ? [{ text: snippet, author: text(row(item.user).name), rating: number(item.rating), url: webUrl(item.link) }] : [];
  });
  const name = text(place.title);
  return { dataId, name, address: text(place.address), category: text(place.type),
    rating: number(place.rating), reviewCount: number(place.reviews), reviews,
    alternatives: nearbyAlternatives(search, dataId, name) };
}
