/**
 * Store address rules (screen 03, `<subdomain>.<storefront domain>`). Pure, so the admin
 * checks as the person types with the same rules the server enforces.
 * @module stores
 */

/** Shortest and longest allowed subdomain. */
export const SUBDOMAIN_MIN_LENGTH = 3;
export const SUBDOMAIN_MAX_LENGTH = 40;

/** Names kept for the platform's own hosts, or easy to mistake for them. */
const RESERVED_SUBDOMAINS = new Set([
  'account',
  'accounts',
  'admin',
  'api',
  'app',
  'assets',
  'auth',
  'blog',
  'cdn',
  'checkout',
  'dashboard',
  'dev',
  'docs',
  'ftp',
  'help',
  'login',
  'mail',
  'pay',
  'payments',
  'shop',
  'smtp',
  'staging',
  'static',
  'status',
  'store',
  'stores',
  'support',
  'test',
  'www',
  'zkzok',
]);

/** Why a subdomain cannot be used; the admin translates each as `setup.subdomain.<problem>`. */
export type SubdomainProblem =
  'tooShort' | 'tooLong' | 'invalidCharacters' | 'edgeHyphen' | 'reserved' | 'taken';

/**
 * Normalises what the person typed: trimmed and lower-cased (hostnames are case-insensitive).
 *
 * @param input - The typed address.
 * @returns The normalised subdomain.
 */
export function normalizeSubdomain(input: string): string {
  return input.trim().toLowerCase();
}

/**
 * Finds the first rule a subdomain breaks (availability is checked separately).
 *
 * @param subdomain - A normalised subdomain.
 * @returns The problem, or `null` when it is acceptable.
 * @see normalizeSubdomain - apply first.
 */
export function findSubdomainProblem(subdomain: string): SubdomainProblem | null {
  if (subdomain.length < SUBDOMAIN_MIN_LENGTH) return 'tooShort';
  if (subdomain.length > SUBDOMAIN_MAX_LENGTH) return 'tooLong';
  if (!/^[a-z0-9-]+$/.test(subdomain)) return 'invalidCharacters';
  if (subdomain.startsWith('-') || subdomain.endsWith('-')) return 'edgeHyphen';
  if (RESERVED_SUBDOMAINS.has(subdomain)) return 'reserved';
  return null;
}

/**
 * Suggests a subdomain from the store name: Latin letters and digits, accents removed,
 * other characters as single hyphens. Names with no Latin letters (e.g. Arabic) give an
 * empty suggestion, and the person types one.
 *
 * @param storeName - The store name.
 * @returns A suggestion that passes `findSubdomainProblem`, or an empty string.
 */
export function suggestSubdomain(storeName: string): string {
  const slug = storeName
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')
    .slice(0, SUBDOMAIN_MAX_LENGTH)
    .replace(/-+$/, '');
  return findSubdomainProblem(slug) === null ? slug : '';
}
