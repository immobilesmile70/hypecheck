import { getPresetById } from "@presets";
import { identifyImage } from "@/lib/ai/vision";
import { fetchGoogleLens, fetchXData, fetchYouTubeData } from "@/lib/scrapingdog";
import { transcriptContext } from "@/lib/transcript";
import type { AuditEvidence, AuditReport, AuditRequest, EntityType, NormalizedYouTubeData } from "@/types/audit";
import { within } from "./deadline";
import { BlockedPageError, checkPageUrl, headLimit, readPublicPage } from "./publicPage";

export interface InputHints {
  query: string;
  entityType?: EntityType;
  asin?: string;
  amazonDomain?: string;
  videoId?: string;
  flipkartUrl?: string;
  myntraUrl?: string;
  tweetId?: string;
  imageUrl?: string;
  lensFailure?: string;
  context?: string;
  evidence: AuditEvidence;
}

type IngestResult =
  | { kind: "ready"; hints: InputHints }
  | { kind: "preset"; report: AuditReport }
  | { kind: "missing_preset" }
  | { kind: "fallback"; reason: string; suggestedAction: "upload_screenshot" | "enter_name" };

const enterName = (reason: string): IngestResult => ({ kind: "fallback", reason, suggestedAction: "enter_name" });
const ready = (hints: InputHints): IngestResult => ({ kind: "ready", hints });
const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/\.$/, "").replace(/^(?:www\.|m\.)/, "");
const amazonDomainFor = (host: string) => /^amazon\.(in|com|co\.uk|de|ca|fr|it|es|co\.jp|com\.au)$/.exec(host)?.[1];
const amazonAsinFor = (url: URL) => url.pathname.match(/\/(?:dp|gp\/product)\/([a-z0-9]{10})(?:\/|$)/i)?.[1]?.toUpperCase();

function words(value = "") {
  try { value = decodeURIComponent(value.replace(/\+/g, " ")); } catch { /* Use the readable part of malformed slugs. */ }
  return value.replace(/\.(?:html?|aspx?)$/i, "").replace(/[-_+/]+/g, " ").replace(/\s+/g, " ").trim();
}

function pageLabel(url: URL) {
  const segments = url.pathname.split("/").map(s => words(s)).filter(s => /\p{L}{2}/u.test(s));
  return segments.at(-1) || hostOf(url).split(".")[0];
}

function cleanHtml(value: string) {
  return value.replace(/<[^>]*>/g, "").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim().slice(0, 1500);
}

function metadata(html: string, instagram = false) {
  const fields = new Map<string, string>();
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const attrs = new Map(Array.from(tag.matchAll(/\s([\w:-]+)\s*=\s*(["'])(.*?)\2/gs),
      ([, key, , value]) => [key.toLowerCase(), value] as const));
    const property = (attrs.get("property") ?? attrs.get("name"))?.toLowerCase();
    if (property === "og:title" || property === "og:description") fields.set(property, cleanHtml(attrs.get("content") ?? ""));
  }
  const title = cleanHtml(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  return [...new Set([fields.get("og:title"), title, fields.get("og:description")])].filter((value): value is string =>
    !!value && (!instagram || !/^(?:instagram|login\s*•\s*instagram)$|log in|sign up|see photos and videos|enjoy the photos|create an account/i.test(value)));
}

async function instagramHead(path: string, signal: AbortSignal) {
  const response = await fetch("https://www.instagram.com" + path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), redirect: "error", cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36" },
  });
  if (!response.ok || !response.body) { await response.body?.cancel(); return ""; }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let head = "", remaining = headLimit;
  try {
    while (remaining > 0 && !/<\/head>/i.test(head)) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, remaining);
      remaining -= chunk.length;
      head += decoder.decode(chunk, { stream: true });
    }
  } finally { await reader.cancel(); }
  return metadata(head.split(/<\/head>/i, 1)[0], true).join("\n");
}

function listingHints(url: URL): Partial<InputHints> | undefined {
  const host = hostOf(url);
  if (host === "flipkart.com" || host === "dl.flipkart.com") {
    const slug = url.pathname.match(/\/([^/]+)\/p\//i)?.[1];
    if (slug) {
      const target = new URL(url.pathname, "https://www.flipkart.com");
      const pid = url.searchParams.get("pid");
      if (pid) target.searchParams.set("pid", pid);
      return { query: words(slug), flipkartUrl: target.href, entityType: "PRODUCT" };
    }
  }
  if (host === "myntra.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const id = parts.findIndex(p => /^\d+$/.test(p));
    if (id >= 0) return { query: words(parts[id - 1]) || pageLabel(url),
      myntraUrl: new URL(url.pathname, "https://www.myntra.com").href, entityType: "PRODUCT" };
  }
  if (/^(?:maps\.)?google\.(?:com|co\.in|in|co\.uk|ca|de|fr|com\.au)$/.test(host)
      && (url.pathname.startsWith("/maps") || host.startsWith("maps."))) {
    const name = words(url.pathname.match(/\/maps\/place\/([^/]+)/i)?.[1] ?? url.searchParams.get("q") ?? "");
    if (name) return { query: name, entityType: "PLACE" };
  }
}

function tokenMatch(candidate: string, reference: string) {
  const wordsOf = (value: string) => new Set((value.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])
    .filter(w => !/^(?:with|for|the|and|pack|combo|online|india|buy|best|new)$/.test(w)));
  const a = wordsOf(candidate);
  const b = wordsOf(reference);
  for (const word of a) if (b.has(word)) return true;
  return a.size === 0 || b.size === 0;
}

