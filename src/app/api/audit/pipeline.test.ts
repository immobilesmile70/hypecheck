import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as connectors from "@/lib/scrapingdog";
import { normalizeInput } from "@/lib/ingest/normalizeInput";
import { readPublicPage } from "@/lib/ingest/publicPage";
import { routeAudit } from "@/lib/ai/router";
import { synthesize } from "@/lib/ai/synthesize";
import { AuditReportSchema, AuditStreamEventSchema, type AuditEvidence } from "@/types/audit";
import { POST } from "./route";

vi.mock("@/lib/scrapingdog", () => ({
  fetchAmazonData: vi.fn(), fetchInstamartData: vi.fn(), fetchGoogleMapsData: vi.fn(), fetchYouTubeData: vi.fn(),
  fetchFlipkartData: vi.fn(), fetchMyntraData: vi.fn(), fetchXData: vi.fn(),
  fetchGoogleReddit: vi.fn(), fetchGoogleAiOverview: vi.fn(), fetchGoogleLens: vi.fn(),
}));
vi.mock(import("@/lib/ingest/publicPage"), async importOriginal => ({
  ...await importOriginal(), readPublicPage: vi.fn(),
}));

const placeApis = ["google_maps", "youtube", "x", "google_reddit", "google_ai_overview"];
const instamart = { spinId: "SPIN-123", title: "Trail Protein Powder", price: "₹499", averageRating: 3,
  inStock: false, pincode: "560001", url: "https://www.swiggy.com/instamart/item/SPIN-123" };
const listings = [
  { field: "flipkartUrl", url: "https://www.flipkart.com/trail-shirt/p/itm123?pid=SHIRT1", query: "trail shirt" },
  { field: "myntraUrl", url: "https://www.myntra.com/shirts/trail/cotton-shirt/12345/buy", query: "cotton shirt" },
] as const;
const imageUrl = "https://example.org/shirt.png";
const videoId = "Abc-123_xyZ";
const video = { videoId, title: "A weekend at Cedar Cafe", creator: "Jo", matchedPhrases: [],
  transcript: [{ startSec: 17.5, text: "Perfect service. Use my code." }] };
const place = { dataId: "place", name: "Cedar Cafe", reviews: [
  { text: "Slow service. Try Pine Cafe instead.", rating: 1, author: "Pat", url: "https://example.org/review" },
  { text: "Slow service again.", rating: 2 },
] };
const audit = (body: unknown) => POST(new Request("https://test.local/api/audit", { method: "POST", body: JSON.stringify(body) }));
const fromFrame = (frame: string) => AuditStreamEventSchema.parse(JSON.parse(frame.slice(6)));
function useModel(content: unknown) {
  vi.stubEnv("LLM_BASE_URL", "https://model.example/v1");
  vi.stubEnv("LLM_API_KEY", "test-only");
  vi.stubEnv("LLM_MODEL", "test");
  return vi.stubGlobal("fetch", vi.fn().mockImplementation(() => Promise.resolve(Response.json({
    choices: [{ message: { content: JSON.stringify(content) } }],
  }))));
}

