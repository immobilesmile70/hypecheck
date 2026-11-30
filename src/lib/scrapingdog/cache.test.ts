import { afterEach, expect, it, vi } from "vitest";

const { get, set } = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock("@upstash/redis", () => ({ Redis: class { get = get; set = set; } }));
import { withCache } from "../cache";

afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

it("stores a TTL in Redis and serves the result in a fresh instance with scraping disabled", async () => {
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://cache.example");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
  vi.stubEnv("ENABLE_LIVE_SCRAPING", "true");
  get.mockResolvedValue(null);
  set.mockResolvedValue("OK");
  const fetcher = vi.fn(async () => ({ rating: 4.2 }));
  const params = { q: "demo", country: "in" };
  await withCache("redis-test", params, 120, fetcher);
  const [key, entry, expiry] = set.mock.calls[0];
  expect(key).toMatch(/^hypecheck:v1:[a-f0-9]{64}$/);
  expect(expiry).toEqual({ ex: 120 });
  get.mockResolvedValue(entry);
  vi.resetModules();
  vi.stubEnv("ENABLE_LIVE_SCRAPING", "false");
  const fresh = await import("../cache");
  expect(await fresh.withCache("redis-test", { country: "in", q: "demo" }, 120, fetcher))
    .toEqual({ data: { rating: 4.2 }, cached: true });
  expect(get).toHaveBeenLastCalledWith(key);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
