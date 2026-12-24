/**
 * What the checkout's and the shopper's account routes share (P4-08c): a service without its
 * dependencies, the request's shape, reading a request part, and a limit of a route's own.
 * @module api
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { RateLimitDecision, RateLimitRule } from './rate-limit.ts';

/** Drops the first argument (the dependencies) of a service. */
export type WithoutDependencies<F> = F extends (dependencies: never, ...rest: infer A) => infer R
  ? (...args: A) => R
  : never;

/** A request's path parameters. */
export interface CheckoutRequest {
  Params: { storeId: string; variantId?: string };
  Querystring: Record<string, string | undefined>;
}

/**
 * Reads a request part or answers 400 naming the first field at fault.
 *
 * @param schema - The part's schema.
 * @param value - The part.
 * @param reply - The reply, for the refusal.
 * @returns The parsed part, or `null` once refused.
 */
export async function readCheckoutInput<T extends z.ZodType>(
  schema: T,
  value: unknown,
  reply: FastifyReply,
): Promise<z.output<T> | null> {
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  const field = String(parsed.error.issues[0]?.path[0] ?? 'body');
  await reply.code(400).send({ error: { code: 'validation', field } });
  return null;
}

/**
 * Counts a request against a stricter limit of its own, answering 429 when it is spent.
 *
 * @param request - The request (its store and shopper address).
 * @param reply - The reply, for the refusal.
 * @param consume - The limiter.
 * @param name - The limit's name.
 * @param rule - The limit.
 * @returns Whether the request may go on.
 */
export async function checkCheckoutLimit(
  request: FastifyRequest<CheckoutRequest>,
  reply: FastifyReply,
  consume: (key: string, rule: RateLimitRule) => Promise<RateLimitDecision>,
  name: string,
  rule: RateLimitRule,
): Promise<boolean> {
  const address = request.headers['x-client-address'];
  const decision = await consume(
    `${name}:${request.params.storeId}:${typeof address === 'string' ? address.slice(0, 64) : 'unknown'}`,
    rule,
  );
  if (decision.allowed) return true;
  await reply
    .code(429)
    .header('retry-after', String(decision.retryAfter ?? rule.window))
    .send({ error: { code: 'rate_limited' } });
  return false;
}
