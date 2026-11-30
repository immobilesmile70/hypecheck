import type { NormalizedLensData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { row, rows, text, webUrl } from "./fields";

export async function fetchGoogleLens(publicImageUrl: string): Promise<NormalizedLensData> {
  const image = webUrl(publicImageUrl);
  if (!image) throw new Error("Expected a public HTTP(S) image URL.");
  const result = await scrapingdogGet<Record<string, unknown>>("/google_lens", {
    url: "https://lens.google.com/uploadbyurl?url=" + encodeURIComponent(image), product: true, visual_matches: true,
  });
  const candidates = [result.product_results, result.visual_matches, result.lens_results].flatMap(rows);
  const seen = new Set<string>();
  const matches = candidates.flatMap(item => {
    const title = text(item.title);
    const url = webUrl(item.link);
    const key = url ?? title;
    if (!title || !key || seen.has(key)) return [];
    seen.add(key);
    return [{ title, url, thumbnail: webUrl(item.thumbnail) ?? webUrl(item.original_thumbnail),
      price: text(item.price) ?? text(row(item.price).value) }];
  });
  return { matches: matches.slice(0, 10) };
}
