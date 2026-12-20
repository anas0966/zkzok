/**
 * How a domain's records and certificate are checked (P3-08a, ADR-0026): DNS behind
 * `DnsResolver` (the system's, or a local one answering `*.localhost` in development and
 * tests), and certificates behind `CustomHostnameProvider` (a local one now; Cloudflare for
 * SaaS once the account is linked).
 * @module domains
 */
import { Resolver } from 'node:dns/promises';
import type { DomainRecord, DomainRouting } from './rules.ts';

/** What a DNS lookup found for a record. */
export type RecordState = 'found' | 'missing';

/** Checks DNS records. */
export interface DnsResolver {
  /**
   * Checks one record: its name answers with its value.
   *
   * @param record - The record expected.
   * @returns Whether it is there.
   */
  checkRecord(record: DomainRecord): Promise<RecordState>;
}

/**
 * Reads a DNS name for comparison: lower case, no trailing dot.
 *
 * @param name - A name from DNS or from the records.
 * @returns The name.
 */
function readDnsName(name: string): string {
  return name.toLowerCase().replace(/\.$/u, '');
}

/**
 * Builds the resolver that asks DNS: each lookup has a short timeout; a missing name or an
 * error counts as missing (checked again later). A CNAME is compared without following it,
 * and A records must all be the storefront's.
 *
 * @param servers - DNS servers to ask (`DOMAIN_DNS_SERVERS`), or the system's.
 * @returns The resolver.
 */
export function createSystemDnsResolver(servers: readonly string[] = []): DnsResolver {
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  if (servers.length > 0) resolver.setServers([...servers]);
  /**
   * Asks DNS, reading an error as no answer.
   *
   * @param ask - The lookup.
   * @returns The answer, or nothing.
   */
  const requestAnswers = async <T>(ask: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await ask();
    } catch {
      return [];
    }
  };
  return {
    async checkRecord(record) {
      if (record.type === 'TXT') {
        const texts = await requestAnswers(() => resolver.resolveTxt(record.name));
        return texts.some((chunks) => chunks.join('') === record.value) ? 'found' : 'missing';
      }
      if (record.type === 'CNAME') {
        const names = await requestAnswers(() => resolver.resolveCname(record.name));
        return names.some((name) => readDnsName(name) === readDnsName(record.value))
          ? 'found'
          : 'missing';
      }
      const addresses = await requestAnswers(() => resolver.resolve4(record.name));
      return addresses.includes(record.value) ? 'found' : 'missing';
    },
  };
}

/**
 * Builds the resolver of development and tests: records under `.localhost` are there, others
 * are not. Refused in production by the API's configuration.
 *
 * @returns The resolver.
 */
export function createLocalDnsResolver(): DnsResolver {
  return {
    checkRecord: (record) =>
      Promise.resolve(record.name.endsWith('.localhost') ? 'found' : 'missing'),
  };
}

/** Where a certificate stands at the provider. */
export type CertificateState = 'pending' | 'active' | 'failed';

/** The SSL provider: registers a domain, reports its certificate, and removes it. */
export interface CustomHostnameProvider {
  /**
   * Registers a domain whose ownership and routing are proven.
   *
   * @param hostname - The domain.
   * @returns Its id at the provider and its certificate's state.
   */
  register(hostname: string): Promise<{ id: string; state: CertificateState }>;
  /**
   * Reads a registered domain's certificate.
   *
   * @param id - Its id at the provider.
   * @returns The state.
   */
  readState(id: string): Promise<CertificateState>;
  /**
   * Removes a domain; removing one already gone succeeds.
   *
   * @param id - Its id at the provider.
   */
  remove(id: string): Promise<void>;
}

/**
 * Builds the local provider: a certificate is issued at once (the local storefront speaks
 * plain HTTP). The Cloudflare for SaaS provider takes its place when the account is linked.
 *
 * @returns The provider.
 */
export function createLocalHostnameProvider(): CustomHostnameProvider {
  return {
    register: (hostname) => Promise.resolve({ id: `local:${hostname}`, state: 'active' }),
    readState: () => Promise.resolve('active'),
    remove: () => Promise.resolve(),
  };
}

/** The domains service's services, besides the database: what the API and worker configure. */
export interface DomainServices {
  readonly dns: DnsResolver;
  readonly ssl: CustomHostnameProvider;
  readonly routing: DomainRouting;
  /** Domains no store may claim (`STOREFRONT_DOMAIN`, the admin's). */
  readonly platformDomains: readonly string[];
  /** Whether `*.localhost` domains are accepted: development and tests only. */
  readonly allowLocal: boolean;
  /** A store's free address host, from its subdomain (`STOREFRONT_URL_TEMPLATE`). */
  readonly buildFreeHost: (subdomain: string) => string;
}