async function screenshot(imageUrl: string, query: string, signal: AbortSignal): Promise<IngestResult> {
  if (/^data:image\//i.test(imageUrl)) {
    const vision = await identifyImage(imageUrl, signal);
    if (vision?.entityName) {
      return ready({ query: vision.entityName, entityType: vision.entityType, imageUrl,
        context: [vision.brand, vision.entityName, query].filter(Boolean).join("\n").slice(0, 3000), evidence: {} });
    }
    return query ? ready({ query, imageUrl, evidence: {} })
      : enterName("Could not identify the uploaded image directly. Enter the product or place name.");
  }

  let lensFailure: string | undefined;
  const [lensResult, visionResult] = await Promise.allSettled([
    within(fetchGoogleLens(imageUrl), 25_000, signal),
    identifyImage(imageUrl, signal),
  ]);
  const vision = visionResult.status === "fulfilled" ? visionResult.value : undefined;

  if (lensResult.status === "fulfilled") {
    const lens = lensResult.value;
    const labels: string[] = [];
    let listing: Partial<InputHints> | undefined;
    for (const match of lens.matches) {
      let url: URL | undefined;
      try {
        if (match.url) { url = new URL(match.url); checkPageUrl(url); }
      } catch { url = undefined; }
      const candidate = url ? listingHints(url) : undefined;
      const label = match.title.trim() || candidate?.query || (url && pageLabel(url)) || match.source;
      if (label && !labels.includes(label)) labels.push(label);
      if (candidate?.query && !listing) {
        const anchor = vision?.entityName || labels[0];
        if (!anchor || tokenMatch(candidate.query, anchor)) listing = candidate;
      }
    }
    const name = vision?.entityName || listing?.query || labels[0];
    if (name) return ready({ ...listing, entityType: vision?.entityType ?? listing?.entityType,
      query: name, imageUrl, evidence: { lens },
      context: [vision?.entityName, ...labels.slice(0, 5), query].filter(Boolean).join("\n").slice(0, 3000) });
    lensFailure = "Google Lens returned no identifiable matches.";
  } else {
    signal.throwIfAborted();
    lensFailure = "Google Lens: " + (lensResult.reason instanceof Error ? lensResult.reason.message.slice(0, 220) : "Lookup failed.");
  }

  if (vision?.entityName) {
    return ready({ query: vision.entityName, entityType: vision.entityType, imageUrl, lensFailure,
      context: [vision.brand, vision.entityName, query].filter(Boolean).join("\n").slice(0, 3000), evidence: {} });
  }
  return query ? ready({ query, imageUrl, evidence: {}, lensFailure })
    : enterName((lensFailure ?? "Could not identify the screenshot.") + " Enter the product or place name.");
}

async function youtubeInput(videoId: string, signal: AbortSignal): Promise<IngestResult> {
  const youtube = await within(fetchYouTubeData({ videoId }), 15_000, signal).catch(() => undefined);
  let video = youtube?.videos.find(v => v.videoId === videoId);
  if (!video?.title) {
    const endpoint = new URL("https://www.youtube.com/oembed");
    endpoint.searchParams.set("url", "https://www.youtube.com/watch?v=" + videoId);
    endpoint.searchParams.set("format", "json");
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), redirect: "error" });
      if (response.ok) {
        const info = await response.json();
        if (typeof info.title === "string" && info.title.trim())
          video = { ...video, videoId, title: info.title.trim(), creator: video?.creator ?? info.author_name,
            transcript: video?.transcript ?? [], comments: video?.comments, matchedPhrases: video?.matchedPhrases ?? [] };
      } else await response.body?.cancel();
    } catch { signal.throwIfAborted(); }
  }
  const context = [video?.title, video?.description, video && transcriptContext(video.transcript, 2200)]
    .filter(Boolean).join("\n").slice(0, 3500);
  if (!video || !context) return enterName("The video metadata and captions were unavailable. Enter the product or place name.");
  const evidence: NormalizedYouTubeData = { videos: [video] };
  return ready({ query: video.title || context.slice(0, 180), videoId, context, evidence: { youtube: evidence } });
}

