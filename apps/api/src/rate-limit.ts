/**
 * Rate limits counted in Valkey, so every API instance shares them (ADR-0012, P1-02).
 * @module api
 */
import type { Valkey } from 'iovalkey';
import { ensureValkeyConnected } from './valkey.ts';

/** A limit: at most `max` requests per `window` seconds. */
export interface RateLimitRule {
  readonly window: number;
  readonly max: number;
}

/** Whether a request may go ahead, and when to retry if not. */
export interface RateLimitDecision {
  readonly allowed: boolean;
  /** Seconds until the window frees up; `null` when allowed. */
  readonly retryAfter: number | null;
}

/** Prefix of every rate-limit key in Valkey. */
const KEY_PREFIX = 'ratelimit:';

/**
 * Counts and decides in one atomic step (fixed window): the first request of a window sets
 * its expiry, and a request over `max` gets the window's remaining seconds.
 */
const CONSUME_SCRIPT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
if count > tonumber(ARGV[2]) then
  local ttl = redis.call('TTL', KEYS[1])
  if ttl < 0 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
    ttl = tonumber(ARGV[1])
  end
  return ttl
end
return -1
`;

/**
 * Records one request against `key` and decides whether it is allowed. Atomic, so
 * simultaneous requests cannot all slip past a stale count.
 *
 * @param client - The Valkey client.
 * @param key - What is limited, e.g. an address and a path.
 * @param rule - Window in seconds and the most requests in it.
 * @returns The decision.
 * @throws Error when Valkey is unreachable (callers refuse the request: fail closed).
 * @see createValkeyRateLimitStorage - the same counter for Better Auth.
 */
export async function consumeRateLimit(
  client: Valkey,
  key: string,
  rule: RateLimitRule,
): Promise<RateLimitDecision> {
  await ensureValkeyConnected(client);
  const ttl = Number(
    await client.eval(CONSUME_SCRIPT, 1, `${KEY_PREFIX}${key}`, rule.window, rule.max),
  );
  return ttl < 0 ? { allowed: true, retryAfter: null } : { allowed: false, retryAfter: ttl };
}

/** The storage shape Better Auth's `rateLimit.customStorage` expects. */
export interface RateLimitStorage {
  consume(key: string, rule: RateLimitRule): Promise<RateLimitDecision>;
}

/**
 * Adapts the Valkey counter to Better Auth's rate-limit storage.
 *
 * @param client - The Valkey client.
 * @returns The storage.
 * @see consumeRateLimit - the counter.
 */
export function createValkeyRateLimitStorage(client: Valkey): RateLimitStorage {
  return { consume: (key, rule) => consumeRateLimit(client, `auth:${key}`, rule) };
}
