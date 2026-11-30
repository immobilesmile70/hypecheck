/** TODO(Member 1): add Upstash and the TTL Map fallback before enabling live fetches. */
export async function withCache<T>(
  _key: string, _ttlSec: number, _fetcher: () => Promise<T>,
): Promise<{ data: T; cached: boolean }> {
  throw new Error("Live fetches are disabled in the skeleton.");
}
