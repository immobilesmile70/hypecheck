import { describe, expect, it } from "vitest";
import type { AuditEvidence, RouterPlan } from "@/types/audit";
import { excerptsFrom } from "./evidence";
import { deterministicAlternatives, deterministicContradictions, deterministicRedFlags } from "./fallbacks";

const plan: RouterPlan = {
  entityName: "Trail Earbuds", entityType: "PRODUCT", locationHint: null, asin: null, videoId: null,
  selectedApis: ["amazon"], queries: { primary: "Trail Earbuds", reddit: "Trail Earbuds reddit", youtube: "Trail Earbuds" },
};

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

describe("deterministic fallbacks", () => {
  it("pairs listing claims with critical reviews on the same aspect", () => {
    const contradictions = deterministicContradictions(excerptsFrom(evidence), evidence);
    expect(contradictions.length).toBeGreaterThan(0);
    expect(contradictions[0]).toMatchObject({
      aspect: "Battery life", severity: "high",
      hypeClaim: { source: "listing", quote: "40 hour battery life with fast charging" },
      realityCheck: { quotes: [{ source: "amazon", rating: 1 }] },
    });
  });

  it("extracts recurring complaint phrases and uses defect snippets", () => {
    const flags = deterministicRedFlags(excerptsFrom(evidence), evidence);
    expect(flags).toContainEqual(expect.objectContaining({ label: "Battery drains", source: "amazon" }));
    expect(flags.every(flag => flag.frequency.length > 0)).toBe(true);
  });

  it("offers collected listings as alternatives without duplicating the audited product", () => {
    expect(deterministicAlternatives(excerptsFrom(evidence), evidence, plan)).toEqual([
      { name: "Pine Audio Buds", reason: "Rated 4.5/5 across 9,000 ratings.",
        sourceUrl: "https://www.amazon.in/dp/B000000002" },
    ]);
  });

  it("does not invent contradictions or alternatives from clean evidence", () => {
    const clean: AuditEvidence = {
      amazon: { asin: "B000000003", title: "Trail Earbuds", averageRating: 4.7, reviews: [], defectSnippets: [] },
    };
    expect(deterministicContradictions(excerptsFrom(clean), clean)).toEqual([]);
    expect(deterministicRedFlags(excerptsFrom(clean), clean)).toEqual([]);
    expect(deterministicAlternatives(excerptsFrom(clean), clean, plan)).toEqual([]);
  });
});
