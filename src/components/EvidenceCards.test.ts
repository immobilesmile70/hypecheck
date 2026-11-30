import { expect, it } from "vitest";
import { buildCards } from "./EvidenceCards";

it("ignores empty provider records and unknown metadata", () => {
  expect(buildCards("swiggy_instamart", [null, { spinId: "123" }, {}])).toEqual([]);
  expect(buildCards("google_ai_overview", [{ text: " ", sources: [] }])).toEqual([]);
});

it("preserves zero engagement and out-of-stock evidence", () => {
  expect(buildCards("x", [{ text: "Tried it.", views: 0, url: "javascript:alert(1)" }])[0])
    .toMatchObject({ tags: ["0 views"], url: undefined });
  expect(buildCards("swiggy_instamart", [{ title: "Tea", price: "₹65", inStock: false }])[0].tags)
    .toEqual(["Price ₹65", "Out of stock"]);
});

it("supports both saved video excerpts and live caption lines", () => {
  const videoId = "SD6UZaCFM1o";
  const rows = [
    { videoId, quote: "Saved excerpt", timestampSec: 45 },
    { videoId, title: "Video", transcript: [{ text: "Live excerpt", startSec: 123.5 }] },
  ];
  const [saved, live] = buildCards("youtube", rows);
  expect(saved.highlights?.[0]).toMatchObject({ time: "00:45", url: expect.stringContaining("&t=45s") });
  expect(live.highlights?.[0]).toMatchObject({ time: "02:03", url: expect.stringContaining("&t=123s") });
});
