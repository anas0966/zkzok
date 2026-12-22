// The store's domains in memory for the admin's jsdom tests (P3-08b): the free address, the
// primary host and the own domains; adding one refuses `taken.example.com` and `com.jo` as
// the platform does, and a check connects a domain whose records the test published.
import { buildGraphqlRefusal, buildGraphqlReply } from './fake-catalog.ts';

/** A record as the API answers it. */
interface FakeRecord {
  purpose: string;
  type: string;
  name: string;
  label: string;
  value: string;
  state: string;
}

/** A domain as the API answers it. */
export interface FakeDomain {
  id: string;
  hostname: string;
  status: 'pending' | 'active';
  primary: boolean;
  sslStatus: string;
  checkedAt: string | null;
  createdAt: string;
  records: FakeRecord[];
}

/** Sender email authentication as the API answers it (P4-02c). */
export interface FakeSender {
  domain: string;
  address: string;
  status: 'pending' | 'verified';
  checkedAt: string | null;
  records: FakeRecord[];
}

/** The fake domains of the store the screens open. */
export const fakeDomains: {
  freeHost: string;
  primaryHost: string;
  domains: FakeDomain[];
  /** Domains whose records "DNS" has; a check connects them. */
  published: Set<string>;
  removed: string[];
  sender: FakeSender | null;
} = { freeHost: '', primaryHost: '', domains: [], published: new Set(), removed: [], sender: null };

/**
 * A sender domain as the API answers it: its SPF found, its DKIM and DMARC missing.
 *
 * @param domain - The sender domain.
 * @returns The sender domain.
 */
export function createFakeSender(domain: string): FakeSender {
  return {
    domain,
    address: `hello@${domain}`,
    status: 'pending',
    checkedAt: '2026-12-22T10:00:00.000Z',
    records: [
      {
        purpose: 'spf',
        type: 'TXT',
        name: domain,
        label: '@',
        value: 'v=spf1 include:mail.zkzok.com ~all',
        state: 'found',
      },
      {
        purpose: 'dkim',
        type: 'CNAME',
        name: `pf._domainkey.${domain}`,
        label: 'pf._domainkey',
        value: 'dkim.zkzok.com',
        state: 'missing',
      },
      {
        purpose: 'dmarc',
        type: 'TXT',
        name: `_dmarc.${domain}`,
        label: '_dmarc',
        value: 'v=DMARC1; p=none',
        state: 'missing',
      },
    ],
  };
}

/**
 * Puts the store back to its free address alone.
 */
export function resetFakeDomains(): void {
  Object.assign(fakeDomains, {
    freeHost: 'odeh-home.zkzok.com',
    primaryHost: 'odeh-home.zkzok.com',
    domains: [],
    published: new Set(),
    removed: [],
    sender: null,
  });
}

/**
 * A domain as the API answers it: connecting, its records missing, unless active.
 *
 * @param hostname - The domain.
 * @param status - Connecting or active.
 * @returns The domain.
 */
export function createFakeDomain(hostname: string, status: 'pending' | 'active'): FakeDomain {
  const state = status === 'active' ? 'found' : 'missing';
  return {
    id: `domain-${hostname}`,
    hostname,
    status,
    primary: false,
    sslStatus: status === 'active' ? 'active' : 'none',
    checkedAt: '2026-12-20T10:00:00.000Z',
    createdAt: '2026-12-20T10:00:00.000Z',
    records: [
      {
        purpose: 'ownership',
        type: 'TXT',
        name: `_zkzok-verify.${hostname}`,
        label: `_zkzok-verify.${hostname.split('.')[0] ?? ''}`,
        value: 'zkzok-verify=abc123',
        state,
      },
      {
        purpose: 'routing',
        type: 'CNAME',
        name: hostname,
        label: hostname.split('.')[0] ?? '',
        value: 'shops.zkzok.com',
        state,
      },
    ],
  };
}

/**
 * Reads the domains as the list query answers them.
 *
 * @returns The list.
 */
function readFakeDomainList() {
  return {
    freeHost: fakeDomains.freeHost,
    primaryHost: fakeDomains.primaryHost,
    domains: fakeDomains.domains.map((domain) => ({
      ...domain,
      primary: domain.hostname === fakeDomains.primaryHost,
    })),
    sender: fakeDomains.sender,
  };
}

/**
 * Answers the domains operations against the fake domains.
 *
 * @param query - The operation.
 * @param variables - Its variables.
 * @returns The response, or `null` for another operation.
 */
export function answerDomainGraphql(
  query: string,
  variables: Record<string, unknown>,
): Response | null {
  const reply = buildGraphqlReply;
  const find = () => fakeDomains.domains.find((domain) => domain.id === variables['id']);
  if (query.includes('query StoreDomains')) return reply({ storeDomains: readFakeDomainList() });
  if (query.includes('mutation AddStoreDomain')) {
    const hostname = String(variables['hostname']).trim().toLowerCase();
    if (hostname === 'com.jo') return buildGraphqlRefusal('VALIDATION', 'hostname.suffix');
    if (hostname === 'taken.example.com') return buildGraphqlRefusal('DOMAIN_TAKEN');
    const domain = createFakeDomain(hostname, 'pending');
    fakeDomains.domains.push(domain);
    return reply({ addStoreDomain: domain });
  }
  if (query.includes('mutation VerifyStoreDomain')) {
    const domain = find();
    if (!domain) return buildGraphqlRefusal('NOT_FOUND');
    if (fakeDomains.published.has(domain.hostname)) {
      Object.assign(domain, createFakeDomain(domain.hostname, 'active'));
    }
    return reply({ verifyStoreDomain: domain });
  }
  if (query.includes('mutation VerifyStoreSenderDomain')) {
    const sender = fakeDomains.sender;
    if (!sender) return buildGraphqlRefusal('NOT_FOUND');
    if (fakeDomains.published.has(sender.domain)) {
      sender.status = 'verified';
      for (const record of sender.records) record.state = 'found';
    }
    return reply({ verifyStoreSenderDomain: sender });
  }
  if (query.includes('mutation SetPrimaryStoreDomain')) {
    fakeDomains.primaryHost = find()?.hostname ?? fakeDomains.freeHost;
    return reply({ setPrimaryStoreDomain: { primaryHost: fakeDomains.primaryHost } });
  }
  if (query.includes('mutation RemoveStoreDomain')) {
    const domain = find();
    fakeDomains.domains = fakeDomains.domains.filter((entry) => entry !== domain);
    if (domain) fakeDomains.removed.push(domain.hostname);
    if (domain?.hostname === fakeDomains.primaryHost)
      fakeDomains.primaryHost = fakeDomains.freeHost;
    return reply({ removeStoreDomain: true });
  }
  return null;
}
