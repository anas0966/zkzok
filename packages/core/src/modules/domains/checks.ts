/**
 * How a domain's records and certificate are checked (P3-08a, ADR-0026): DNS behind
 * `DnsResolver` (the system's, or a local one answering `*.localhost` in development and
 * tests), and certificates behind `CustomHostnameProvider` (a local one now; Cloudflare for
 * SaaS once the account is linked).
 * @module domains
 */
import { Resolver } from 'node:dns/promises';
import type { DomainRecord, DomainRouting } from './rules.ts';
import {
  isSenderTextAccepted,
  type DkimRecord,
  type SenderDnsTargets,
  type SenderRecord,
} from './sender-rules.ts';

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
  /**
   * Checks one sender email record (P4-02c): SPF and DMARC by what their TXT answers allow
   * (`isSenderTextAccepted`), DKIM's CNAME by its target.
   *
   * @param record - The record expected.
   * @param targets - The platform's sending hosts.
   * @returns Whether it is there.
   */
  checkSenderRecord(record: SenderRecord, targets: SenderDnsTargets): Promise<RecordState>;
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
  /**
   * Asks for a CNAME and compares its target, without following it.
   *
   * @param name - The name.
   * @param target - The target expected.
   * @returns Whether it points there.
   */
  const checkCname = async (name: string, target: string): Promise<RecordState> => {
    const names = await requestAnswers(() => resolver.resolveCname(name));
    return names.some((found) => readDnsName(found) === readDnsName(target)) ? 'found' : 'missing';
  };
  return {
    async checkSenderRecord(record, targets) {
      if (record.type === 'CNAME') return checkCname(record.name, record.value);
      const texts = await requestAnswers(() => resolver.resolveTxt(record.name));
      return texts.some((chunks) => isSenderTextAccepted(record, chunks.join(''), targets))
        ? 'found'
        : 'missing';
    },
    async checkRecord(record) {
      if (record.type === 'TXT') {
        const texts = await requestAnswers(() => resolver.resolveTxt(record.name));
        return texts.some((chunks) => chunks.join('') === record.value) ? 'found' : 'missing';
      }
      if (record.type === 'CNAME') return checkCname(record.name, record.value);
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
    checkSenderRecord: (record) =>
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

/** Where a sender domain stands at the email provider. */
export type EmailIdentityState = 'pending' | 'verified' | 'failed';

/**
 * The email identity provider (P4-02c): registers a store's sender domain and gives its DKIM
 * records, then confirms it. Amazon SES at launch; local until then.
 */
export interface EmailIdentityProvider {
  /**
   * Registers a sender domain (again: the same records).
   *
   * @param domain - The domain.
   * @returns Its id at the provider and the DKIM records to add.
   */
  register(domain: string): Promise<{ id: string; dkim: DkimRecord[] }>;
  /**
   * Reads a registered domain's state.
   *
   * @param id - Its id at the provider.
   * @returns The state.
   */
  readState(id: string): Promise<EmailIdentityState>;
  /**
   * Removes a domain; removing one already gone succeeds.
   *
   * @param id - Its id at the provider.
   */
  remove(id: string): Promise<void>;
}

/**
 * Builds the local email identity provider: one DKIM CNAME to the platform's target, and a
 * domain confirmed at once. SES takes its place when the account is linked.
 *
 * @param dkimTarget - Where the DKIM CNAME points (`SENDER_DKIM_TARGET`).
 * @returns The provider.
 */
export function createLocalEmailIdentityProvider(dkimTarget: string): EmailIdentityProvider {
  return {
    register: (domain) =>
      Promise.resolve({
        id: `local:${domain}`,
        dkim: [{ label: 'pf._domainkey', value: dkimTarget }],
      }),
    readState: () => Promise.resolve('verified'),
    remove: () => Promise.resolve(),
  };
}

/** The domains service's services, besides the database: what the API and worker configure. */
export interface DomainServices {
  readonly dns: DnsResolver;
  readonly ssl: CustomHostnameProvider;
  /** Sender email domains (P4-02c). */
  readonly email: EmailIdentityProvider;
  /** The platform's sending hosts, for SPF. */
  readonly senderDns: SenderDnsTargets;
  readonly routing: DomainRouting;
  /** Domains no store may claim (`STOREFRONT_DOMAIN`, the admin's). */
  readonly platformDomains: readonly string[];
  /** Whether `*.localhost` domains are accepted: development and tests only. */
  readonly allowLocal: boolean;
  /** A store's free address host, from its subdomain (`STOREFRONT_URL_TEMPLATE`). */
  readonly buildFreeHost: (subdomain: string) => string;
}
