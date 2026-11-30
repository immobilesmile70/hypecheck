import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as connectors from "@/lib/scrapingdog";
import { normalizeInput } from "@/lib/ingest/normalizeInput";
import { routeAudit } from "@/lib/ai/router";
import { synthesize } from "@/lib/ai/synthesize";
import { AuditReportSchema, AuditStreamEventSchema, type AuditEvidence } from "@/types/audit";
import { POST } from "./route";

vi.mock("@/lib/scrapingdog", () => ({
  fetchAmazonData: vi.fn(), fetchGoogleMapsData: vi.fn(), fetchYouTubeData: vi.fn(),
  fetchGoogleRedditAndOverview: vi.fn(), fetchGoogleLens: vi.fn(),
}));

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
  vi.mocked(connectors.fetchYouTubeData).mockResolvedValue({ videos: [video] });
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
    expect(await normalizeInput({ inputType: "url", query })).toMatchObject({ hints: { asin: "B000123456", entityType: "PRODUCT" } });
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
    expect(await normalizeInput({ inputType: "url", query: "https://instagram.com.example.org/reel/xyz" })).toMatchObject({ kind: "fallback" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("https://www.instagram.com/reel/xyz/", expect.objectContaining({ redirect: "error" }));
  });

  it("emits completed source frames while a slower source is still pending and preserves a partial report", async () => {
    let finishMaps!: (value: typeof place) => void;
    vi.mocked(connectors.fetchGoogleMapsData).mockReturnValue(new Promise(resolve => { finishMaps = resolve; }));
    vi.mocked(connectors.fetchGoogleRedditAndOverview).mockRejectedValue(new Error("private upstream error"));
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
      sourceStatus: { google_maps: { status: "ok", count: 2 }, google_reddit: { status: "failed" } } } });
    expect(events.filter(e => e.type === "stage" && e.status === "error")).toHaveLength(2);
    expect(connectors.fetchYouTubeData).toHaveBeenCalledTimes(1);
    expect(connectors.fetchAmazonData).not.toHaveBeenCalled();
  });
});

describe("routing and synthesis", () => {
  it("accepts a minimal valid model plan and replaces invented input IDs", async () => {
    useModel({ entityName: "Cedar Cafe", entityType: "PLACE", locationHint: "Pune", asin: "made-up", videoId: "made-up",
      selectedApis: ["google_maps", "youtube"], queries: { primary: "Cedar Cafe Pune", reddit: "Cedar Cafe site:reddit.com", youtube: "Cedar Cafe vlog", maps: "Cedar Cafe Pune" } });
    expect(await routeAudit({ query: "Cedar", evidence: {} })).toMatchObject({ locationHint: "Pune", asin: null, videoId: null, selectedApis: ["google_maps", "youtube"] });
  });

  it("uses the deterministic route after invalid JSON-mode output", async () => {
    useModel({ entityType: "OTHER" });
    expect(await routeAudit({ query: "Cedar Cafe, Pune", evidence: {} })).toMatchObject({
      entityType: "PLACE", locationHint: "Pune", selectedApis: ["google_maps", "youtube", "google_reddit", "google_ai_overview"],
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
    } finally { clock.mockRestore(); }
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
});
