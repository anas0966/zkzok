/**
 * What a store's domain may be and which DNS records connect it (P3-08a, ADR-0026). Pure
 * rules: the service checks the registry and the records themselves.
 * @module domains
 */
import { domainToASCII } from 'node:url';
import { getDomain, parse } from 'tldts';
import { ServiceError } from '../../errors.ts';

/** The limits of domains. */
export const DOMAIN_LIMITS = {
  /** Domains a store may have, besides its free address. */
  perStore: 10,
  /** A DNS name's longest form. */
  hostLength: 253,
  /** Days the worker keeps checking a pending domain. */
  checkDays: 7,
} as const;

/** Why a domain is refused, or why a domain action is. */
export type DomainErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ARCHIVED'
  | 'DOMAIN_TAKEN'
  | 'LIMIT_REACHED'
  | 'NOT_ACTIVE';

/** A refused domain action; `field` names what is wrong (`hostname`). */
export class DomainError extends ServiceError<DomainErrorCode> {
  /**
   * Records the refusal.
   *
   * @param code - Why.
   * @param field - The input at fault, if any.
   */
  constructor(code: DomainErrorCode, field?: string) {
    super(code, field);
    this.name = 'DomainError';
  }
}

/** Why a typed domain cannot be a store's. */
export type DomainHostProblem = 'invalid' | 'suffix' | 'platform';

/** Names used for testing and local networks, never a merchant's real domain. */
const LOCAL_SUFFIXES = ['localhost', 'test', 'local', 'invalid', 'example', 'internal'];

/** A DNS label: letters, digits and inner hyphens (punycode for the rest). */
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/u;

/**
 * Normalizes a domain as a merchant types it: no scheme, path or trailing dot, lower case,
 * international names as punycode. Then checks it may be a store's: a real name with at least
 * one label under a public suffix, not an address, not the platform's own domains.
 *
 * Unlike `normalizeRequestHost` in the storefront (any request host, looked up as is), this
 * refuses what a merchant may not claim.
 *
 * @param input - What the merchant typed (`https://Shop.Example.jo/`).
 * @param options - The platform's domains (`STOREFRONT_DOMAIN`…), and whether local names
 *   (`*.localhost`) are accepted, in development and tests only.
 * @param options.platformDomains - Domains no store may claim, nor anything under them.
 * @param options.allowLocal - Whether `*.localhost` and such are accepted.
 * @returns The domain, or why not.
 */
export function normalizeDomainHost(
  input: string,
  options: { readonly platformDomains: readonly string[]; readonly allowLocal: boolean },
): { readonly hostname: string } | { readonly problem: DomainHostProblem } {
  const typed = input
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//u, '')
    .replace(/[/?#].*$/u, '')
    .replace(/\.$/u, '');
  const hostname = domainToASCII(typed);
  const labels = hostname.split('.');
  if (
    hostname === '' ||
    hostname.length > DOMAIN_LIMITS.hostLength ||
    labels.length < 2 ||
    !labels.every((label) => LABEL.test(label)) ||
    parse(hostname).isIp === true
  ) {
    return { problem: 'invalid' };
  }
  const suffix = labels.at(-1) ?? '';
  if (LOCAL_SUFFIXES.includes(suffix) && !options.allowLocal) return { problem: 'invalid' };
  if (getDomain(hostname) === null) return { problem: 'suffix' };
  const isPlatform = options.platformDomains.some(
    (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
  );
  return isPlatform ? { problem: 'platform' } : { hostname };
}

/**
 * Tells whether a domain is registered itself (`example.com.jo`) rather than a name under one
 * (`shop.example.com.jo`): the first needs A records, the second a CNAME.
 *
 * @param hostname - A normalized domain.
 * @returns Whether it is an apex domain.
 */
export function isApexDomain(hostname: string): boolean {
  return getDomain(hostname) === hostname;
}

/** Where stores' domains point (the storefront's DNS targets). */
export interface DomainRouting {
  /** What names under a domain point to (`shops.zkzok.com`). */
  readonly cnameTarget: string;
  /** What apex domains point to. */
  readonly aRecords: readonly string[];
}

/** A DNS record the merchant adds at their provider. */
export interface DomainRecord {
  readonly purpose: 'ownership' | 'routing';
  readonly type: 'TXT' | 'A' | 'CNAME';
  /** The full name (`_zkzok-verify.shop.example.jo`). */
  readonly name: string;
  /** The name relative to the registered domain, as DNS panels ask for it (`@`, `www`). */
  readonly label: string;
  readonly value: string;
}

/** The ownership record's name, under the domain. */
const VERIFY_LABEL = '_zkzok-verify';

/**
 * Describes the records that connect a domain: a TXT record proving it is the merchant's,
 * then A records (apex) or a CNAME (a name under a domain) sending its visitors to the
 * storefront.
 *
 * @param hostname - The domain.
 * @param token - Its verification token.
 * @param routing - The storefront's targets.
 * @returns The records, ownership first.
 */
export function describeDomainRecords(
  hostname: string,
  token: string,
  routing: DomainRouting,
): DomainRecord[] {
  const apex = getDomain(hostname) ?? hostname;
  const readLabel = (name: string) =>
    name === apex ? '@' : name.slice(0, name.length - apex.length - 1);
  const verifyName = `${VERIFY_LABEL}.${hostname}`;
  const ownership: DomainRecord = {
    purpose: 'ownership',
    type: 'TXT',
    name: verifyName,
    label: readLabel(verifyName),
    value: `zkzok-verify=${token}`,
  };
  const routes: DomainRecord[] = isApexDomain(hostname)
    ? routing.aRecords.map((address) => ({
        purpose: 'routing',
        type: 'A',
        name: hostname,
        label: '@',
        value: address,
      }))
    : [
        {
          purpose: 'routing',
          type: 'CNAME',
          name: hostname,
          label: readLabel(hostname),
          value: routing.cnameTarget,
        },
      ];
  return [ownership, ...routes];
}
