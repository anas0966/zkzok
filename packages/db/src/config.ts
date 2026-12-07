/**
 * Database configuration from the environment.
 * @module db
 */
import { loadConfig } from '@zkzok/config';
import { z } from 'zod';

/** A `postgres://` or `postgresql://` URL; apps reuse it in their own config schema. */
export const POSTGRES_URL = z.url({ protocol: /^postgres(ql)?$/ });

/** The database variables: the app role's URL and the owner's (migrations only). */
const DATABASE_CONFIG = z.object({
  DATABASE_URL: POSTGRES_URL,
  DATABASE_OWNER_URL: POSTGRES_URL,
});

/** Validated database configuration. */
export type DatabaseConfig = z.infer<typeof DATABASE_CONFIG>;

/**
 * Reads and validates the database URLs.
 *
 * @param environment - Usually `process.env`.
 * @returns The URLs.
 * @throws ConfigError naming the missing or invalid variables.
 * @see loadConfig - validation and error format.
 */
export function readDatabaseConfig(
  environment: Readonly<Record<string, string | undefined>>,
): DatabaseConfig {
  return loadConfig(DATABASE_CONFIG, environment);
}
