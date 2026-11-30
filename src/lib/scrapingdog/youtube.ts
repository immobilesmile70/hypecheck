import type { NormalizedYouTubeData } from "@/types/audit";
import { scrapingdogGet } from "./client";
import { number, row, rows, text, webUrl } from "./fields";

const phrases = ["sponsored", "discount code", "use my code", "link in description", "link in bio",
  "sent this over", "paid promotion", "partnered with"];
type Video = NormalizedYouTubeData["videos"][number];

function sponsorPhrases(content: string) {
  const normalized = content.toLowerCase().replace(/\s+/g, " ");
  return phrases.filter(phrase => new RegExp("\\b" + phrase + "\\b").test(normalized));
}

async function transcript(video: Video): Promise<Video> {
  const result = await scrapingdogGet<Record<string, unknown>>("/youtube/transcripts", { v: video.videoId });
  const chunks = rows(result.transcripts).flatMap(item => {
    const quote = text(item.text);
    const startSec = number(item.start);
    return quote && startSec !== undefined && startSec >= 0 ? [{ text: quote, startSec }] : [];
  });
  const description = video.description ?? text(result.description);
  const content = [description, ...chunks.map(chunk => chunk.text)].join(" ");
  return { ...video, title: text(result.title) ?? video.title, description, transcript: chunks,
    matchedPhrases: sponsorPhrases(content) };
}

export async function fetchYouTubeData({ query, videoId }: { query?: string; videoId?: string | null }): Promise<NormalizedYouTubeData> {
  if (videoId) return { videos: [await transcript({ videoId, title: "", transcript: [], matchedPhrases: [] })] };
  if (!query?.trim()) return { videos: [] };
  const search = await scrapingdogGet<Record<string, unknown>>("/youtube/search", { search_query: query.trim() });
  const candidates = [...rows(search.video_results), ...rows(search.shorts_results).flatMap(group => rows(group.shorts))];
  const selected = new Map<string, Video>();
  for (const item of candidates) {
    const link = webUrl(item.link);
    const url = link ? new URL(link) : null;
    const id = text(item.video_id) ?? url?.searchParams.get("v") ?? url?.pathname.match(/\/shorts\/([\w-]+)/)?.[1];
    if (!id || !/^[\w-]{11}$/.test(id) || selected.has(id)) continue;
    const description = text(item.description);
    selected.set(id, { videoId: id, title: text(item.title) ?? "", creator: text(row(item.channel).name),
      description, transcript: [], matchedPhrases: sponsorPhrases(description ?? "") });
    if (selected.size === 2) break;
  }
  const videos = [...selected.values()];
  const settled = await Promise.allSettled(videos.map(transcript));
  return { videos: settled.map((result, index) => result.status === "fulfilled" ? result.value : videos[index]) };
}
