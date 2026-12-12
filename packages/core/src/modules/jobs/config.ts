/**
 * Temporal configuration from the environment (P2-09, ADR-0019), read by the API (to start
 * workflows) and the worker (to run them).
 * @module jobs
 */
import { loadConfig } from '@zkzok/config';
import { z } from 'zod';
import type { TemporalConfig } from './starter.ts';

/** Every Temporal variable; the defaults match the development server in compose.yaml. */
const TEMPORAL_ENV = z.object({
  /** `host:port` of Temporal's gRPC endpoint. */
  TEMPORAL_ADDRESS: z
    .string()
    .regex(/^[a-z0-9.-]+:\d{1,5}$/iu)
    .default('127.0.0.1:7233'),
  TEMPORAL_NAMESPACE: z.string().min(1).default('default'),
  TEMPORAL_TASK_QUEUE: z.string().min(1).default('zkzok-main'),
});

/**
 * Reads and validates the Temporal configuration.
 *
 * @param environment - Usually `process.env`.
 * @returns Address, namespace and task queue.
 * @throws ConfigError naming every invalid variable, without values.
 * @see loadConfig - validation and error format.
 */
export function readTemporalConfig(
  environment: Readonly<Record<string, string | undefined>>,
): TemporalConfig {
  const config = loadConfig(TEMPORAL_ENV, environment);
  return {
    address: config.TEMPORAL_ADDRESS,
    namespace: config.TEMPORAL_NAMESPACE,
    taskQueue: config.TEMPORAL_TASK_QUEUE,
  };
}
