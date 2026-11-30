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

async function fetchPost(tweetId: string): Promise<NormalizedXData["posts"]> {
  const response = await scrapingdogGet<unknown>("/x/post", { tweetId, parsed: true });
  const payload = row(response);
  const data = payload.data ?? payload.result ?? payload.post ?? response;
  const posts = Array.isArray(data) ? rows(data) : [row(data)];
  return posts.flatMap(p => {
    const body = text(p.tweet);
    if (!body || (text(p.tweet_id) && p.tweet_id !== tweetId)) return [];
    const url = idFromLink(p.post_url) === tweetId ? webUrl(p.post_url)! : "https://x.com/i/status/" + tweetId;
    const cues = /\b(?:sponsored|discount code|use my code|link in bio|paid promotion|partnered with|affiliate)\b|(?:^|\B)#ad\b/gi;
    const matchedPhrases = [...new Set(Array.from(body.matchAll(cues), hit => hit[0].toLowerCase()))];
    return [{ tweetId, text: body, url, author: text(p.profile_name), handle: text(p.profile_handle),
      likes: number(p.likes), retweets: number(p.retweets), views: number(p.views),
      createdAt: text(p.created_at), matchedPhrases }];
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
  });
  const ids = new Set<string>();
  for (const item of rows(search.organic_results)) {
    const id = idFromLink(item.link ?? item.url);
    if (id) ids.add(id);
    if (ids.size === 3) break;
  }
  const results = await Promise.allSettled([...ids].map(fetchPost));
  if (results.length && results.every(result => result.status === "rejected")) throw results[0].reason;
  return { posts: results.flatMap(result => result.status === "fulfilled" ? result.value : []) };
}
