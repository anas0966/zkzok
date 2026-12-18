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

/** Comma-separated addresses or ranges of the proxies in front of the API (none by default). */
const PROXY_LIST = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean),
  )
  .pipe(z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])));

/** Every variable the API reads. */
const API_CONFIG = z.object({
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: POSTGRES_URL,
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  CORS_ORIGINS: ORIGIN_LIST,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Proxies whose `X-Forwarded-For` is believed for the client address (load balancer). */
  TRUST_PROXY: PROXY_LIST,
  HEALTH_TIMEOUT_MS: z.coerce.number().int().min(50).max(10_000).default(1500),
  /** Public origin of the admin: the only origin trusted by sign-in (ADR-0012). */
  APP_URL: z.url({ protocol: /^https?$/ }).transform((value) => new URL(value).origin),
  /** Signs session cookies and tokens; at least 32 characters, from a secret store. */
  AUTH_SECRET: z.string().min(32),
  /** Refuse passwords found in breaches (haveibeenpwned). Off only in hermetic tests. */
  AUTH_CHECK_LEAKED_PASSWORDS: z.stringbool().default(true),
  /** Root domain of store addresses: `<subdomain>.<STOREFRONT_DOMAIN>` (screen 03). */
  STOREFRONT_DOMAIN: z
    .string()
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)
    .default('zkzok.com'),
  /**
   * A store's storefront address (P3-06a): `{subdomain}` and `{domain}` are filled in. The
   * local Worker answers `http://{subdomain}.localhost:4330`.
   */
  STOREFRONT_URL_TEMPLATE: z
    .string()
    .regex(/^https?:\/\/[^\s]*\{subdomain\}[^\s]*$/u)
    .default('https://{subdomain}.{domain}'),
  /** Outgoing mail server (Mailpit locally). */
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  /**
   * The token the storefront Worker sends to the internal routes (P3-03); at least 32
   * characters, from a secret store. Without it the routes are not served.
   */
  STOREFRONT_API_TOKEN: z.string().min(32).optional(),
  /** `From` of every email. */
  MAIL_FROM: z.string().min(3).default('zkzok <no-reply@zkzok.local>'),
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

/**
 * Builds a store's storefront address from the configured template.
 *
 * @param template - `STOREFRONT_URL_TEMPLATE`.
 * @param domain - `STOREFRONT_DOMAIN`.
 * @returns The address of a store, from its subdomain (no trailing slash).
 */
export function createStorefrontUrlBuilder(
  template: string,
  domain: string,
): (subdomain: string) => string {
  return (subdomain) =>
    template
      .replaceAll('{subdomain}', subdomain)
      .replaceAll('{domain}', domain)
      .replace(/\/$/u, '');
}
