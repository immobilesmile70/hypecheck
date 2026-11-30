import type { NormalizedXData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, row, rows, text, webUrl } from "./fields";

function idFromLink(value: unknown) {
  const link = webUrl(value);
  if (!link) return;
  const url = new URL(link);
  if (!/^(?:(?:www|mobile|m)\.)?(?:x|twitter)\.com$/i.test(url.hostname)) return;
  return url.pathname.match(/\/status\/(\d{1,20})(?:\/|$)/)?.[1];
}

function handleFromLink(value?: string) {
  if (!value) return undefined;
  try {
    const match = new URL(value).pathname.match(/^\/([^/]+)\/status\/\d+/);
    const handle = match?.[1];
    return handle && !/^(i|web|unknown)$/i.test(handle) ? handle : undefined;
  } catch { return undefined; }
}

const cues = /\b(?:sponsored|discount code|use my code|link in bio|paid promotion|partnered with|affiliate)\b|(?:^|\B)#ad\b/gi;
function extractCues(content: string) {
  return [...new Set(Array.from(content.matchAll(cues), hit => hit[0].toLowerCase()))];
}

async function fetchPost(tweetId: string): Promise<NormalizedXData["posts"]> {
  const response = await scrapingdogGet<unknown>("/x/post", { tweetId, parsed: true });
  const payload = row(response);
  const data = payload.data ?? payload.result ?? payload.post ?? response;
  const posts = Array.isArray(data) ? rows(data) : [row(data)];
  return posts.flatMap(p => {
    const body = text(p.full_tweet) ?? text(p.tweet);
    if (!body || (text(p.tweet_id) && p.tweet_id !== tweetId)) return [];
    const user = row(p.user);
    const url = idFromLink(p.post_url) === tweetId ? webUrl(p.post_url)! : "https://x.com/i/status/" + tweetId;
    const handle = text(user.profile_handle) ?? text(p.profile_handle);
    return [{
      tweetId, text: body, url,
      author: text(user.profile_name) ?? text(p.profile_name),
      handle: handle && handle !== "unknown" ? handle : handleFromLink(url),
      likes: number(p.likes), retweets: number(p.retweets), views: number(p.views),
      createdAt: text(p.created_at), matchedPhrases: extractCues(body),
    }];
  });
}

export async function fetchXData({ query, tweetId }: { query?: string; tweetId?: string | null }): Promise<NormalizedXData> {
  if (tweetId) {
    if (!/^\d{1,20}$/.test(tweetId)) throw new Error("Expected a numeric X post ID.");
    return { posts: await fetchPost(tweetId) };
  }
  if (!query?.trim()) return { posts: [] };
  const search = await scrapingdogGet<Record<string, unknown>>("/google", {
    query: "(site:x.com OR site:twitter.com) " + query.trim(), country: "in", advance_search: true,
  }, 25_000);
  const candidates = new Map<string, { url: string; snippet?: string; title?: string }>();
  for (const item of rows(search.organic_results)) {
    const url = webUrl(item.link ?? item.url);
    const id = idFromLink(url);
    if (id && url && !candidates.has(id)) {
      candidates.set(id, { url, snippet: text(item.snippet), title: text(item.title) });
    }
    if (candidates.size === 3) break;
  }
  const entries = [...candidates.entries()];
  const results = await Promise.allSettled(entries.map(([id]) => fetchPost(id)));
  if (results.length && results.every(result => result.status === "rejected") && !entries.some(([, m]) => m.snippet)) {
    throw results[0].reason;
  }
  const posts: NormalizedXData["posts"] = [];
  results.forEach((result, index) => {
    const [id, meta] = entries[index];
    if (result.status === "fulfilled" && result.value.length) {
      posts.push(...result.value);
    } else if (meta.snippet || meta.title) {
      const fallbackText = [meta.title, meta.snippet].filter(Boolean).join(" — ");
      posts.push({
        tweetId: id, text: fallbackText, url: meta.url,
        handle: handleFromLink(meta.url), matchedPhrases: extractCues(fallbackText),
      });
    }
  });
  return { posts };
}
