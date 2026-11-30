import { sourceStatuses } from "@/lib/ai/synthesize";
import { within } from "@/lib/ingest/deadline";
import {
  fetchAmazonData, fetchFlipkartData, fetchGoogleAiOverview, fetchGoogleMapsData, fetchGoogleReddit,
  fetchInstamartData, fetchMyntraData, fetchXData, fetchYouTubeData,
} from "@/lib/scrapingdog";
import type { AuditEvidence, AuditStreamEvent, RouterPlan, SourceKey } from "@/types/audit";

export async function collect(plan: RouterPlan, seed: AuditEvidence, deadline: number, signal: AbortSignal,
  emit: (event: AuditStreamEvent) => void, amazonDomain?: string) {
  const evidence = { ...seed };
  const failures: Partial<Record<SourceKey, string>> = {};
  const tasks: Promise<void>[] = [];
  const selected = plan.selectedApis;

  function run(source: SourceKey, fetchEvidence: () => Promise<AuditEvidence>) {
    async function collectSource() {
      signal.throwIfAborted();
      emit({ type: "stage", stage: source, source, status: "running", detail: "Collecting evidence." });
      try {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error("Collection deadline reached.");
        const partial = await within(fetchEvidence(), remaining, signal);
        Object.assign(evidence, partial);
        const { status, count, note } = sourceStatuses(partial)[source];
        emit({ type: "stage", stage: source, source, status: status === "skipped" ? "skipped" : "done",
          detail: note ?? (status === "skipped" ? "No source available for this query." : "Collected " + count + " items.") });
      } catch {
        failures[source] = "Source unavailable or timed out.";
        emit({ type: "stage", stage: source, source, status: "error", detail: failures[source] });
      }
    }
    tasks.push(collectSource());
  }
  if (plan.entityType === "PRODUCT" && selected.includes("amazon")) run("amazon", async () => ({
    amazon: await fetchAmazonData({ query: plan.queries.primary, asin: plan.asin, ...(amazonDomain && { domain: amazonDomain }) }),
  }));
  if (plan.entityType === "PRODUCT" && selected.includes("swiggy_instamart")) run("swiggy_instamart", async () => ({
    instamart: await fetchInstamartData({ query: plan.queries.primary }),
  }));
  if (selected.includes("flipkart")) run("flipkart", async () => ({
    flipkart: await fetchFlipkartData({ query: plan.queries.primary, flipkartUrl: plan.flipkartUrl }),
  }));
  if (selected.includes("myntra")) run("myntra", async () => ({
    myntra: await fetchMyntraData({ query: plan.queries.primary, myntraUrl: plan.myntraUrl }),
  }));
  if (selected.includes("x")) run("x", async () => ({
    x: seed.x ?? await fetchXData({ query: plan.queries.primary, tweetId: plan.tweetId }),
  }));
  if (selected.includes("google_maps")) run("google_maps", async () => ({
    maps: await fetchGoogleMapsData({ query: plan.queries.maps || plan.queries.primary, locationHint: plan.locationHint }),
  }));
  if (selected.includes("youtube")) run("youtube", async () => ({
    youtube: seed.youtube ?? await fetchYouTubeData({ query: plan.queries.youtube, videoId: plan.videoId }),
  }));
  if (selected.includes("google_reddit")) run("google_reddit", async () => ({
    reddit: await fetchGoogleReddit({ redditQuery: plan.queries.reddit, country: "in" }),
  }));
  if (selected.includes("google_ai_overview")) run("google_ai_overview", async () => ({
    aiOverview: await fetchGoogleAiOverview({ primaryQuery: plan.queries.primary, country: "in" }) ?? undefined,
  }));
  await Promise.allSettled(tasks);
  return { evidence, failures };
}
