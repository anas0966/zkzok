/**
 * API configuration from the environment (P0-12).
 * @module api
 */
import { loadConfig } from '@zkzok/config';
import { POSTGRES_URL } from '@zkzok/db';
import { z } from 'zod';

/** Comma-separated list of exact origins allowed by CORS; a wildcard is refused. */
const ORIGIN_LIST = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.url({ protocol: /^https?$/ })));

/** Every variable the API reads. */
const API_CONFIG = z.object({
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: POSTGRES_URL,
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  CORS_ORIGINS: ORIGIN_LIST,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  HEALTH_TIMEOUT_MS: z.coerce.number().int().min(50).max(10_000).default(1500),
});

/** Validated API configuration. */
export type ApiConfig = z.infer<typeof API_CONFIG>;

/**
 * Reads and validates the API configuration.
 *
 * @param environment - Usually `process.env`.
 * @returns The configuration with defaults applied.
 * @throws ConfigError naming every missing or invalid variable, without values.
 * @see loadConfig - validation and error format.
 */
export function readApiConfig(
  environment: Readonly<Record<string, string | undefined>>,
): ApiConfig {
  return loadConfig(API_CONFIG, environment);
}
