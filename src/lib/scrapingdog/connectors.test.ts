import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPresetById, listPresets } from "@presets";
import { AuditReportSchema } from "@/types/audit";
import { LiveScrapingDisabledError, withCache } from "../cache";
import { scrapingdogGet } from "./client";
import { checkRemainingCredits, fetchAmazonData, fetchGoogleLens, fetchGoogleMapsData,
  fetchGoogleRedditAndOverview, fetchYouTubeData } from "./index";

function upstream(handler: (url: URL) => unknown) {
  const mock = vi.fn(async (url: URL) => {
    expect(url.origin).toBe("https://api.scrapingdog.com");
    const body = handler(url);
    return body instanceof Response ? body : Response.json(body);
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}

describe("offline connectors", () => {
  beforeEach(() => {
    vi.stubEnv("ENABLE_LIVE_SCRAPING", "true");
    vi.stubEnv("SCRAPINGDOG_API_KEY", "fixture-credential");
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    upstream(() => { throw new Error("Unexpected provider request"); });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("shares concurrent misses, canonicalizes nested keys, expires results and gates live work", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async () => "result");
    const read = (params: Record<string, unknown>) => withCache("cache-test", params, 2, fetcher);
    const a = { a: 1, b: { y: 1, x: 2 } };
    const b = { b: { x: 2, y: 1 }, a: 1 };
    const results = await Promise.all([read(a), read(b)]);
    expect(results.map(r => r.cached)).toEqual([false, true]);
    vi.stubEnv("ENABLE_LIVE_SCRAPING", "false");
    expect((await read(b)).data).toBe("result");
    vi.advanceTimersByTime(2001);
    await expect(read(a)).rejects.toBeInstanceOf(LiveScrapingDisabledError);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("retries transient status once, drops failed responses and redacts credentials", async () => {
    let tries = 0;
    const mock = upstream(() => ++tries === 1 ? new Response(null, { status: 503 }) :
      { apiKey: "fixture-credential", next: "https://api.scrapingdog.com/?api_key=fixture-credential" });
    const payload = await scrapingdogGet("/google", { query: "retry" });
    expect(JSON.stringify(payload)).not.toContain("fixture-credential");
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it.each([400, 401, 403, 500])("does not retry HTTP %i", async status => {
    const mock = upstream(() => new Response(null, { status }));
    await expect(scrapingdogGet("/google", { query: "fail" })).rejects.toThrow(String(status));
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("reads the documented account counters", async () => {
    upstream(url => {
      expect(url.pathname).toBe("/account");
      return { requestLimit: 100, requestUsed: 62 };
    });
    expect(await checkRemainingCredits()).toBe(38);
  });

  it("resolves an organic ASIN and fetches verified critical reviews, including direct ASIN reuse", async () => {
    const mock = upstream(url => {
      if (url.pathname === "/amazon/search") return { results: [
        { asin: "AD", sponsored: true }, { asin: "B000000001", price_string: "₹999", stars: "4.1", total_reviews: "1.2K" },
      ] };
      expect(url.pathname).toBe("/amazon/reviews");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        asin: "B000000001", domain: "in", filter_by_star: "critical", reviewer_type: "avp_only_reviews",
      });
      return { customer_reviews: [{ review: "Loose charging port.", user: "A", rating: 1, verified_purchase: true },
        { review: "The charging port cracked.", rating: 2 }] };
    });
    const product = await fetchAmazonData({ query: "earbuds" });
    expect(product).toMatchObject({ averageRating: 4.1, totalRatings: 1200, price: "₹999", defectSnippets: ["Loose charging port."] });
    expect(product.reviews[0]).toMatchObject({ verified: true, rating: 1, author: "A" });
    expect(product.reviews[1].verified).toBeUndefined();
    await fetchAmazonData({ query: "", asin: product.asin });
    expect(mock).toHaveBeenCalledTimes(2);
  });
  it("resolves a Maps data ID and requests the low-sorted reviews", async () => {
    upstream(url => {
      if (url.pathname === "/google_maps") {
        expect(url.searchParams.get("query")).toBe("Cafe Pune");
        return { search_results: [{ data_id: "place", title: "Cafe", type: "Cafe", reviews: 34, rating: 4.1 }] };
      }
      expect(url.searchParams.get("sort_by")).toBe("ratingLow");
      expect(url.searchParams.get("data_id")).toBe("place");
      return { reviews_results: [{ snippet: "Long wait.", rating: 1, user: { name: "B" } }] };
    });
    expect(await fetchGoogleMapsData({ query: "Cafe", locationHint: "Pune" })).toMatchObject({
      dataId: "place", reviewCount: 34, reviews: [{ text: "Long wait.", author: "B", rating: 1 }],
    });
  });

  it("encodes the nested Lens URL and extracts matches", async () => {
    const image = "https://example.org/image?q=a&b=c";
    upstream(url => {
      expect(new URL(url.searchParams.get("url")!).searchParams.get("url")).toBe(image);
      expect(url.searchParams.get("product")).toBe("true");
      expect(url.searchParams.get("visual_matches")).toBe("true");
      return { lens_results: [{ title: "Earbuds", price: { value: "₹999" }, link: "https://example.org/item" }] };
    });
    expect((await fetchGoogleLens(image)).matches[0]).toMatchObject({ title: "Earbuds", price: "₹999" });
  });
  it("preserves timestamps, detects split sponsor cues and retains search metadata after a missing transcript", async () => {
    const mock = upstream(url => {
      if (url.pathname === "/youtube/search") return { video_results: [
        { title: "Demo", link: "https://www.youtube.com/watch?v=aaaaaaaaaaa", channel: { name: "Alex" } },
        { title: "Short", link: "https://www.youtube.com/shorts/bbbbbbbbbbb", description: "Paid promotion" },
        { video_id: "ccccccccccc" },
      ] };
      if (url.searchParams.get("v") === "bbbbbbbbbbb") return new Response(null, { status: 404 });
      return { transcripts: [{ start: 0, text: "Use my" }, { start: 1.25, text: "code today." }] };
    });
    const { videos } = await fetchYouTubeData({ query: "demo review" });
    expect(mock).toHaveBeenCalledTimes(3);
    expect(videos[0]).toMatchObject({ creator: "Alex", matchedPhrases: ["use my code"] });
    expect(videos[0].transcript[1].startSec).toBe(1.25);
    expect(videos[1]).toMatchObject({ transcript: [], matchedPhrases: ["paid promotion"] });
    await fetchYouTubeData({ videoId: "aaaaaaaaaaa" });
    expect(mock).toHaveBeenCalledTimes(3);
  });
  it("follows the overview token immediately and caches the resolved overview alongside Reddit", async () => {
    const mock = upstream(url => {
      if (url.pathname.endsWith("/ai_overview")) {
        expect(url.searchParams.get("url")).toBe("https://www.google.com/async/token");
        return { ai_overview: { text_blocks: [{ snippet: "A claim." }, { list: [{ snippet: "A detail." }] }],
          references: [{ title: "Guide", link: "https://example.org/guide" }] } };
      }
      expect(url.searchParams.get("advance_search")).toBe("true");
      if (url.searchParams.get("query")?.startsWith("site:reddit.com")) return { discussion_and_forums: [
        { title: "Thread", link: "https://reddit.com/r/demo", snippet: "Real feedback." },
        { title: "Spoof", link: "https://reddit.com.example.org", snippet: "Discard" },
      ] };
      return { ai_overview: { scrapingdog_link: "https://api.scrapingdog.com/google/ai_overview?api_key=fixture-credential&url=https%3A%2F%2Fwww.google.com%2Fasync%2Ftoken" } };
    });
    const input = { primaryQuery: "test serum", redditQuery: "test serum review" };
    const result = await fetchGoogleRedditAndOverview(input);
    expect(result.reddit.threads).toHaveLength(1);
    expect(result.aiOverview).toMatchObject({ text: "A claim.\nA detail.", sources: [{ title: "Guide" }] });
    vi.stubEnv("ENABLE_LIVE_SCRAPING", "false");
    expect(await fetchGoogleRedditAndOverview(input)).toEqual(result);
    expect(mock).toHaveBeenCalledTimes(3);
  });
  it("preserves Reddit evidence when the overview fails", async () => {
    upstream(url => url.searchParams.get("query")?.startsWith("site:reddit.com") ? { organic_results: [
      { title: "Cafe queue", link: "https://www.reddit.com/r/cafe", snippet: "Forty minutes." },
    ] } : new Response(null, { status: 403 }));
    const result = await fetchGoogleRedditAndOverview({ primaryQuery: "cafe", redditQuery: "cafe queue" });
    expect(result.reddit.threads[0].snippet).toBe("Forty minutes.");
    expect(result.aiOverview).toBeNull();
  });
  it("validates each registered demo with live scraping disabled", () => {
    vi.stubEnv("ENABLE_LIVE_SCRAPING", "false");
    const ids = listPresets().map(preset => preset.id);
    expect(ids).toEqual(expect.arrayContaining(["viral-skincare-serum", "viral-budget-earbuds", "viral-aesthetic-cafe"]));
    for (const id of ids) expect(AuditReportSchema.parse(getPresetById(id)).cached).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});