async function resolveLink(initial: URL, signal: AbortSignal): Promise<IngestResult> {
  checkPageUrl(initial);
  let url = initial;
  let html: string | undefined;
  const initialHost = hostOf(url);
  if (["fkrt.it", "amzn.in", "amzn.to", "maps.app.goo.gl"].includes(initialHost) ||
      (initialHost === "dl.flipkart.com" && !listingHints(url)) ||
      (initialHost === "goo.gl" && /^\/maps(?:\/|$)/.test(url.pathname))) {
    try { ({ url, html } = await readPublicPage(url, signal, true)); }
    catch (error) {
      if (error instanceof BlockedPageError) throw error;
      signal.throwIfAborted();
      return enterName("The short link could not be resolved. Paste its destination URL or enter the name.");
    }
  }
  const host = hostOf(url);
  const listing = listingHints(url);
  if (listing?.query) return ready({ query: listing.query, ...listing, evidence: {} });

  if (host === "x.com" || host === "twitter.com") {
    const tweetId = url.pathname.match(/\/status\/(\d+)(?:\/|$)/i)?.[1];
    if (tweetId) {
      const x = await within(fetchXData({ tweetId }), 15_000, signal).catch(() => undefined);
      const post = x?.posts.find(p => p.tweetId === tweetId);
      if (post?.text) return ready({ query: post.text.slice(0, 200), context: post.text.slice(0, 3500), tweetId, evidence: { x } });
      return enterName("The X post text was unavailable. Enter the product or place name.");
    }
  }
  if (host === "youtube.com" || host === "youtu.be") {
    const videoId = host === "youtu.be" ? url.pathname.split("/")[1] : url.pathname === "/watch"
      ? url.searchParams.get("v") : url.pathname.match(/^\/(?:live|shorts)\/([^/]+)/)?.[1];
    if (videoId && /^[\w-]{11}$/.test(videoId)) return youtubeInput(videoId, signal);
  }
  if (host === "instagram.com") {
    const path = url.pathname.match(/^\/(?:[\w.]+\/)?(reels?|p|tv)\/([\w-]+)\/?$/);
    if (path) {
      const caption = await instagramHead("/" + path[1] + "/" + path[2] + "/", signal).catch(() => "");
      if (caption) return ready({ query: caption.slice(0, 200), context: caption, evidence: {} });
      return { kind: "fallback", suggestedAction: "upload_screenshot",
        reason: "Instagram blocked direct caption access. Upload a screenshot of the post to identify it." };
    }
  }
  let amazonDomain = amazonDomainFor(host);
  let asin = amazonDomain ? amazonAsinFor(url) : undefined;
  const slug = amazonDomain && url.pathname.match(/^\/([^/]+)\/(?:dp|gp\/product)\//i)?.[1];
  if (slug) return ready({ query: words(slug), asin, amazonDomain: asin ? amazonDomain : undefined,
    entityType: "PRODUCT", evidence: {} });
  if (html === undefined) {
    try { ({ html, url } = await readPublicPage(url, signal)); }
    catch (error) {
      if (error instanceof BlockedPageError) throw error;
      signal.throwIfAborted();
      html = "";
    }
  }
  const canonical = listingHints(url);
  const fields = metadata(html);
  const finalHost = hostOf(url);
  const finalAmazonDomain = amazonDomainFor(finalHost);
  const finalAsin = finalAmazonDomain ? amazonAsinFor(url) : undefined;
  if (finalAsin) {
    asin = finalAsin;
    amazonDomain = finalAmazonDomain;
  }
  const genericRetail = /^(?:amazon\.|flipkart\.com|dl\.flipkart\.com|myntra\.com|nykaa\.com|meesho\.com|ajio\.com|jiomart\.com|bigbasket\.com|blinkit\.com|zepto\.com)/;
  const ignoredHost = /\.(?:example|test|invalid|local)(?:\.|$)/i.test(finalHost) || /^(?:brand|shop|store|instagram|facebook|youtube|google|twitter)\./i.test(finalHost);
  const domainBrand = fields.length && !genericRetail.test(finalHost) && !ignoredHost ? finalHost.split(".")[0] : "";
  const rawTitle = canonical?.query || fields[0]?.slice(0, 200) || asin || pageLabel(url);
  const brandPrefix = domainBrand && domainBrand.length >= 3 && !rawTitle.toLowerCase().includes(domainBrand)
    ? domainBrand[0].toUpperCase() + domainBrand.slice(1) + " " : "";
  const resolvedQuery = (brandPrefix + rawTitle).slice(0, 200);
  const product = amazonDomain || finalAmazonDomain || ["myntra.com", "flipkart.com"].includes(finalHost);
  return ready({ asin, amazonDomain: asin ? amazonDomain : undefined, entityType: product ? "PRODUCT" : undefined, ...canonical,
    query: resolvedQuery,
    context: [brandPrefix ? brandPrefix.trim() : "", ...fields].filter(Boolean).join("\n").slice(0, 3000), evidence: {} });
}

export async function normalizeInput(request: AuditRequest, signal = new AbortController().signal): Promise<IngestResult> {
  if (request.presetId) {
    const report = getPresetById(request.presetId);
    return report ? { kind: "preset", report } : { kind: "missing_preset" };
  }
  const query = request.query?.trim() ?? "";
  if (request.imageUrl) return screenshot(request.imageUrl, query, signal);
  if (!URL.canParse(query)) return ready({ query, evidence: {} });
  try { return await resolveLink(new URL(query), signal); }
  catch (error) {
    if (error instanceof BlockedPageError) return enterName(error.message);
    throw error;
  }
}
