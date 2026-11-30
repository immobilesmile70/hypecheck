import type { NormalizedAiOverviewData, NormalizedRedditData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { row, rows, text, webUrl } from "./fields";

function extractRedditThreads(result: Record<string, unknown>, seen: Set<string>) {
  const results = [result.organic_results, result.discussion_and_forums, result.discussions_and_forums].flatMap(rows);
  return results.flatMap(item => {
    const url = webUrl(item.link);
    const title = text(item.title);
    const snippet = text(item.snippet) ?? text(item.description);
    if (!url || !title || !snippet || seen.has(url)) return [];
    const host = new URL(url).hostname;
    const isRedditHost = /(^|\.)reddit\.com$/i.test(host);
    const isGoogleWrappedReddit = /(^|\.)google\.com$/i.test(host)
      && (/^reddit$/i.test(text(item.source) ?? "") || /reddit\.com/i.test(text(item.displayed_link) ?? ""));
    if (!isRedditHost && !isGoogleWrappedReddit) return [];
    seen.add(url);
    return [{ title, url, snippet }];
  });
}

async function redditSearch(query: string, country: string): Promise<NormalizedRedditData> {
  const redditQuery = /\bsite:(?:www\.)?reddit\.com\b/i.test(query) ? query : "site:reddit.com " + query;
  const result = await scrapingdogGet<Record<string, unknown>>("/google", { query: redditQuery, country, advance_search: true }, 25_000);
  const seen = new Set<string>();
  const threads = extractRedditThreads(result, seen);
  if (threads.length) return { threads };

  // Scrapingdog /google frequently ignores `site:reddit.com`; retry with a plain `reddit` keyword query when empty.
  const plain = query.replace(/\bsite:(?:www\.)?reddit\.com\b/gi, "").replace(/\s+/g, " ").trim();
  if (!plain) return { threads: [] };
  const keywordQuery = /\breddit\b/i.test(plain) ? plain : plain + " reddit review";
  const fallback = await scrapingdogGet<Record<string, unknown>>("/google", { query: keywordQuery, country, advance_search: true }, 25_000);
  return { threads: extractRedditThreads(fallback, seen) };
}

function normalizeOverview(value: unknown): NormalizedAiOverviewData | null {
  const overview = row(value);
  const content = text(overview.reconstructed_markdown) ?? rows(overview.text_blocks).flatMap(block => {
    const snippet = text(block.snippet) ?? text(block.text);
    const lines = snippet ? [block.type === "heading" ? "### " + snippet : snippet] : [];
    lines.push(...listLines(block.items ?? block.list));
    return lines.length ? [lines.join("\n")] : [];
  }).join("\n\n");
  if (!content) return null;
  const sources = rows(overview.references).flatMap(item => {
    const title = text(item.title);
    const url = webUrl(item.url) ?? webUrl(item.link);
    return title && url ? [{ title, url }] : [];
  });
  return { text: content, sources };
}

function listLines(value: unknown, depth = 0): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const block = row(item);
    const entry = text(item) ?? text(block.snippet) ?? text(block.text);
    const nested = listLines(block.items ?? block.list, depth + 1);
    return entry ? ["  ".repeat(depth) + "- " + entry, ...nested] : nested;
  });
}

async function overviewSearch(query: string, country: string) {
  const search = await scrapingdogGet<Record<string, unknown>>("/google", {
    query, country, advance_search: true,
  });
  return normalizeOverview(search.ai_overview);
}

export function fetchGoogleReddit({ redditQuery, country = "in" }: { redditQuery: string; country?: string }) {
  return redditSearch(redditQuery.trim(), country);
}

export async function fetchGoogleAiOverview({ primaryQuery, country = "in" }: { primaryQuery: string; country?: string }) {
  const query = primaryQuery.trim();
  const mode = await scrapingdogGet<Record<string, unknown>>("/google/ai_mode", { query, country, language: "en" })
    .catch(() => null);
  return normalizeOverview(mode) ?? overviewSearch(query, country);
}

export async function fetchGoogleRedditAndOverview({ primaryQuery, redditQuery, country = "in" }: {
  primaryQuery: string; redditQuery: string; country?: string;
}): Promise<{ reddit: NormalizedRedditData; aiOverview: NormalizedAiOverviewData | null }> {
  const [reddit, overview] = await Promise.allSettled([
    fetchGoogleReddit({ redditQuery, country }), fetchGoogleAiOverview({ primaryQuery, country }),
  ]);
  if (reddit.status === "rejected" && overview.status === "rejected") throw reddit.reason;
  return { reddit: reddit.status === "fulfilled" ? reddit.value : { threads: [] },
    aiOverview: overview.status === "fulfilled" ? overview.value : null };
}
