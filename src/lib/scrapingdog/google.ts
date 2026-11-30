import type { NormalizedAiOverviewData, NormalizedRedditData } from "@/types/audit";
import { withCache } from "../cache";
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
  const content = rows(overview.text_blocks).flatMap(block => [
    text(block.snippet), ...rows(block.list).map(item => text(item.snippet)),
  ]).filter(Boolean).join("\n");
  if (!content) return null;
  const sources = rows(overview.references).flatMap(item => {
    const title = text(item.title);
    const url = webUrl(item.link);
    return title && url ? [{ title, url }] : [];
  });
  return { text: content, sources };
}

async function overviewSearch(query: string, country: string) {
  // Cache the resolved overview for reuse. The intermediate SERP contains a two-minute token.
  const params = { query, country, advance_search: true };
  const result = await withCache("google:resolved-overview", params, 3600, async () => {
    const search = await scrapingdogGet<Record<string, unknown>>("/google", params, 25_000, 30);
    const overview = row(search.ai_overview);
    const inline = normalizeOverview(overview);
    if (inline) return inline;
    const reference = webUrl(overview.scrapingdog_link);
    const link = reference ? new URL(reference) : undefined;
    const nestedUrl = link?.origin === "https://api.scrapingdog.com" && link.pathname === "/google/ai_overview"
      ? link.searchParams.get("url") : undefined;
    const target = webUrl(nestedUrl) ?? webUrl(overview.url);
    if (!target) return null;
    const detail = await scrapingdogGet<Record<string, unknown>>("/google/ai_overview", { url: target });
    return normalizeOverview(detail.ai_overview ?? detail);
  });
  return result.data;
}

export async function fetchGoogleRedditAndOverview({ primaryQuery, redditQuery, country = "in" }: {
  primaryQuery: string; redditQuery: string; country?: string;
}): Promise<{ reddit: NormalizedRedditData; aiOverview: NormalizedAiOverviewData | null }> {
  const [reddit, overview] = await Promise.allSettled([
    redditSearch(redditQuery.trim(), country), overviewSearch(primaryQuery.trim(), country),
  ]);
  if (reddit.status === "rejected" && overview.status === "rejected") throw reddit.reason;
  return { reddit: reddit.status === "fulfilled" ? reddit.value : { threads: [] },
    aiOverview: overview.status === "fulfilled" ? overview.value : null };
}
