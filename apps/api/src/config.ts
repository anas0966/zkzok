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
  /**
   * Public origin of the platform admin (ADR-0029), e.g. `https://ops.zkzok.com`: trusted by
   * sign-in and served `/platform/graphql`. Without it the platform admin is not served.
   */
  PLATFORM_URL: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value).origin)
    .optional(),
  /** The passkeys' relying party: the parent domain both admins share (ADR-0029). */
  PASSKEY_RP_ID: z
    .string()
    .regex(/^[a-z0-9.-]+$/)
    .optional(),
  /** Signs session cookies and tokens; at least 32 characters, from a secret store. */
  AUTH_SECRET: z.string().min(32),
  /** Refuse passwords found in breaches (haveibeenpwned). Off only in hermetic tests. */
  AUTH_CHECK_LEAKED_PASSWORDS: z.stringbool().default(true),
  /** Root domain of store addresses: `<subdomain>.<STOREFRONT_DOMAIN>` (screen 03). */
  STOREFRONT_DOMAIN: z
    .string()
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/)
    .default('zkzok.com'),
  /** Outgoing mail server (Mailpit locally). */
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  /**
   * The token the storefront Worker sends to the internal routes (P3-03); at least 32
   * characters, from a secret store. Without it the routes are not served.
   */
  STOREFRONT_API_TOKEN: z.string().min(32).optional(),
  /**
   * Serve the identity provider's simulator page (P5-03b). Never in production: whoever has a
   * check's link decides its result.
   */
  IDENTITY_SIMULATOR: z.stringbool().default(false),
  /**
   * Serve the payment simulator and let the payment apps use it (P5-05, ADR-0030). Never in
   * production: it plays the providers until their adapters and keys arrive.
   */
  PAYMENT_SIMULATOR: z.stringbool().default(false),
  /**
   * The platform's own Stripe key for subscriptions (P5-12, ADR-0035), apart from the stores'
   * Stripe apps. With it Stripe saves and charges the merchants' cards; without it the
   * simulator does while PAYMENT_SIMULATOR is on.
   */
  STRIPE_BILLING_SECRET_KEY: z
    .string()
    .regex(/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/u)
    .optional(),
  /** The signing secret of Stripe's billing webhook endpoint (`/billing/v1/webhooks/stripe`). */
  STRIPE_BILLING_WEBHOOK_SECRET: z.string().startsWith('whsec_').optional(),
  /**
   * Let the shipping apps use the in-process carrier simulator (P5-08). Never in production:
   * it plays Aramex, SMSA and DHL until their adapters arrive (P5-09).
   */
  SHIPPING_SIMULATOR: z.stringbool().default(false),
  /** The carrier simulator's pages (labels, tracking) as browsers reach them. */
  SHIPPING_SIMULATOR_URL: z
    .url({ protocol: /^https?$/ })
    .default('http://127.0.0.1:3000/shipping-simulator'),
  /** The payment simulator as browsers reach it (its card fields and pages). */
  PAYMENT_SIMULATOR_URL: z
    .url({ protocol: /^https?$/ })
    .default('http://127.0.0.1:3000/payment-simulator'),
  /**
   * The API's public origin as the payment providers reach it (P5-06): each store's webhook
   * address, registered at the provider when the merchant connects an app.
   */
  PAYMENT_WEBHOOK_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value).origin)
    .default('http://127.0.0.1:3000'),
  /** `From` of every email. */
  MAIL_FROM: z.string().min(3).default('zkzok <no-reply@zkzok.local>'),
  /** The platform site (P5-13): where its sales forms send visitors back to. */
  SITE_URL: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value).origin)
    .default('http://127.0.0.1:4350'),
  /** The sales team's address, for the site's sales requests (P5-13). */
  SALES_EMAIL: z.email().default('sales@zkzok.local'),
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
