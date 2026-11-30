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

function comments(value: unknown): NonNullable<Video["comments"]> {
  return rows(value).flatMap(item => {
    const quote = text(item.text);
    if (!quote || quote.length < 20 || quote.length > 900) return [];
    return [{ text: quote, author: text(row(item.channel).handle) ?? text(row(item.channel).name),
      likes: number(item.likes), url: webUrl(item.link) }];
  }).slice(0, 8);
}

async function transcript(video: Video): Promise<Video> {
  const result = await scrapingdogGet<Record<string, unknown>>("/youtube/transcripts",
    { v: video.videoId, country: "in", language: "en" });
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

/** Viewer comments are reality evidence when product reviews are thin. */
async function videoComments(video: Video): Promise<Video> {
  const result = await scrapingdogGet<Record<string, unknown>>("/youtube/comments",
    { v: video.videoId, country: "in", language: "en" }, 7_000);
  const sampled = comments(result.comments);
  return sampled.length ? { ...video, comments: sampled } : video;
}

async function enrich(video: Video, withComments: boolean): Promise<Video> {
  const [transcriptResult, commentResult] = await Promise.allSettled([
    transcript(video),
    withComments ? videoComments(video) : Promise.resolve(video),
  ]);
  const detailed = transcriptResult.status === "fulfilled" ? transcriptResult.value : video;
  return commentResult.status === "fulfilled" ? { ...detailed, comments: commentResult.value.comments } : detailed;
}

export async function fetchYouTubeData({ query, videoId }: { query?: string; videoId?: string | null }): Promise<NormalizedYouTubeData> {
  if (videoId) return { videos: [await enrich({ videoId, title: "", transcript: [], matchedPhrases: [] }, true)] };
  if (!query?.trim()) return { videos: [] };
  const search = await scrapingdogGet<Record<string, unknown>>("/youtube/search", {
    search_query: query.trim(), country: "in", language: "en",
  });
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
    if (selected.size === 3) break;
  }
  const videos = [...selected.values()];
  // Two transcripts plus the leading video's comments keep credit use bounded while widening coverage.
  const settled = await Promise.allSettled(videos.map((video, index) =>
    index < 2 ? enrich(video, index === 0) : Promise.resolve(video)));
  return { videos: settled.map((result, index) => result.status === "fulfilled" ? result.value : videos[index]) };
}
