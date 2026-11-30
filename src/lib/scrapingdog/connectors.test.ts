import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getPresetById, listPresets } from "@presets";
import { AuditReportSchema } from "@/types/audit";
import { LiveScrapingDisabledError, withCache } from "../cache";
import { scrapingdogGet } from "./client";
import { checkRemainingCredits, fetchAmazonData, fetchFlipkartData, fetchGoogleAiOverview, fetchGoogleLens, fetchGoogleMapsData,
  fetchGoogleReddit, fetchGoogleRedditAndOverview, fetchInstamartData, fetchMyntraData, fetchXData, fetchYouTubeData } from "./index";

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

  it("resolves an organic ASIN and normalizes Amazon product page data, including direct ASIN reuse", async () => {
    const image = "https://example.org/earbuds.jpg";
    const mock = upstream(url => {
      if (url.pathname === "/amazon/search") {
        expect(Object.fromEntries(url.searchParams)).toMatchObject({ query: "earbuds", domain: "in" });
        return { results: [{ asin: "B000000000", sponsored: true }, { asin: "B000000001", sponsored: false }] };
      }
      expect(url.pathname).toBe("/amazon/product");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ asin: "B000000001", domain: "in", country: "in" });
      return { title: "Earbuds", brand: "Acme", availability_status: "In Stock", list_price: "₹999",
        images: [image], average_rating: "4.1 out of 5 stars",
        total_reviews: "409 ratings", customer_reviews: [
          { review_snippet: "Loose charging port.", customer_name: "A", rating: "1.0 out of 5 stars", verified_purchase: true },
          { review: "The charging port cracked.", rating: 2 },
          { review_title: "Excellent", user: "B", rating: "5.0 out of 5 stars" },
        ] };
    });
    const product = await fetchAmazonData({ query: " earbuds " });
    expect(product).toMatchObject({ title: "Earbuds", brand: "Acme", availability: "In Stock", imageUrl: image, averageRating: 4.1,
      totalRatings: 409, price: "₹999", defectSnippets: ["Loose charging port."] });
    expect(product.reviews[0]).toMatchObject({ verified: true, rating: 1, author: "A" });
    expect(product.reviews[1].verified).toBeUndefined();
    expect(product.reviews[2]).toMatchObject({ text: "Excellent", author: "B", rating: 5 });
    await fetchAmazonData({ query: "", asin: product.asin });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("captures marketing features and keeps organic competitors as alternatives", async () => {
    upstream(url => {
      if (url.pathname === "/amazon/search") return { results: [
        { asin: "B000000009", title: "Nova Earbuds", sponsored: false },
        { asin: "B000000010", title: "Pine Wireless Earbuds", sponsored: false, rating: "4.5 out of 5 stars", reviews: "9,000" },
        { asin: "B000000011", title: "Earbuds Case Cover", sponsored: false },
        { asin: "B000000012", title: "Sponsored Buds", sponsored: true },
      ] };
      expect(url.pathname).toBe("/amazon/product");
      return { title: "Nova Earbuds", feature_bullets: ["40 hour battery life", "Premium noise cancellation"],
        about_this_item: [{ text: "Fast charging support" }], customer_reviews: [] };
    });
    const product = await fetchAmazonData({ query: "Nova Earbuds" });
    expect(product.features).toEqual(["40 hour battery life", "Premium noise cancellation", "Fast charging support"]);
    expect(product.alternatives).toEqual([{ name: "Pine Wireless Earbuds", url: "https://www.amazon.in/dp/B000000010",
      rating: 4.5, totalRatings: 9000 }]);
  });

  it.each(["failed", "sponsored only"])("falls back to Google when Amazon search is %s", async scenario => {
    const asin = scenario === "failed" ? "B000000005" : "B000000006";
    const mock = upstream(url => {
      if (url.pathname === "/amazon/search") return scenario === "failed" ? new Response(null, { status: 403 })
        : { results: [{ asin: "B000000003", sponsored: true }] };
      if (url.pathname === "/google") {
        expect(Object.fromEntries(url.searchParams)).toMatchObject({
          query: "amazon.in " + scenario, country: "in", advance_search: "true",
        });
        return { organic_results: [
          { link: "https://amazon.in.example.org/dp/B000000004" },
          { link: "https://www.amazon.in/Listing/dp/" + asin + "?ref=example" },
        ] };
      }
      expect(url.pathname).toBe("/amazon/product");
      expect(url.searchParams.get("asin")).toBe(asin);
      return { title: "Fallback listing" };
    });
    expect(await fetchAmazonData({ query: scenario })).toMatchObject({ asin, title: "Fallback listing" });
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("chooses a matching organic Instamart listing and normalizes location-specific pricing", async () => {
    const image = "https://example.org/milk.jpg";
    const productUrl = "https://instamart.in/p/AMULMILK";
    const mock = upstream(url => {
      expect(url.pathname).toBe("/swiggy/instamart/search");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ query: "Amul Cow Milk", pincode: "560001" });
      return { products: [
        { spin_id: "SPONSORED", name: "Amul Cow Milk", is_sponsored: true },
        { spin_id: "UNRELATED", name: "Chocolate Biscuits" },
        { spin_id: "OTHER", name: "Cow Milk", brand: "Other" },
        { spin_id: "AMULMILK", name: "Cow Milk", brand: "Amul", quantity: "1 ltr", offer_price: 61, mrp: 65,
          images: [image], rating: 4.3, rating_count: "12.9k", in_stock: false, product_url: productUrl },
      ] };
    });
    const query = " Amul Cow Milk ";
    const expected = { spinId: "AMULMILK", title: "Cow Milk", brand: "Amul", quantity: "1 ltr", price: "₹61", mrp: "₹65",
      imageUrl: image, averageRating: 4.3, totalRatings: 12900, inStock: false, url: productUrl, pincode: "560001" };
    expect(await fetchInstamartData({ query })).toEqual(expected);
    expect(await fetchInstamartData({ query })).toEqual(expected);
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("returns no Instamart match for unrelated stock at a supplied pincode", async () => {
    upstream(url => {
      expect(url.searchParams.get("pincode")).toBe("110001");
      return { products: [{ spin_id: "OTHER", product: "Chocolate Biscuits" }] };
    });
    expect(await fetchInstamartData({ query: "Basmati Rice", pincode: "110001" })).toEqual({ spinId: null });
  });
  it("skips sponsored Flipkart listings and normalizes the organic product and certified-buyer review", async () => {
    const target = "https://www.flipkart.com/trail-pack/p/abc";
    const image = "https://example.org/pack.jpg";
    const mock = upstream(url => {
      if (url.pathname === "/flipkart/search") {
        expect(url.searchParams.get("url")).toBe("https://www.flipkart.com/search?q=Trail%20Pack");
        return { results: [{ product_url: "/paid/p/ad", sponsored: true }, { product_url: "/trail-pack/p/abc" }] };
      }
      expect(url.pathname).toBe("/flipkart/product");
      expect(url.searchParams.get("url")).toBe(target);
      return { product_results: { title: "Trail Pack", brand: "Trail", pricing: { current_price: 899 },
        images: [image], rating: "4.4", rating_count: "1,240", specifications: { Capacity: "18 L" },
        reviews: [{ review: "Comfortable straps", user: "Pat", rating: "4", certified_buyer: "Certified Buyer" }] } };
    });
    expect(await fetchFlipkartData({ query: " Trail Pack " })).toEqual({
      url: target, title: "Trail Pack", brand: "Trail", price: "899", imageUrl: image, averageRating: 4.4,
      totalRatings: 1240, specifications: { Capacity: "18 L" },
      reviews: [{ text: "Comfortable straps", author: "Pat", rating: 4, verified: true, url: target }],
    });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("keeps competing Flipkart search results as alternatives", async () => {
    const target = "https://www.flipkart.com/nova-pack/p/xyz";
    upstream(url => {
      if (url.pathname === "/flipkart/search") return { results: [
        { product_url: "/nova-pack/p/xyz", title: "Nova Pack" },
        { product_url: "/pine-pack/p/def", title: "Pine Pack", rating: "4.6", rating_count: "2,400", price: 799 },
        { product_url: "/nova-pack/p/xyz", title: "Nova Pack" },
      ] };
      expect(url.pathname).toBe("/flipkart/product");
      return { product_results: { title: "Nova Pack" } };
    });
    const data = await fetchFlipkartData({ query: "Nova Pack" });
    expect(data.url).toBe(target);
    expect(data.alternatives).toEqual([{ name: "Pine Pack", url: "https://www.flipkart.com/pine-pack/p/def",
      rating: 4.6, totalRatings: 2400, price: "799" }]);
  });

  it("fetches a direct Flipkart listing in one request", async () => {
    const target = "https://www.flipkart.com/cotton-shirt/p/direct";
    const mock = upstream(url => {
      expect(url.pathname).toBe("/flipkart/product");
      expect(url.searchParams.get("url")).toBe(target);
      return { title: "Cotton Shirt" };
    });
    expect(await fetchFlipkartData({ query: "Cotton Shirt", flipkartUrl: target })).toMatchObject({ url: target, title: "Cotton Shirt" });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("resolves a Myntra landing page and normalizes product details and customer reviews", async () => {
    const target = "https://www.myntra.com/shirts/trail/12345/buy";
    const image = "https://example.org/shirt.jpg";
    const mock = upstream(url => {
      if (url.pathname === "/myntra/search") {
        expect(url.searchParams.get("url")).toBe("https://www.myntra.com/cotton-shirt?rawQuery=Cotton%20Shirt");
        return { products: [{ landingPageUrl: "shirts/trail/12345/buy" }] };
      }
      expect(url.pathname).toBe("/myntra/product");
      expect(url.searchParams.get("url")).toBe(target);
      return { productName: "Cotton Shirt", brand: { name: "Trail" }, price: 799, image, averageRating: 4.2,
        ratingCount: "302", specifications: [{ name: "Material", value: "Cotton" }],
        customer_reviews: [{ comment: "Fits well", name: "Jo", rating: 4 }] };
    });
    expect(await fetchMyntraData({ query: " Cotton Shirt " })).toMatchObject({
      url: target, title: "Cotton Shirt", brand: "Trail", price: "799", imageUrl: image, averageRating: 4.2,
      totalRatings: 302, specifications: { Material: "Cotton" },
      reviews: [{ text: "Fits well", author: "Jo", rating: 4, url: target }],
    });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("stops after an empty Myntra search", async () => {
    const mock = upstream(url => {
      expect(url.pathname).toBe("/myntra/search");
      return { products: [] };
    });
    expect(await fetchMyntraData({ query: "dishwasher" })).toEqual({ url: null, reviews: [] });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("fetches a direct X post and normalizes author and engagement", async () => {
    const postUrl = "https://x.com/pat/status/100";
    const mock = upstream(url => {
      expect(url.pathname).toBe("/x/post");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ tweetId: "100", parsed: "true" });
      return { data: { tweet_id: "100", tweet: "Held up well", post_url: postUrl, profile_name: "Pat",
        profile_handle: "pat", likes: "1.2K", retweets: 12, views: "3,200", created_at: "2026-01-15" } };
    });
    expect(await fetchXData({ tweetId: "100" })).toEqual({ posts: [
      { tweetId: "100", text: "Held up well", url: postUrl, author: "Pat", handle: "pat", likes: 1200,
        retweets: 12, views: 3200, createdAt: "2026-01-15", matchedPhrases: [] },
    ] });
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("discovers distinct X posts, retaining sponsor cues when another post is unavailable", async () => {
    const mock = upstream(url => {
      if (url.pathname === "/google") {
        expect(Object.fromEntries(url.searchParams)).toMatchObject({
          query: "(site:x.com OR site:twitter.com) Trail Pack", country: "in", advance_search: "true",
        });
        return { organic_results: [
          { link: "https://example.org/status/10" }, { link: "https://x.com/jo/status/11" },
          { link: "https://twitter.com/jo/status/11" }, { link: "https://twitter.com/pat/status/12" },
        ] };
      }
      expect(url.pathname).toBe("/x/post");
      expect(url.searchParams.get("parsed")).toBe("true");
      if (url.searchParams.get("tweetId") === "12") return new Response(null, { status: 404 });
      expect(url.searchParams.get("tweetId")).toBe("11");
      return { tweet_id: "11", tweet: "#ad Use my code for the Trail Pack" };
    });
    expect(await fetchXData({ query: "Trail Pack" })).toMatchObject({ posts: [
      { tweetId: "11", matchedPhrases: ["#ad", "use my code"] },
    ] });
    expect(mock.mock.calls.map(([url]) => url.searchParams.get("tweetId")).sort()).toEqual(["11", "12", null]);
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

  it("offers better-rated nearby places as alternatives and excludes the audited place", async () => {
    upstream(url => {
      if (url.pathname === "/google_maps") return { search_results: [
        { data_id: "place", title: "Cafe", rating: 4.1, reviews: 34 },
        { data_id: "alt1", title: "Pine Cafe", rating: 4.6, reviews: 1200 },
        { data_id: "alt2", title: "Low Cafe", rating: 3.2, reviews: 50 },
        { data_id: "alt3", title: "Cafe", rating: 4.9, reviews: 10 },
      ] };
      return { reviews_results: [] };
    });
    const data = await fetchGoogleMapsData({ query: "Cafe" });
    expect(data.alternatives).toEqual([{ name: "Pine Cafe",
      url: "https://www.google.com/maps/search/?api=1&query=Pine%20Cafe", rating: 4.6, totalRatings: 1200 }]);
  });

  it("encodes the nested Lens URL and extracts matches", async () => {
    const image = "https://example.org/image?q=a&b=c";
    upstream(url => {
      expect(new URL(url.searchParams.get("url")!).searchParams.get("url")).toBe(image);
      expect(url.pathname).toBe("/google_lens");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        product: "true", visual_matches: "true", country: "in", language: "en",
      });
      expect(url.searchParams.has("exact_matches")).toBe(false);
      return { result: {
        lens_results: [{ title: "Earbuds", price: { value: "₹999" }, link: "https://example.org/item" }],
        exact_matches: [{ snippet: "Wireless audio", url: "https://example.org/audio" }],
        knowledge_graph: { name: "Trail Audio" },
      } };
    });
    expect((await fetchGoogleLens(image)).matches).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Earbuds", price: "₹999", url: "https://example.org/item" }),
      expect.objectContaining({ title: "Wireless audio", url: "https://example.org/audio" }),
      expect.objectContaining({ title: "Trail Audio" }),
    ]));
  });

  it("propagates the Lens diagnostic with upstream URLs and credentials redacted", async () => {
    upstream(() => ({ error: { message: "Image failed at https://provider.example/private using fixture-credential" } }));
    await expect(fetchGoogleLens("https://example.org/broken.jpg")).rejects.toMatchObject({
      message: "Google Lens: Image failed at [URL] using [redacted]",
    });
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
    // search + two transcripts + viewer comments for the leading video.
    expect(mock).toHaveBeenCalledTimes(4);
    expect(videos[0]).toMatchObject({ creator: "Alex", matchedPhrases: ["use my code"] });
    expect(videos[0].transcript[1].startSec).toBe(1.25);
    expect(videos[1]).toMatchObject({ transcript: [], matchedPhrases: ["paid promotion"] });
    // The direct-video call reuses the cached transcript and comments.
    await fetchYouTubeData({ videoId: "aaaaaaaaaaa" });
    expect(mock).toHaveBeenCalledTimes(4);
  });
  it("falls back to the inline Google overview and caches it alongside Reddit", async () => {
    const mock = upstream(url => {
      if (url.pathname === "/google/ai_mode") return { text_blocks: [] };
      expect(url.pathname).toBe("/google");
      expect(url.searchParams.get("advance_search")).toBe("true");
      if (url.searchParams.get("query")?.startsWith("site:reddit.com")) return { discussion_and_forums: [
        { title: "Thread", link: "https://reddit.com/r/demo", snippet: "Real feedback." },
        { title: "Spoof", link: "https://reddit.com.example.org", snippet: "Discard" },
      ] };
      return { ai_overview: { text_blocks: [{ snippet: "A claim." }, { list: [{ snippet: "A detail." }] }],
        references: [{ title: "Guide", link: "https://example.org/guide" }] } };
    });
    const input = { primaryQuery: "test serum", redditQuery: "test serum review" };
    const result = await fetchGoogleRedditAndOverview(input);
    expect(result.reddit.threads).toHaveLength(1);
    expect(result.aiOverview).toMatchObject({ text: "A claim.\n\n- A detail.", sources: [{ title: "Guide" }] });
    vi.stubEnv("ENABLE_LIVE_SCRAPING", "false");
    expect(await fetchGoogleRedditAndOverview(input)).toEqual(result);
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("does not resolve a token-only overview when AI Mode fails", async () => {
    const mock = upstream(url => url.pathname === "/google/ai_mode" ? new Response(null, { status: 403 })
      : { ai_overview: { scrapingdog_link: "https://api.scrapingdog.com/google/ai_overview?url=https://www.google.com/async/token" } });
    expect(await fetchGoogleAiOverview({ primaryQuery: "Token-only fallback" })).toBeNull();
    expect(mock.mock.calls.map(([url]) => url.pathname)).toEqual(["/google/ai_mode", "/google"]);
  });

  it.each([
    { reconstructed_markdown: "### Summary\n\n- A claim.", text_blocks: [{ snippet: "Unused" }] },
    { text_blocks: [{ type: "heading", text: "Summary" }, { type: "list", items: [{ snippet: "A claim." }] }] },
  ])("normalizes AI Mode without requesting a separate AI Overview", async summary => {
    const query = "AI Mode " + ("reconstructed_markdown" in summary ? "Markdown" : "blocks");
    const mock = upstream(url => {
      expect(url.pathname).toBe("/google/ai_mode");
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ query, country: "in", language: "en" });
      return { ...summary, references: [{ title: "Guide", url: "https://example.org/mode" }] };
    });
    expect(await fetchGoogleAiOverview({ primaryQuery: " " + query + " " })).toEqual({
      text: "### Summary\n\n- A claim.", sources: [{ title: "Guide", url: "https://example.org/mode" }],
    });
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("preserves Reddit evidence when the overview fails", async () => {
    upstream(url => url.searchParams.get("query")?.startsWith("site:reddit.com") ? { organic_results: [
      { title: "Cafe queue", link: "https://www.reddit.com/r/cafe", snippet: "Forty minutes." },
    ] } : new Response(null, { status: 403 }));
    const result = await fetchGoogleRedditAndOverview({ primaryQuery: "cafe", redditQuery: "cafe queue" });
    expect(result.reddit.threads[0].snippet).toBe("Forty minutes.");
    expect(result.aiOverview).toBeNull();
  });
  it("skips Flipkart iid=en_ promoted ads, matches query tokens, and retains search rating fallback", async () => {
    const target = "https://www.flipkart.com/muscleblaze-creatine/p/itm1?pid=MB1";
    upstream(url => {
      if (url.pathname === "/flipkart/search") return { search_results: [
        { title: "Other Brand Creatine", url: "https://www.flipkart.com/other/p/itm0?iid=en_ad", rating: null },
        { title: "MuscleBlaze Creatine", url: target, rating: "4.3", ratings_count: "2,49,155" },
      ] };
      expect(url.searchParams.get("url")).toBe(target);
      return { product_results: { title: "MuscleBlaze Creatine", ratings_reviews: { ratings_count: "0" }, customer_reviews: [] } };
    });
    expect(await fetchFlipkartData({ query: "MuscleBlaze Creatine" })).toMatchObject({
      url: target, title: "MuscleBlaze Creatine", averageRating: 4.3, totalRatings: 249155,
    });
  });

  it("extracts Myntra nested ratings, topReviews, discounted price, and album images", async () => {
    const target = "https://www.myntra.com/supplements/mb/mb-creatine/3318/buy";
    upstream(url => {
      if (url.pathname === "/myntra/search") return { search_results: [{ productName: "MB Creatine", landingPageUrl: "supplements/mb/mb-creatine/3318/buy" }] };
      return { product_results: {
        name: "MB Creatine", price: { mrp: 1349, discounted: 999 },
        media: { albums: [{ images: [{ secureSrc: "https://assets.myntassets.com/creatine.jpg" }] }] },
        ratings: { averageRating: 4.5333, totalCount: 330, reviewInfo: { topReviews: [
          { userName: "Pat", reviewText: "Dissolves easily", userRating: 5 },
        ] } },
      } };
    });
    expect(await fetchMyntraData({ query: "MB Creatine" })).toMatchObject({
      url: target, price: "999", imageUrl: "https://assets.myntassets.com/creatine.jpg",
      averageRating: 4.53, totalRatings: 330, reviews: [{ text: "Dissolves easily", author: "Pat", rating: 5 }],
    });
  });

  it("falls back to Google SERP snippet when /x/post returns null tweet text", async () => {
    upstream(url => {
      if (url.pathname === "/google") return { organic_results: [
        { title: "User on X", link: "https://x.com/jo/status/999", snippet: "Real scoop feedback" },
      ] };
      return { tweet_id: "999", tweet: null, full_tweet: null };
    });
    expect(await fetchXData({ query: "Creatine" })).toEqual({ posts: [
      { tweetId: "999", text: "User on X — Real scoop feedback", url: "https://x.com/jo/status/999", handle: "jo", matchedPhrases: [] },
    ] });
  });

  it("falls back to a keyword reddit query when site:reddit.com returns no Reddit links", async () => {
    const mock = upstream(url => {
      const q = url.searchParams.get("query") ?? "";
      if (q.startsWith("site:reddit.com")) return { organic_results: [{ title: "Flipkart", link: "https://www.flipkart.com/p/1", snippet: "Shop" }] };
      if (q.includes("reddit review")) return { organic_results: [
        { title: "Honest thread", link: "https://www.reddit.com/r/fitness/comments/1", snippet: "Works well." },
      ] };
      return {};
    });
    const result = await fetchGoogleReddit({ redditQuery: "site:reddit.com creatine" });
    expect(result.threads).toEqual([{ title: "Honest thread", url: "https://www.reddit.com/r/fitness/comments/1", snippet: "Works well." }]);
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("rejects printed merch T-shirts for beverages and phone cases/covers when searching for a phone", async () => {
    upstream(url => {
      if (url.pathname === "/myntra/search") return { search_results: [
        { productName: "Harbiwore Diet Coke paglu Men Typography Printed T-shirt", landingPageUrl: "tshirts/harbiwore/123/buy" },
      ] };
      if (url.pathname === "/flipkart/search") return { search_results: [
        { title: "Spigen Liquid Air Back Case for iPhone 15", url: "https://www.flipkart.com/spigen-case/p/itm0" },
        { title: "Tempered Glass Screen Protector Compatible with iPhone 15", url: "https://www.flipkart.com/glass/p/itm1" },
        { title: "Apple iPhone 15 (Black, 128 GB)", url: "https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm2", rating: "4.6" },
      ] };
      return { product_results: { title: "Apple iPhone 15 (Black, 128 GB)", rating: "4.6" } };
    });
    expect(await fetchMyntraData({ query: "diet coke" })).toEqual({ url: null, reviews: [] });
    expect(await fetchFlipkartData({ query: "iPhone 15" })).toMatchObject({
      url: "https://www.flipkart.com/apple-iphone-15-black-128-gb/p/itm2",
      title: "Apple iPhone 15 (Black, 128 GB)",
    });
  });

  it("validates each registered demo with live scraping disabled", () => {
    vi.stubEnv("ENABLE_LIVE_SCRAPING", "false");
    const ids = listPresets().map(preset => preset.id);
    expect(ids.toSorted()).toEqual(["fine-oats", "sample-product", "viral-aesthetic-cafe", "viral-budget-earbuds"]);
    expect(getPresetById("viral-skincare-serum")).toBe(getPresetById("fine-oats"));
    for (const id of ids) {
      const report = AuditReportSchema.parse(getPresetById(id));
      expect(report.cached).toBe(true);
      expect(report.sourceStatus.swiggy_instamart).toEqual({ status: "skipped", count: 0 });
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});
