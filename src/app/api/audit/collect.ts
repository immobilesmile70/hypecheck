import { sourceCounts } from "@/lib/ai/synthesize";
import { within } from "@/lib/ingest/deadline";
import { fetchAmazonData, fetchGoogleMapsData, fetchGoogleRedditAndOverview, fetchYouTubeData } from "@/lib/scrapingdog";
import type { AuditEvidence, AuditStreamEvent, RouterPlan, SourceKey } from "@/types/audit";

export async function collect(plan: RouterPlan, seed: AuditEvidence, deadline: number, signal: AbortSignal,
  emit: (event: AuditStreamEvent) => void) {
  const evidence = { ...seed };
  const failures: Partial<Record<SourceKey, string>> = {};
  const tasks: Promise<void>[] = [];
  const selected = plan.selectedApis;

  function run(sources: SourceKey[], fetchEvidence: () => Promise<AuditEvidence>) {
    async function collectSource() {
      signal.throwIfAborted();
      for (const source of sources) emit({ type: "stage", stage: source, source, status: "running", detail: "Collecting evidence." });
      try {
        const partial = await within(fetchEvidence(), deadline - Date.now(), signal);
        Object.assign(evidence, partial);
        const counts = sourceCounts(partial);
        for (const source of sources) {
          const count = counts[source];
          emit({ type: "stage", stage: source, source, status: count === undefined ? "skipped" : "done",
            detail: count === undefined ? "No source available for this query." : "Collected " + count + " items." });
        }
      } catch {
        for (const source of sources) {
          failures[source] = "Source unavailable or timed out.";
          emit({ type: "stage", stage: source, source, status: "error", detail: failures[source] });
        }
      }
    }
    tasks.push(collectSource());
  }
  if (selected.includes("amazon")) run(["amazon"], async () => ({
    amazon: await fetchAmazonData({ query: plan.queries.primary, asin: plan.asin, domain: "in" }),
  }));
  if (selected.includes("google_maps")) run(["google_maps"], async () => ({
    maps: await fetchGoogleMapsData({ query: plan.queries.maps || plan.queries.primary, locationHint: plan.locationHint }),
  }));
  if (selected.includes("youtube")) run(["youtube"], async () => ({
    youtube: seed.youtube ?? await fetchYouTubeData({ query: plan.queries.youtube, videoId: plan.videoId }),
  }));
  const google = selected.filter(source => source === "google_reddit" || source === "google_ai_overview");
  if (google.length) run(google, async () => {
    const { reddit, aiOverview } = await fetchGoogleRedditAndOverview({
      primaryQuery: plan.queries.primary, redditQuery: plan.queries.reddit, country: "in",
    });
    return { reddit: google.includes("google_reddit") ? reddit : undefined,
      aiOverview: google.includes("google_ai_overview") ? aiOverview ?? undefined : undefined };
  });
  await Promise.allSettled(tasks);
  return { evidence, failures };
}
