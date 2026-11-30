import type {
  NormalizedAiOverviewData, NormalizedAmazonData, NormalizedLensData, NormalizedMapsData,
  NormalizedRedditData, NormalizedYouTubeData,
} from "@/types/audit";

/** TODO(Member 1): resolve visual matches for a public screenshot. */
export async function fetchGoogleLens(_publicImageUrl: string): Promise<NormalizedLensData> {
  return { matches: [] };
}

/** TODO(Member 1): resolve the product and collect verified critical reviews. */
export async function fetchAmazonData(
  input: { query: string; asin?: string | null; domain?: string },
): Promise<NormalizedAmazonData> {
  return { asin: input.asin ?? null, reviews: [], defectSnippets: [] };
}

/** TODO(Member 1): resolve the place and collect low-rated reviews. */
export async function fetchGoogleMapsData(
  _input: { query: string; locationHint?: string | null },
): Promise<NormalizedMapsData> {
  return { dataId: null, reviews: [] };
}

/** TODO(Member 1): look up videos and their timestamped transcripts. */
export async function fetchYouTubeData(
  _input: { query?: string; videoId?: string | null },
): Promise<NormalizedYouTubeData> {
  return { videos: [] };
}

/** TODO(Member 1): collect Reddit snippets and resolve the short-lived overview reference. */
export async function fetchGoogleRedditAndOverview(
  _input: { primaryQuery: string; redditQuery: string; country?: string },
): Promise<{ reddit: NormalizedRedditData; aiOverview: NormalizedAiOverviewData | null }> {
  return { reddit: { threads: [] }, aiOverview: null };
}
