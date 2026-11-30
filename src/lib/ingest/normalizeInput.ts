import { getPresetById } from "@presets";
import { fetchGoogleLens, fetchYouTubeData } from "@/lib/scrapingdog";
import type { AuditEvidence, AuditReport, AuditRequest, EntityType } from "@/types/audit";
import { within } from "./deadline";

export interface InputHints {
  query: string;
  entityType?: EntityType;
  asin?: string;
  videoId?: string;
  imageUrl?: string;
  context?: string;
  evidence: AuditEvidence;
}

type IngestResult =
  | { kind: "ready"; hints: InputHints }
  | { kind: "preset"; report: AuditReport }
  | { kind: "missing_preset" }
  | { kind: "fallback"; reason: string; suggestedAction: "upload_screenshot" | "enter_name" };

const enterName = (reason: string): IngestResult => ({ kind: "fallback", reason, suggestedAction: "enter_name" });

function instagramMetadata(html: string) {
  const values: string[] = [];
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = new Map(Array.from(tag.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs),
      ([, key, , value]) => [key.toLowerCase(), value] as const));
    if (!/^og:(title|description)$/i.test(attrs.get("property") ?? "")) continue;
    const value = attrs.get("content")?.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
      .replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
    if (value && !/^(instagram|login\s*•\s*instagram)$/i.test(value)
      && !/log in|sign up|see photos and videos|enjoy the photos|create an account/i.test(value)) {
      values.push(value.slice(0, 1500));
    }
  }
  return values.join(" ").trim();
}

async function readReel(code: string, signal: AbortSignal) {
  const response = await fetch("https://www.instagram.com/reel/" + code + "/", {
    signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]),
    redirect: "error", cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36" },
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return "";
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let head = "";
  try {
    while (head.length < 128_000 && !/<\/head>/i.test(head)) {
      const { value, done } = await reader.read();
      if (done) break;
      head += decoder.decode(value.subarray(0, 128_000 - head.length), { stream: true });
    }
  } finally {
    await reader.cancel();
  }
  return instagramMetadata(head);
}

export async function normalizeInput(request: AuditRequest, signal = new AbortController().signal): Promise<IngestResult> {
  if (request.presetId) {
    const report = getPresetById(request.presetId);
    return report ? { kind: "preset", report } : { kind: "missing_preset" };
  }
  const query = request.query?.trim() ?? "";
  const hints: InputHints = { query, evidence: {} };
  if (request.imageUrl) {
    const lens = await within(fetchGoogleLens(request.imageUrl), 10_000, signal).catch(() => undefined);
    const titles = lens?.matches.map(match => match.title.trim()).filter(Boolean).slice(0, 5);
    if (!titles?.length) return enterName("Lens could not identify the screenshot. Enter the product or place name.");
    return { kind: "ready", hints: { query: titles[0], context: titles.join("\n").slice(0, 3000),
      imageUrl: request.imageUrl, evidence: { lens } } };
  }
  let url: URL;
  try {
    url = new URL(query);
  } catch {
    return { kind: "ready", hints };
  }
  const host = url.hostname.replace(/^(?:www\.|m\.)/, "").toLowerCase();
  if (/^amazon\.(?:in|com|co\.uk|de|ca|fr|it|es|co\.jp|com\.au)$/.test(host)) {
    const asin = url.pathname.match(/\/(?:dp|gp\/product)\/([a-z0-9]{10})(?:\/|$)/i)?.[1]?.toUpperCase();
    if (asin) {
      const slug = url.pathname.match(/^\/([^/]+)\/dp\//i)?.[1]?.replace(/-/g, " ");
      return { kind: "ready", hints: { ...hints, asin, query: slug || asin, entityType: "PRODUCT" } };
    }
  }
  if (/^(?:maps\.)?google\.(?:com|co\.in|in|co\.uk|ca|de|fr|com\.au)$/.test(host)) {
    const name = url.pathname.match(/\/maps\/place\/([^/]+)/)?.[1];
    if (name) {
      try {
        return { kind: "ready", hints: { ...hints, query: decodeURIComponent(name.replace(/\+/g, " ")), entityType: "PLACE" } };
      } catch { return enterName("The Maps link contains an unreadable place name. Enter its name."); }
    }
  }
  if (host === "youtube.com" || host === "youtu.be") {
    const videoId = host === "youtu.be" ? url.pathname.split("/")[1]
      : url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/shorts\/([^/]+)/)?.[1];
    if (videoId && /^[\w-]{11}$/.test(videoId)) {
      const youtube = await within(fetchYouTubeData({ videoId }), 10_000, signal).catch(() => undefined);
      const video = youtube?.videos.find(item => item.videoId === videoId);
      const context = [video?.title, video?.description, video?.transcript.slice(0, 30).map(v => v.text).join(" ")]
        .filter(Boolean).join("\n").slice(0, 3500);
      if (context) return { kind: "ready", hints: { ...hints, query: video?.title || context.slice(0, 180),
        videoId, context, evidence: { youtube } } };
      return enterName("The video title and transcript were unavailable. Enter the product or place name.");
    }
  }
  if (host === "instagram.com") {
    const code = url.pathname.match(/^\/reels?\/([\w-]+)\/?$/)?.[1];
    if (code) {
      const caption = await readReel(code, signal).catch(() => "");
      if (caption) return { kind: "ready", hints: { ...hints, query: caption.slice(0, 200), context: caption } };
      return { kind: "fallback", suggestedAction: "upload_screenshot",
        reason: "Instagram blocked direct caption access — drop a screenshot of the reel for instant visual detection." };
    }
  }
  return enterName("This link could not be identified. Enter the product or place name.");
}
