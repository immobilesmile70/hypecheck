import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";

export class LiveScrapingDisabledError extends Error {
  constructor() {
    super("Live scraping is disabled and the requested data is not cached.");
    this.name = "LiveScrapingDisabledError";
  }
}

interface Entry<T> { data: T; expiresAt: number }
const memory = new Map<string, Entry<unknown>>();
const pending = new Map<string, Promise<{ data: unknown; cached: boolean }>>();
let redis: Redis | undefined;

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, stableValue(record[key])]));
  }
  return value;
}

function redisClient() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) redis ??= new Redis({ url, token, retry: false, signal: () => AbortSignal.timeout(1500) });
  return url && token ? redis : undefined;
}

/** Hash canonical JSON parameters, preserve array order, and share concurrent misses in this process. */
export async function withCache<T>(namespace: string, params: Record<string, unknown>, ttlSeconds: number,
  fetcher: () => Promise<T>): Promise<{ data: T; cached: boolean }> {
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds < 1) throw new Error("Invalid cache TTL.");
  const digest = createHash("sha256").update(JSON.stringify([namespace, stableValue(params)])).digest("hex");
  const key = "hypecheck:v1:" + digest;
  const local = memory.get(key);
  if (local && local.expiresAt > Date.now()) return { data: local.data as T, cached: true };
  memory.delete(key);

  const active = pending.get(key);
  if (active) return { data: (await active).data as T, cached: true };

  async function resolve() {
    const client = redisClient();
    const stored = await client?.get<Entry<T>>(key).catch(() => null);
    if (stored && stored.expiresAt > Date.now()) return { data: stored.data, cached: true };
    if (process.env.ENABLE_LIVE_SCRAPING === "false") throw new LiveScrapingDisabledError();
    const data = await fetcher();
    const entry = { data, expiresAt: Date.now() + ttlSeconds * 1000 };
    if (memory.size >= 128) memory.delete(memory.keys().next().value!);
    memory.set(key, entry);
    await client?.set(key, entry, { ex: ttlSeconds }).catch(() => undefined);
    return { data, cached: false };
  }

  const operation = resolve();
  pending.set(key, operation);
  try {
    return await operation;
  } finally {
    pending.delete(key);
  }
}
