import { describe, expect, it } from "vitest";
import { mergeTranscript, sampleTranscript } from "./transcript";

describe("transcript sampling", () => {
  it("merges caption fragments and drops non-speech cues", () => {
    const windows = mergeTranscript([
      { text: "[Music]", startSec: 0 },
      { text: "The battery", startSec: 1 },
      { text: "lasts all day.", startSec: 2 },
    ]);
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({ text: "The battery lasts all day.", startSec: 1 });
  });

  it("samples the whole video instead of only the opening seconds", () => {
    const segments = Array.from({ length: 120 }, (_, index) => ({
      text: index === 2 ? "Battery life is amazing and lasts forty hours."
        : "Another sentence about the product experience in this section.",
      startSec: index * 5,
    }));
    const sampled = sampleTranscript(segments, 6);
    expect(sampled).toHaveLength(6);
    expect(sampled.some(window => window.text.includes("Battery life"))).toBe(true);
    // A sample that only reads the opening would never reach the second half of the video.
    expect(Math.max(...sampled.map(window => window.startSec))).toBeGreaterThan(300);
    expect(new Set(sampled.map(window => window.startSec)).size).toBe(6);
  });
});