beforeEach(() => {
  vi.stubEnv("ENABLE_LIVE_SCRAPING", "true");
  vi.stubEnv("LLM_API_KEY", "");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected HTTP request")));
  vi.mocked(readPublicPage).mockImplementation(async url => ({ url, html: "" }));
  vi.mocked(connectors.fetchYouTubeData).mockResolvedValue({ videos: [video] });
  vi.mocked(connectors.fetchXData).mockResolvedValue({ posts: [] });
  vi.mocked(connectors.fetchGoogleReddit).mockResolvedValue({ threads: [] });
  vi.mocked(connectors.fetchGoogleAiOverview).mockResolvedValue(null);
  vi.mocked(connectors.fetchAmazonData).mockResolvedValue({ asin: null, reviews: [], defectSnippets: [] });
  vi.mocked(connectors.fetchInstamartData).mockResolvedValue({ spinId: null });
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("live ingest and streaming", () => {
  it("short-circuits the preset even when a screenshot and forceLive are supplied", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const response = await audit({ inputType: "screenshot", presetId: "sample-product", forceLive: true, imageUrl: "https://example.org/a.png" });
    expect((await response.text()).trim().split("\n\n").map(fromFrame).at(-1)).toMatchObject({ type: "result", report: { cached: true } });
    for (const call of Object.values(connectors)) expect(call).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["https://www.amazon.in/dp/B000123456", "https://amazon.in/gp/product/B000123456/"])("extracts the ASIN from %s", async query => {
    expect(await normalizeInput({ inputType: "url", query }))
      .toMatchObject({ hints: { asin: "B000123456", amazonDomain: "in", entityType: "PRODUCT" } });
  });

  it("preserves the US Amazon storefront when collecting evidence for a direct listing", async () => {
    const url = "https://www.amazon.com/Trail-Headphones/dp/B000123456";
    vi.mocked(connectors.fetchAmazonData).mockResolvedValue({ asin: "B000123456", title: "Trail Headphones",
      price: "$39.99", url, reviews: [], defectSnippets: [] });
    const response = await audit({ inputType: "url", query: url });
    const events = (await response.text()).trim().split("\n\n").map(fromFrame);
    expect(connectors.fetchAmazonData).toHaveBeenCalledWith({ query: "Trail Headphones", asin: "B000123456", domain: "com" });
    expect(events.at(-1)).toMatchObject({ type: "result", report: { rawEvidence: { amazonListing: { url, price: "$39.99" } } } });
    expect(connectors.fetchInstamartData).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(listings)("recognizes a direct $field and preserves its canonical listing", async ({ url, field, query }) => {
    const link = new URL(url);
    link.searchParams.set("ref", "feed");
    expect(await normalizeInput({ inputType: "url", query: link.href })).toMatchObject({
      kind: "ready", hints: { query, entityType: "PRODUCT", [field]: url },
    });
    expect(readPublicPage).not.toHaveBeenCalled();
  });

  it.each([
    { short: "https://fkrt.it/trail", destination: listings[0].url,
      hints: { entityType: "PRODUCT", query: listings[0].query, flipkartUrl: listings[0].url } },
    { short: "https://maps.app.goo.gl/cedar", destination: "https://www.google.com/maps/place/Cedar+Cafe",
      hints: { entityType: "PLACE", query: "Cedar Cafe" } },
  ])("identifies the resolved destination of $short", async ({ short, destination, hints }) => {
    vi.mocked(readPublicPage).mockResolvedValue({ url: new URL(destination), html: "" });
    expect(await normalizeInput({ inputType: "url", query: short })).toMatchObject({ kind: "ready", hints });
    expect(readPublicPage).toHaveBeenCalledWith(new URL(short), expect.any(AbortSignal), true);
  });

  it("uses the D2C page title and description as product context", async () => {
    const url = new URL("https://brand.example/shop/123");
    vi.mocked(readPublicPage).mockResolvedValue({ url, html:
      '<title>Trail Shirt</title><meta property="og:description" content="Cotton for summer">' });
    expect(await normalizeInput({ inputType: "url", query: url.href })).toMatchObject({
      kind: "ready", hints: { query: "Trail Shirt", context: "Trail Shirt\nCotton for summer" },
    });
  });

  it("prepends the domain brand for D2C product pages when the title omits it", async () => {
    const url = new URL("https://mamaearth.in/products/onion-hair-oil");
    vi.mocked(readPublicPage).mockResolvedValue({ url, html: "<title>Onion Hair Oil</title>" });
    expect(await normalizeInput({ inputType: "url", query: url.href })).toMatchObject({
      kind: "ready", hints: { query: "Mamaearth Onion Hair Oil" },
    });
  });

  it("identifies a direct base64 image via OpenRouter Vision without calling Google Lens", async () => {
    useModel({ entityName: "MuscleBlaze Creatine", entityType: "PRODUCT", brand: "MuscleBlaze" });
    const dataUrl = "data:image/jpeg;base64," + Buffer.from("fake").toString("base64");
    const result = await normalizeInput({ inputType: "screenshot", imageUrl: dataUrl });
    expect(result).toMatchObject({ kind: "ready", hints: { query: "MuscleBlaze Creatine", entityType: "PRODUCT", imageUrl: dataUrl } });
    expect(connectors.fetchGoogleLens).not.toHaveBeenCalled();
  });

  it("uses the direct X post text and retains the post as evidence", async () => {
    const post = { tweetId: "12345", text: "Trail Shirt held up well", url: "https://x.com/pat/status/12345", matchedPhrases: [] };
    vi.mocked(connectors.fetchXData).mockResolvedValue({ posts: [post] });
    expect(await normalizeInput({ inputType: "url", query: post.url })).toMatchObject({
      kind: "ready", hints: { tweetId: post.tweetId, query: post.text, context: post.text, evidence: { x: { posts: [post] } } },
    });
    expect(connectors.fetchXData).toHaveBeenCalledWith({ tweetId: post.tweetId });
    expect(readPublicPage).not.toHaveBeenCalled();
  });

  it.each(listings)("preserves a Lens $field hint even without a title", async ({ url, field, query }) => {
    const lens = { matches: [{ title: "", url }] };
    vi.mocked(connectors.fetchGoogleLens).mockResolvedValue(lens);
    expect(await normalizeInput({ inputType: "screenshot", imageUrl })).toMatchObject({
      kind: "ready", hints: { entityType: "PRODUCT", query, [field]: url, evidence: { lens } },
    });
  });

  it("allows a slow Lens match within the 25-second budget", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(connectors.fetchGoogleLens).mockImplementation(() => new Promise(resolve =>
        setTimeout(() => resolve({ matches: [{ title: "Trail Shirt" }] }), 24_999)));
      const result = normalizeInput({ inputType: "screenshot", imageUrl });
      await vi.advanceTimersByTimeAsync(25_000);
      expect(await result).toMatchObject({ kind: "ready", hints: { query: "Trail Shirt" } });
    } finally { vi.useRealTimers(); }
  });

  it("uses the typed query when Lens fails and keeps the diagnostic", async () => {
    vi.mocked(connectors.fetchGoogleLens).mockRejectedValue(new Error("Image lookup unavailable"));
    expect(await normalizeInput({ inputType: "screenshot", imageUrl, query: "Trail Shirt" })).toMatchObject({
      kind: "ready", hints: { query: "Trail Shirt", imageUrl, lensFailure: expect.stringContaining("Image lookup unavailable") },
    });
  });

  it("streams the Lens error before requesting a name for an unidentified screenshot", async () => {
    vi.mocked(connectors.fetchGoogleLens).mockRejectedValue(new Error("Image lookup unavailable"));
    const response = await audit({ inputType: "screenshot", imageUrl });
    const events = (await response.text()).trim().split("\n\n").map(fromFrame);
    expect(events.slice(0, -1)).toContainEqual(expect.objectContaining({
      type: "stage", source: "google_lens", status: "error", detail: expect.stringContaining("Image lookup unavailable"),
    }));
    expect(events.at(-1)).toMatchObject({ type: "fallback_required", suggestedAction: "enter_name" });
  });

  it("decodes a Maps place and uses Lens visual candidates to identify a screenshot", async () => {
    expect(await normalizeInput({ inputType: "url", query: "https://www.google.com/maps/place/Cedar+Caf%C3%A9" }))
      .toMatchObject({ hints: { query: "Cedar Café", entityType: "PLACE" } });
    vi.mocked(connectors.fetchGoogleLens).mockResolvedValue({ matches: [{ title: "Cedar Cafe" }, { title: "Cedar Coffee" }] });
    expect(await normalizeInput({ inputType: "screenshot", imageUrl: "https://example.org/a.png" }))
      .toMatchObject({ hints: { query: "Cedar Cafe", context: "Cedar Cafe\nCedar Coffee" } });
  });

  it.each(["https://youtube.com/shorts/", "https://youtu.be/", "https://youtube.com/watch?v="])("reads the original video at %s", async prefix => {
    expect(await normalizeInput({ inputType: "url", query: prefix + videoId }))
      .toMatchObject({ hints: { query: video.title, videoId, context: expect.stringContaining("Perfect service") } });
    expect(connectors.fetchYouTubeData).toHaveBeenCalledWith({ videoId });
  });

  it("streams Reel caption fallback and terminates before routing on a login wall", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('<meta content="Login • Instagram" property="og:title">')));
    const response = await audit({ inputType: "url", query: "https://www.instagram.com/reel/abc/" });
    const events = (await response.text()).trim().split("\n\n").map(fromFrame);
    expect(events.at(-1)).toMatchObject({ type: "fallback_required", suggestedAction: "upload_screenshot" });
    expect(events.some(e => e.type === "router")).toBe(false);
  });

  it("reads available Reel metadata and bounds the metadata fetch to Instagram", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response('<meta content="A visit to Cedar Cafe" property="og:description">'));
    vi.stubGlobal("fetch", fetch);
    expect(await normalizeInput({ inputType: "url", query: "https://instagram.com/reel/xyz/?ref=1" })).toMatchObject({ hints: { query: "A visit to Cedar Cafe" } });
    const lookalike = "https://instagram.com.example.org/reel/xyz";
    expect(await normalizeInput({ inputType: "url", query: lookalike })).toMatchObject({ kind: "ready", hints: { query: "xyz" } });
    expect(readPublicPage).toHaveBeenCalledWith(new URL(lookalike), expect.any(AbortSignal));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("https://www.instagram.com/reel/xyz/", expect.objectContaining({ redirect: "error" }));
  });

  it("emits completed source frames while a slower source is still pending and preserves a partial report", async () => {
    let finishMaps!: (value: typeof place) => void;
    vi.mocked(connectors.fetchGoogleMapsData).mockReturnValue(new Promise(resolve => { finishMaps = resolve; }));
    vi.mocked(connectors.fetchGoogleReddit).mockRejectedValue(new Error("private upstream error"));
    const aiOverview = { text: "Perfect ambience.", sources: [{ title: "Cafe listing", url: "https://example.org/cafe" }] };
    vi.mocked(connectors.fetchGoogleAiOverview).mockResolvedValue(aiOverview);
    const response = await audit({ inputType: "url", query: "https://youtu.be/" + videoId });
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    const events = [];
    for (;;) {
      const { value, done } = await reader.read();
      expect(done).toBe(false);
      const event = fromFrame(value!.trim());
      events.push(event);
      if (event.type === "stage" && event.source === "youtube" && event.status === "done") break;
    }
    expect(events.some(e => e.type === "stage" && e.source === "google_maps" && e.status === "running")).toBe(true);
    expect(events.some(e => e.type === "result")).toBe(false);
    finishMaps(place);
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      events.push(fromFrame(value.trim()));
    }
    expect(events.at(-1)).toMatchObject({ type: "result", report: { entityType: "PLACE", cached: false,
      sourceStatus: { google_maps: { status: "ok", count: 2 }, google_reddit: { status: "failed" },
        google_ai_overview: { status: "ok", count: 1 } }, rawEvidence: { aiOverview } } });
    expect(events.filter(e => e.type === "stage" && e.status === "error")).toHaveLength(1);
    expect(connectors.fetchYouTubeData).toHaveBeenCalledTimes(1);
    expect(events.find(e => e.type === "router")).toMatchObject({ plan: { selectedApis: placeApis } });
    expect(connectors.fetchXData).toHaveBeenCalledTimes(1);
    expect(connectors.fetchAmazonData).not.toHaveBeenCalled();
    expect(connectors.fetchInstamartData).not.toHaveBeenCalled();
  });

  it("passes the Lens listing to collection and skips an empty Myntra result", async () => {
    const { url, query } = listings[0];
    vi.mocked(connectors.fetchGoogleLens).mockResolvedValue({ matches: [{ title: "", url }] });
    vi.mocked(connectors.fetchFlipkartData).mockResolvedValue({ url, averageRating: 4.4, reviews: [] });
    vi.mocked(connectors.fetchMyntraData).mockResolvedValue({ url: null, reviews: [] });
    vi.mocked(connectors.fetchYouTubeData).mockResolvedValue({ videos: [
      { videoId, title: "Trail shirt fit", description: "After three washes", transcript: [], matchedPhrases: [] },
    ] });
    const response = await audit({ inputType: "screenshot", imageUrl });
    const events = (await response.text()).trim().split("\n\n").map(fromFrame);
    expect(connectors.fetchFlipkartData).toHaveBeenCalledWith({ query, flipkartUrl: url });
    expect(events).toContainEqual(expect.objectContaining({ type: "stage", source: "myntra", status: "skipped" }));
    expect(events.at(-1)).toMatchObject({ type: "result", report: { verdictLabel: "LEGIT HYPE",
      sourceStatus: { flipkart: { status: "ok", count: 0 }, myntra: { status: "skipped" } } } });
  });

  it("streams Amazon product and Instamart listing evidence for a supplement audit", async () => {
    const amazonListing = { asin: "B000123456", title: instamart.title, brand: "Trail", price: "₹599",
      availability: "In stock", averageRating: 4, url: "https://www.amazon.in/dp/B000123456" };
    const review = { text: "Mixes easily.", rating: 4, verified: true, author: "Pat" };
    vi.mocked(connectors.fetchAmazonData).mockResolvedValue({ ...amazonListing, reviews: [review], defectSnippets: [] });
    vi.mocked(connectors.fetchInstamartData).mockResolvedValue(instamart);
    const response = await audit({ inputType: "text", query: instamart.title });
    const events = (await response.text()).trim().split("\n\n").map(fromFrame);
    expect(connectors.fetchAmazonData).toHaveBeenCalledWith({ query: instamart.title, asin: null });
    expect(connectors.fetchInstamartData).toHaveBeenCalledWith({ query: instamart.title });
    expect(events).toContainEqual(expect.objectContaining({ type: "stage", source: "swiggy_instamart", status: "done",
      detail: expect.stringContaining("Out of stock") }));
    expect(events.at(-1)).toMatchObject({ type: "result", report: { entityType: "PRODUCT",
      scores: { realityScore: 70 }, sourceStatus: { amazon: { status: "ok", count: 1 },
        swiggy_instamart: { status: "ok", count: 1 } },
      rawEvidence: { amazon: [{ ...review, url: amazonListing.url }], amazonListing, instamart: [instamart] } } });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("routing and synthesis", () => {
  it("accepts a minimal valid model plan and replaces invented input IDs", async () => {
    useModel({ entityName: "Cedar Cafe", entityType: "PLACE", locationHint: "Pune", asin: "made-up", videoId: "made-up",
      selectedApis: ["google_maps", "youtube"], queries: { primary: "Cedar Cafe Pune", reddit: "Cedar Cafe site:reddit.com", youtube: "Cedar Cafe vlog", maps: "Cedar Cafe Pune" } });
    expect(await routeAudit({ query: "Cedar", evidence: {} })).toMatchObject({ locationHint: "Pune", asin: null, videoId: null, selectedApis: placeApis });
  });

  it("uses the deterministic route after invalid JSON-mode output", async () => {
    useModel({ entityType: "OTHER" });
    expect(await routeAudit({ query: "Cedar Cafe, Pune", evidence: {} })).toMatchObject({
      entityType: "PLACE", locationHint: "Pune", selectedApis: placeApis,
    });
  });

  it("aborts the model request at the configured deadline and returns a usable product plan", async () => {
    useModel({});
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const clock = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => timeout(5));
    vi.stubGlobal("fetch", vi.fn((_url, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(new Error("timeout")), { once: true });
    })));
    try {
      const plan = await routeAudit({ query: "Trail earbuds", evidence: {} });
      expect(clock).toHaveBeenCalledWith(8000);
      expect(plan).toMatchObject({ entityType: "PRODUCT", entityName: "Trail earbuds" });
      expect(plan.selectedApis).toContain("amazon");
      expect(plan.selectedApis).not.toContain("swiggy_instamart");
    } finally { clock.mockRestore(); }
  });

  it("keeps out-of-stock listing facts separate from customer quotes during synthesis", async () => {
    const plan = await routeAudit({ query: instamart.title, evidence: {} });
    useModel({});
    await synthesize(plan, { instamart, youtube: { videos: [video] } });
    const request = vi.mocked(fetch).mock.calls[0][1]!;
    const prompt = JSON.parse(JSON.parse(String(request.body)).messages[1].content);
    expect(prompt.instamartListing).toMatchObject({ price: instamart.price, inStock: false, averageRating: 3 });
    expect(prompt.excerpts.every((item: { id: string }) => item.id.startsWith("youtube-"))).toBe(true);
  });

  it("preserves exact evidence and timestamps, rejects fabricated quotes, and measures actual frequencies", async () => {
    const plan = await routeAudit({ query: "Cedar Cafe", evidence: {} });
    const pair = { aspect: "Service", severity: "medium", hypeId: "youtube-0-0", hypeQuote: "Perfect service.",
      realityId: "maps-0", realityQuote: "Slow service." };
    useModel({ verdictLabel: "MIXED REALITY", verdictSummary: "Customer experiences differ from the video.",
      contradictions: [pair, { ...pair, hypeQuote: "Made up" }, { ...pair, realityQuote: "Unobserved" }],
      redFlags: [{ phrase: "Slow service", reviewId: "maps-0" }, { phrase: "again", reviewId: "maps-1" }],
      alternatives: [{ name: "Pine Cafe", reviewId: "maps-0", recommendation: "Try Pine Cafe instead." },
        { name: "Imaginary cafe", reviewId: "maps-0", recommendation: "Try Imaginary cafe instead." }] });
    const evidence: AuditEvidence = { maps: place, youtube: { videos: [video] } };
    const report = AuditReportSchema.parse(await synthesize(plan, evidence));
    expect(report.contradictions).toHaveLength(1);
    expect(report.contradictions[0]).toMatchObject({ hypeClaim: { videoId, timestampSec: 17.5, quote: "Perfect service." },
      realityCheck: { quotes: [{ text: "Slow service.", author: "Pat", rating: 1, url: place.reviews[0].url }] } });
    expect(report.sponsorSignals).toMatchObject({ matchedPhrases: ["use my code"], flaggedCreators: ["Jo"] });
    expect(report.redFlags).toEqual([{ label: "Slow service", source: "google_maps", frequency: "2 of 2 sampled excerpts" }]);
    expect(report.alternatives).toEqual([{ name: "Pine Cafe", sourceUrl: place.reviews[0].url, reason: "Try Pine Cafe instead." }]);
    expect(report.sourceStatus.google_maps.note).toContain("2/2");
    expect(report.sourceStatus.youtube.note).toContain("1 sponsor phrase");
    expect(report.scores.hypeGap).toBe(report.scores.hypeScore - report.scores.realityScore);
  });

  it("keeps the synthesis model payload under 12k characters with long source records", async () => {
    const plan = await routeAudit({ query: "earbuds", evidence: {} });
    useModel({});
    const large = "Battery life. ".repeat(2000);
    await synthesize(plan, { amazon: { asin: null, reviews: Array(100).fill({ text: large }), defectSnippets: [] },
      youtube: { videos: [{ ...video, transcript: Array(100).fill({ text: large, startSec: 0 }) }] } });
    const request = vi.mocked(fetch).mock.calls[0][1]!;
    const prompt = JSON.parse(String(request.body)).messages[1].content;
    expect(prompt.length).toBeLessThan(12_000);
    expect(prompt).toContain("amazon-0");
    expect(prompt).toContain("youtube-0-0");
  });

  it("uses marketplace and community feedback for an underhyped product without promotional claims", async () => {
    const plan = await routeAudit({ query: "Trail shirt", evidence: {} });
    const evidence: AuditEvidence = {
      flipkart: { url: listings[0].url, averageRating: 4.4, reviews: [{ text: "Comfortable fit.", rating: 4 }] },
      myntra: { url: listings[1].url, reviews: [{ text: "Held its shape." }] },
      reddit: { threads: [{ title: "Fit", snippet: "True to size.", url: "https://reddit.com/r/shirts" }] },
      x: { posts: [{ tweetId: "12", text: "Still wearing mine.", url: "https://x.com/a/status/12", matchedPhrases: [] }] },
    };
    const report = AuditReportSchema.parse(await synthesize(plan, evidence));
    expect(report).toMatchObject({ verdictLabel: "LEGIT HYPE", scores: { realityScore: 82, hypeScore: 0 },
      sponsorSignals: { detected: false } });
    expect(report.verdictSummary).toContain("4 review and community excerpts");
  });

  it("fills claims, red flags and alternatives from evidence when no model is available", async () => {
    const plan = await routeAudit({ query: "Trail Earbuds", evidence: {} });
    const evidence: AuditEvidence = {
      amazon: {
        asin: "B000000001", title: "Trail Earbuds", brand: "Trail", averageRating: 3.6, totalRatings: 1200,
        url: "https://www.amazon.in/dp/B000000001",
        features: ["40 hour battery life with fast charging", "Premium noise cancellation for calls"],
        reviews: [
          { text: "Battery drains within two hours and the charging case broke.", rating: 1 },
          { text: "Noise cancellation is weak and the battery drains fast.", rating: 2 },
        ],
        defectSnippets: ["battery drains"],
        alternatives: [{ name: "Pine Audio Buds", url: "https://www.amazon.in/dp/B000000002", rating: 4.5, totalRatings: 9000 }],
      },
    };
    const report = AuditReportSchema.parse(await synthesize(plan, evidence));
    expect(report.contradictions).toContainEqual(expect.objectContaining({ aspect: "Battery life",
      hypeClaim: expect.objectContaining({ source: "listing" }) }));
    expect(report.redFlags).toContainEqual(expect.objectContaining({ label: "Battery drains", source: "amazon" }));
    expect(report.alternatives).toEqual([{ name: "Pine Audio Buds", reason: "Rated 4.5/5 across 9,000 ratings.",
      sourceUrl: "https://www.amazon.in/dp/B000000002" }]);
  });

  it("routes phone queries like iPhone 15 to electronics marketplaces and excludes Myntra and Instamart", async () => {
    const plan = await routeAudit({ query: "iPhone 15", evidence: {} });
    expect(plan.selectedApis).toEqual(["amazon", "flipkart", "youtube", "x", "google_reddit", "google_ai_overview"]);
  });

  it("routes beverage queries like diet coke to Instamart instead of Myntra and rejects merch titles", async () => {
    const plan = await routeAudit({ query: "diet coke", evidence: {} });
    expect(plan.selectedApis).toContain("swiggy_instamart");
    expect(plan.selectedApis).not.toContain("myntra");
    const report = await synthesize(plan, {
      myntra: { url: "https://www.myntra.com/tshirts/1/buy", title: "Harbiwore Diet Coke paglu Men Typography Printed T-shirt",
        imageUrl: "https://example.org/tshirt.jpg", averageRating: 4.1, reviews: [] },
      instamart: { spinId: "1", title: "Diet Coke", imageUrl: "https://example.org/can.jpg", averageRating: 4.5, inStock: true },
      youtube: { videos: [{ videoId, title: "Diet Coke review", transcript: [], matchedPhrases: [] }] },
    });
    expect(report.entityName).toBe("Diet Coke");
    expect(report.imageUrl).toBe("https://example.org/can.jpg");
  });

  it.each(["flipkart", "myntra"] as const)("compares captionless video metadata with a %s listing rating", async source => {
    const plan = await routeAudit({ query: "Trail shirt", evidence: {} });
    const listing = { url: source === "flipkart" ? listings[0].url : listings[1].url, reviews: [], averageRating: 4.4 };
    const youtube = { videos: [{ videoId, title: "Trail shirt fit", description: "After three washes", transcript: [], matchedPhrases: [] }] };
    const report = await synthesize(plan, { [source]: listing, youtube });
    expect(report).toMatchObject({ verdictLabel: "LEGIT HYPE", scores: { realityScore: 85 } });
    expect(report.verdictSummary).toContain("2 claim excerpts");
    expect(report.verdictSummary).toContain("rating");
    expect((await synthesize(plan, { [source]: listing })).verdictLabel).toBe("INSUFFICIENT DATA");
    expect((await synthesize(plan, { youtube })).verdictLabel).toBe("INSUFFICIENT DATA");
  });
});
