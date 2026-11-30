import type { NormalizedLensData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { row, rows, text, webUrl } from "./fields";

export async function fetchGoogleLens(publicImageUrl: string): Promise<NormalizedLensData> {
  const image = webUrl(publicImageUrl);
  if (!image) throw new Error("Expected a public HTTP(S) image URL.");
  const result = await scrapingdogGet<Record<string, unknown>>("/google_lens", {
    url: "https://lens.google.com/uploadbyurl?url=" + encodeURIComponent(image), product: true, visual_matches: true,
    exact_matches: true, country: "in", language: "en",
  }, 25_000);
  const data = { ...result, ...row(result.result) };
  const error = text(data.error) ?? text(row(data.error).message);
  if (error) throw new Error("Google Lens: " + error.replace(/https?:\/\/\S+/gi, "[URL]").slice(0, 180));
  const candidates = [
    ...rows(data.product_results), ...rows(data.visual_matches), ...rows(data.exact_matches), ...rows(data.lens_results),
    ...(Array.isArray(data.knowledge_graph) ? rows(data.knowledge_graph) : [row(data.knowledge_graph)]),
  ];
  const seen = new Set<string>();
  const matches = candidates.flatMap(item => {
    const title = text(item.title) ?? text(item.name) ?? text(item.snippet);
    const source = text(item.source) ?? text(row(item.source).name);
    const url = webUrl(item.link) ?? webUrl(item.url) ?? webUrl(item.product_link) ?? webUrl(row(item.source).link);
    const key = url ?? title ?? source;
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [{ title: title ?? "", source, url, thumbnail: webUrl(item.thumbnail) ?? webUrl(item.original_thumbnail),
      price: text(item.price) ?? text(row(item.price).value) }];
  });
  return { matches: matches.slice(0, 10) };
}
