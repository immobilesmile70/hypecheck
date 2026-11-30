import { setTimeout as delay } from "node:timers/promises";
import { withCache } from "../cache";
import { number } from "./fields";

type Params = Record<string, string | number | boolean | undefined>;
type Endpoint = "/account" | "/amazon/search" | "/amazon/product" | "/google_maps" | "/google_maps/reviews"
  | "/flipkart/search" | "/flipkart/product" | "/myntra/search" | "/myntra/product" | "/x/post"
  | "/google" | "/google/ai_mode" | "/google_lens" | "/youtube/search" | "/youtube/transcripts" | "/youtube/comments"
  | "/swiggy/instamart/search";

/** A single deadline covers the fetch, response body, backoff, and any retry. */
export async function scrapingdogGet<T>(endpoint: Endpoint, params: Params, timeoutMs = 20_000, ttlSeconds = 3600): Promise<T> {
  const apiKey = process.env.SCRAPINGDOG_API_KEY;
  const scope = endpoint === "/account" ? { account: apiKey, params } : params;
  const result = await withCache("scrapingdog" + endpoint, scope, ttlSeconds, async () => {
    if (!apiKey) throw new Error("Scrapingdog credentials are missing.");
    const url = new URL("https://api.scrapingdog.com" + endpoint);
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(name, String(value));
    }
    url.searchParams.set("api_key", apiKey);
    const signal = AbortSignal.timeout(timeoutMs);
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(url, { signal, cache: "no-store", redirect: "error" });
      if (response.ok) {
        // Pagination links and account payloads can echo the credential. Strip it before caching.
        const body = await response.text();
        try {
          return JSON.parse(body, (key, value: unknown) => {
            if (/^api_?key$/i.test(key)) return undefined;
            if (typeof value !== "string" || !value.includes(apiKey)) return value;
            return value.replaceAll(apiKey, "[redacted]");
          }) as T;
        } catch {
          throw new Error(`Scrapingdog ${endpoint} returned invalid JSON.`);
        }
      }
      await response.body?.cancel();
      if (attempt > 0 || ![429, 502, 503].includes(response.status)) {
        throw new Error(`Scrapingdog ${endpoint} returned HTTP ${response.status}.`);
      }
      await delay(800, undefined, { signal });
    }
  });
  return result.data;
}

/** Read the account balance through the zero-credit account endpoint. */
export async function checkRemainingCredits(): Promise<number | null> {
  const result = await scrapingdogGet<Record<string, unknown>>("/account", {}, 20_000, 10);
  const limit = number(result.requestLimit);
  const used = number(result.requestUsed);
  return limit !== undefined && used !== undefined ? Math.max(0, limit - used) : null;
}
