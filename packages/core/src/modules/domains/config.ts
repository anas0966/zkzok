/**
 * The domains configuration from the environment (P3-08a, ADR-0026), read by the API (adding
 * and checking domains) and the worker (checking them, and the stores' hosts).
 * @module domains
 */
import { loadConfig } from '@zkzok/config';
import { getDomain } from 'tldts';
import { z } from 'zod';
import {
  createLocalDnsResolver,
  createLocalEmailIdentityProvider,
  createLocalHostnameProvider,
  createSystemDnsResolver,
  type DomainServices,
} from './checks.ts';

/** A comma-separated list, each item trimmed. */
const LIST = z
  .string()
  .default('')
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  );

/** Every domains variable. */
const DOMAINS_ENV = z
  .object({
    NODE_ENV: z.string().default('development'),
    /** Root domain of store addresses (as in the API's configuration). */
    STOREFRONT_DOMAIN: z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/u)
      .default('zkzok.com'),
    /** A store's address: `{subdomain}` and `{domain}` are filled in. */
    STOREFRONT_URL_TEMPLATE: z
      .string()
      .regex(/^https?:\/\/[^\s]*\{subdomain\}[^\s]*$/u)
      .default('https://{subdomain}.{domain}'),
    /** The admin's address: its domain is the platform's too. */
    APP_URL: z.url({ protocol: /^https?$/u }).optional(),
    /** `system` asks DNS; `local` answers `*.localhost` itself (development and tests only). */
    DOMAIN_DNS: z.enum(['system', 'local']).default('system'),
    /** DNS servers to ask, comma-separated (the system's when empty). */
    DOMAIN_DNS_SERVERS: LIST.pipe(z.array(z.ipv4().or(z.ipv6()))),
    /** What names under a merchant's domain point to; `shops.<STOREFRONT_DOMAIN>` by default. */
    STOREFRONT_CNAME_TARGET: z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/u)
      .optional(),
    /** The addresses apex domains point to, comma-separated. */
    STOREFRONT_A_RECORDS: LIST.pipe(z.array(z.ipv4())),
    /** The host stores' SPF records include (P4-02c); `mail.<STOREFRONT_DOMAIN>` by default. */
    SENDER_SPF_INCLUDE: z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/u)
      .optional(),
    /** Where the local provider's DKIM CNAME points; `dkim.<STOREFRONT_DOMAIN>` by default. */
    SENDER_DKIM_TARGET: z
      .string()
      .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/u)
      .optional(),
  })
  .refine((config) => config.NODE_ENV !== 'production' || config.DOMAIN_DNS === 'system', {
    path: ['DOMAIN_DNS'],
    error: 'local DNS answers are for development only',
  });

/** What the domains service needs besides the database, and a store's address. */
export type DomainsConfig = DomainServices & {
  /** A store's storefront address from its subdomain (no trailing slash). */
  readonly buildStorefrontUrl: (subdomain: string) => string;
};

/**
 * Reads the domains configuration and builds its services: DNS (the system's, or local in
 * development), the SSL provider (local until Cloudflare is linked), the routing targets, the
 * platform's own domains and a store's free address.
 *
 * @param environment - Usually `process.env`.
 * @returns The configuration.
 * @throws ConfigError naming every invalid variable, without values.
 * @see loadConfig - validation and error format.
 */
export function readDomainsConfig(
  environment: Readonly<Record<string, string | undefined>>,
): DomainsConfig {
  const config = loadConfig(DOMAINS_ENV, environment);
  const buildStorefrontUrl = (subdomain: string) =>
    config.STOREFRONT_URL_TEMPLATE.replaceAll('{subdomain}', subdomain)
      .replaceAll('{domain}', config.STOREFRONT_DOMAIN)
      .replace(/\/$/u, '');
  const local = config.DOMAIN_DNS === 'local';
  return {
    dns: local ? createLocalDnsResolver() : createSystemDnsResolver(config.DOMAIN_DNS_SERVERS),
    ssl: createLocalHostnameProvider(),
    email: createLocalEmailIdentityProvider(
      config.SENDER_DKIM_TARGET ?? `dkim.${config.STOREFRONT_DOMAIN}`,
    ),
    senderDns: { spfInclude: config.SENDER_SPF_INCLUDE ?? `mail.${config.STOREFRONT_DOMAIN}` },
    routing: {
      cnameTarget: config.STOREFRONT_CNAME_TARGET ?? `shops.${config.STOREFRONT_DOMAIN}`,
      aRecords: config.STOREFRONT_A_RECORDS,
    },
    // The admin's registered domain (`zkzok.com` for `app.zkzok.com`); `localhost` has none.
    platformDomains: [
      config.STOREFRONT_DOMAIN,
      ...[config.APP_URL ? getDomain(new URL(config.APP_URL).hostname) : null].filter(
        (domain): domain is string => domain !== null,
      ),
    ],
    allowLocal: local,
    buildFreeHost: (subdomain) => new URL(buildStorefrontUrl(subdomain)).hostname,
    buildStorefrontUrl,
  };
}
