import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

import type { WalletProvider } from "@/types/pass";

// Upstash's Vercel integration uses either prefix.
const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
const token =
  process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;

// Local development does not require Redis.
const redis = url && token ? new Redis({ url, token }) : null;

const ratelimit = redis
  ? new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(5, "1 m"),
      prefix: "passlet:create",
      analytics: true,
    })
  : null;

export async function checkRateLimit(identifier: string): Promise<boolean> {
  if (!ratelimit) {
    return true;
  }
  const { success } = await ratelimit.limit(identifier);
  return success;
}

const TOTAL_KEY = "passlet:total";
const PROVIDERS_KEY = "passlet:providers";
const DESIGNS_KEY = "passlet:designs";

export interface PassCreatedMetadata {
  color: string;
  pattern: string;
  provider: WalletProvider;
}

/**
 * Usage counters in Upstash (no member PII is stored):
 * GET passlet:total; HGETALL passlet:providers; HGETALL passlet:designs.
 */
export async function recordPassCreated({
  color,
  pattern,
  provider,
}: PassCreatedMetadata): Promise<void> {
  if (!redis) {
    return;
  }
  try {
    await Promise.all([
      redis.incr(TOTAL_KEY),
      redis.hincrby(PROVIDERS_KEY, provider, 1),
      redis.hincrby(DESIGNS_KEY, `${color}-${pattern}`, 1),
    ]);
  } catch {
    // Swallow — usage metrics must never break pass creation.
  }
}
