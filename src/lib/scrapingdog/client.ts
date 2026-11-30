import { withCache } from "../cache";

/** TODO(Member 1): implement authenticated GET, timeout, and transient retries inside the cache. */
export async function scrapingdogGet<T>(
  endpoint: string,
  params: Record<string, string | number | boolean | undefined>,
  _timeoutMs = 20_000,
): Promise<T> {
  const key = JSON.stringify([endpoint, params]);
  const { data } = await withCache<T>(key, 3600, async () => {
    throw new Error("Scrapingdog is unavailable in skeleton mode.");
  });
  return data;
}

/** TODO(Member 1): read the account balance. Null indicates an unknown balance. */
export async function checkRemainingCredits(): Promise<number | null> {
  return null;
}
