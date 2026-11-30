import { sourceStatuses } from "@/lib/ai/synthesize";
import { within } from "@/lib/ingest/deadline";
import { fetchFlipkartData, fetchMyntraData, fetchXData, fetchGoogleMapsData, fetchGoogleRedditAndOverview, fetchYouTubeData } from "@/lib/scrapingdog";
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
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error("Collection deadline reached.");
        const partial = await within(fetchEvidence(), remaining, signal);
        Object.assign(evidence, partial);
        const statuses = sourceStatuses(partial);
        for (const source of sources) {
          const { status, count, note } = statuses[source];
          emit({ type: "stage", stage: source, source, status: status === "skipped" ? "skipped" : "done",
            detail: note ?? (status === "skipped" ? "No source available for this query." : "Collected " + count + " items.") });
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
  if (selected.includes("flipkart")) run(["flipkart"], async () => ({
    flipkart: await fetchFlipkartData({ query: plan.queries.primary, flipkartUrl: plan.flipkartUrl }),
  }));
  if (selected.includes("myntra")) run(["myntra"], async () => ({
    myntra: await fetchMyntraData({ query: plan.queries.primary, myntraUrl: plan.myntraUrl }),
  }));
  if (selected.includes("x")) run(["x"], async () => ({
    x: seed.x ?? await fetchXData({ query: plan.queries.primary, tweetId: plan.tweetId }),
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
