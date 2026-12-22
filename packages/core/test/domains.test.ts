// A store's own domains against the real test database (docs/tasks/P3-08a-domains-platform.md,
// ADR-0026): what a merchant may type, the records that connect a domain (A at the apex, a
// CNAME under it, both after a TXT proof), one store per domain across the platform, the
// checks up to a certificate, the primary address, removal, the worker's pass, and the hosts
// the storefront serves.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  addStoreDomain,
  checkPendingDomains,
  checkPendingSenderDomains,
  describeDomainRecords,
  DomainError,
  isApexDomain,
  listStoreDomains,
  listStoreHosts,
  normalizeDomainHost,
  readDomainsConfig,
  removeStoreDomain,
  setPrimaryStoreDomain,
  verifyStoreDomain,
  verifyStoreSenderDomain,
  type DomainRecord,
  type DomainsDependencies,
} from '../src/modules/domains/index.ts';
import { archiveStore, findUserStore } from '../src/modules/stores/index.ts';
import { addMemberWithRole, client, createCatalogStore } from './store-harness.ts';

const routing = { cnameTarget: 'shops.zkzok.test', aRecords: ['203.0.113.10'] };
const rules = { platformDomains: ['zkzok.com'], allowLocal: false };

/**
 * Builds the service's dependencies with DNS answering only the records added, and an SSL
 * provider that issues certificates on its second look.
 *
 * @returns The dependencies, the records DNS knows, and the provider's log.
 */
function createDomainsDependencies() {
  const published = new Set<string>();
  const provider: string[] = [];
  const looked = new Map<string, number>();
  const emails: string[] = [];
  const isPublished = (record: { type: string; name: string; value: string }) =>
    Promise.resolve(
      published.has(`${record.type} ${record.name} ${record.value}`)
        ? ('found' as const)
        : ('missing' as const),
    );
  const deps: DomainsDependencies = {
    database: client,
    dns: { checkRecord: isPublished, checkSenderRecord: isPublished },
    email: {
      register: (domain) => {
        emails.push(`register ${domain}`);
        return Promise.resolve({
          id: `ses-${domain}`,
          dkim: [{ label: 'pf._domainkey', value: 'dkim.zkzok.test' }],
        });
      },
      readState: () => Promise.resolve('verified'),
      remove: (id) => {
        emails.push(`remove ${id}`);
        return Promise.resolve();
      },
    },
    senderDns: { spfInclude: 'mail.zkzok.test' },
    ssl: {
      register: (hostname) => {
        provider.push(`register ${hostname}`);
        return Promise.resolve({ id: `cf-${hostname}`, state: 'pending' });
      },
      readState: (id) => {
        const count = (looked.get(id) ?? 0) + 1;
        looked.set(id, count);
        return Promise.resolve(count >= 1 ? 'active' : 'pending');
      },
      remove: (id) => {
        provider.push(`remove ${id}`);
        return Promise.resolve();
      },
    },
    routing,
    ...rules,
    buildFreeHost: (subdomain) => `${subdomain}.zkzok.com`,
  };
  const publish = (records: readonly { type: string; name: string; value: string }[]) => {
    for (const record of records) published.add(`${record.type} ${record.name} ${record.value}`);
  };
  return { deps, publish, provider, emails };
}

/**
 * Runs a call and returns the domain error it throws.
 *
 * @param work - The call.
 * @returns The error's code and field.
 */
async function catchDomainError(work: Promise<unknown>): Promise<[string, string | undefined]> {
  try {
    await work;
  } catch (error) {
    if (error instanceof DomainError) return [error.code, error.field];
    throw error;
  }
  throw new Error('expected a DomainError');
}

describe('domain rules', () => {
  it('normalizes what a merchant types, and refuses what is not theirs to claim', () => {
    expect(normalizeDomainHost(' HTTPS://Shop.Example.JO/products ', rules)).toEqual({
      hostname: 'shop.example.jo',
    });
    expect(normalizeDomainHost('متجر.example', { ...rules, allowLocal: true })).toEqual({
      hostname: 'xn--pgbep1f.example',
    });
    expect(normalizeDomainHost('com.jo', rules)).toEqual({ problem: 'suffix' });
    expect(normalizeDomainHost('203.0.113.10', rules)).toEqual({ problem: 'invalid' });
    expect(normalizeDomainHost('shop.localhost', rules)).toEqual({ problem: 'invalid' });
    expect(normalizeDomainHost('shop.localhost', { ...rules, allowLocal: true })).toEqual({
      hostname: 'shop.localhost',
    });
    expect(normalizeDomainHost('admin.zkzok.com', rules)).toEqual({ problem: 'platform' });
    expect(normalizeDomainHost('bad_name.com', rules)).toEqual({ problem: 'invalid' });
  });

  it('asks for A records at the apex and a CNAME under it, after a TXT proof', () => {
    expect(isApexDomain('urbanthreads.com.jo')).toBe(true);
    expect(isApexDomain('shop.urbanthreads.com.jo')).toBe(false);
    expect(describeDomainRecords('urbanthreads.co.uk', 'abc', routing)).toEqual([
      {
        purpose: 'ownership',
        type: 'TXT',
        name: '_zkzok-verify.urbanthreads.co.uk',
        label: '_zkzok-verify',
        value: 'zkzok-verify=abc',
      },
      {
        purpose: 'routing',
        type: 'A',
        name: 'urbanthreads.co.uk',
        label: '@',
        value: '203.0.113.10',
      },
    ]);
    expect(describeDomainRecords('www.urbanthreads.jo', 'abc', routing)[1]).toMatchObject({
      type: 'CNAME',
      label: 'www',
      value: 'shops.zkzok.test',
    });
  });
});

describe('the domains configuration', () => {
  it('builds free addresses from the template, and keeps local DNS out of production', () => {
    const config = readDomainsConfig({ STOREFRONT_DOMAIN: 'zkzok.com' });
    expect(config.buildStorefrontUrl('linen')).toBe('https://linen.zkzok.com');
    expect(config.buildFreeHost('linen')).toBe('linen.zkzok.com');
    expect(config.routing).toEqual({ cnameTarget: 'shops.zkzok.com', aRecords: [] });
    expect(config.allowLocal).toBe(false);
    const local = readDomainsConfig({
      STOREFRONT_URL_TEMPLATE: 'http://{subdomain}.localhost:4330/',
      DOMAIN_DNS: 'local',
      STOREFRONT_A_RECORDS: '203.0.113.10, 203.0.113.11',
      APP_URL: 'http://localhost:4320',
    });
    expect(local.buildStorefrontUrl('linen')).toBe('http://linen.localhost:4330');
    expect(local.buildFreeHost('linen')).toBe('linen.localhost');
    expect(local.routing.aRecords).toEqual(['203.0.113.10', '203.0.113.11']);
    expect(local.platformDomains).toEqual(['zkzok.com']);
    expect(
      readDomainsConfig({ STOREFRONT_DOMAIN: 'shops.test', APP_URL: 'https://app.zkzok.com' })
        .platformDomains,
    ).toEqual(['shops.test', 'zkzok.com']);
    expect(() => readDomainsConfig({ STOREFRONT_URL_TEMPLATE: 'https://store.example' })).toThrow(
      /STOREFRONT_URL_TEMPLATE/u,
    );
    expect(() => readDomainsConfig({ NODE_ENV: 'production', DOMAIN_DNS: 'local' })).toThrow(
      /DOMAIN_DNS/u,
    );
  });
});

describe('a store’s domains', () => {
  it('connects a domain once its records and certificate are there, then makes it primary', async () => {
    const { deps, publish, provider } = createDomainsDependencies();
    const { owner, storeId } = await createCatalogStore();
    const hostname = `shop-${randomUUID().slice(0, 8)}.example.jo`;
    const added = await addStoreDomain(deps, owner, storeId, hostname);
    expect(added).toMatchObject({ hostname, status: 'pending', primary: false });
    // Until it is connected, the storefront does not answer for it (P3-11).
    expect((await listStoreHosts(client, storeId, deps.buildFreeHost)).hosts).not.toContain(
      hostname,
    );
    expect(added.records.map((record) => [record.type, record.state])).toEqual([
      ['TXT', 'missing'],
      ['CNAME', 'missing'],
    ]);
    // The routing record alone proves nothing: ownership comes first.
    publish(added.records.filter((record) => record.purpose === 'routing'));
    const routedOnly = await verifyStoreDomain(deps, owner, storeId, added.id);
    expect(routedOnly.records.map((record) => record.state)).toEqual(['missing', 'missing']);
    expect(provider).toEqual([]);

    publish(added.records);
    const verified = await verifyStoreDomain(deps, owner, storeId, added.id);
    expect(verified).toMatchObject({ status: 'pending', sslStatus: 'pending' });
    expect(provider).toEqual([`register ${hostname}`]);
    const active = await verifyStoreDomain(deps, owner, storeId, added.id);
    expect(active).toMatchObject({ status: 'active', sslStatus: 'active' });

    const list = await setPrimaryStoreDomain(deps, owner, storeId, added.id);
    expect(list.primaryHost).toBe(hostname);
    expect((await findUserStore(client, owner, storeId))?.primaryHost).toBe(hostname);
    const hosts = await listStoreHosts(client, storeId, deps.buildFreeHost);
    expect(hosts).toEqual({
      primaryHost: hostname,
      defaultLocale: 'ar',
      hosts: [list.freeHost, hostname],
    });

    // Removing it: the free address is primary again, and the provider forgets it.
    expect(await removeStoreDomain(deps, owner, storeId, added.id)).toBe(hostname);
    expect(provider).toEqual([`register ${hostname}`, `remove cf-${hostname}`]);
    const after = await listStoreDomains(deps, owner, storeId);
    expect(after).toMatchObject({ primaryHost: after.freeHost, domains: [] });
  });

  it('keeps a domain to one store, refuses the platform’s, a pending primary and an 11th', async () => {
    const { deps } = createDomainsDependencies();
    const first = await createCatalogStore();
    const second = await createCatalogStore();
    const hostname = `taken-${randomUUID().slice(0, 8)}.example.com`;
    const added = await addStoreDomain(deps, first.owner, first.storeId, hostname);
    expect(
      await catchDomainError(addStoreDomain(deps, second.owner, second.storeId, hostname)),
    ).toEqual(['DOMAIN_TAKEN', undefined]);
    expect(
      await catchDomainError(addStoreDomain(deps, second.owner, second.storeId, 'x.zkzok.com')),
    ).toEqual(['VALIDATION', 'hostname.platform']);
    expect(
      await catchDomainError(setPrimaryStoreDomain(deps, first.owner, first.storeId, added.id)),
    ).toEqual(['NOT_ACTIVE', undefined]);
    // Another store cannot see, check or remove it.
    expect(
      await catchDomainError(verifyStoreDomain(deps, second.owner, second.storeId, added.id)),
    ).toEqual(['NOT_FOUND', undefined]);
    for (let index = 1; index < 10; index += 1) {
      await addStoreDomain(deps, first.owner, first.storeId, `d${String(index)}-${hostname}`);
    }
    expect(
      await catchDomainError(addStoreDomain(deps, first.owner, first.storeId, `x-${hostname}`)),
    ).toEqual(['LIMIT_REACHED', undefined]);
  });

  it('lets settings viewers read, only editors change, and nobody change an archived store', async () => {
    const { deps } = createDomainsDependencies();
    const { owner, storeId, accountId } = await createCatalogStore();
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect((await listStoreDomains(deps, manager, storeId)).domains).toEqual([]);
    expect(
      await catchDomainError(addStoreDomain(deps, manager, storeId, 'shop.example.org')),
    ).toEqual(['FORBIDDEN', undefined]);
    await archiveStore(client, owner, storeId);
    expect(
      await catchDomainError(addStoreDomain(deps, owner, storeId, 'shop.example.org')),
    ).toEqual(['ARCHIVED', undefined]);
    // An archived store serves no host.
    expect((await listStoreHosts(client, storeId, deps.buildFreeHost)).hosts).toEqual([]);
  });

  it('checks pending domains on the worker’s pass', async () => {
    const { deps, publish } = createDomainsDependencies();
    const { owner, storeId } = await createCatalogStore();
    const added = await addStoreDomain(
      deps,
      owner,
      storeId,
      `pass-${randomUUID().slice(0, 8)}.example.net`,
    );
    publish(added.records);
    await checkPendingDomains(deps);
    await checkPendingDomains(deps);
    const [domain] = (await listStoreDomains(deps, owner, storeId)).domains;
    expect(domain).toMatchObject({ status: 'active' });
  });
});

describe('sender email authentication (P4-02c)', () => {
  /**
   * Connects a domain and makes it the store's primary address.
   *
   * @param deps - The dependencies.
   * @param publish - Adds records to DNS.
   * @param owner - The store's owner.
   * @param storeId - The store.
   * @param hostname - The domain.
   * @returns The store's addresses.
   */
  async function connectPrimaryDomain(
    deps: DomainsDependencies,
    publish: (records: readonly DomainRecord[]) => void,
    owner: string,
    storeId: string,
    hostname: string,
  ) {
    const added = await addStoreDomain(deps, owner, storeId, hostname);
    publish(added.records);
    // The fake SSL provider issues the certificate on the second check.
    await verifyStoreDomain(deps, owner, storeId, added.id);
    await verifyStoreDomain(deps, owner, storeId, added.id);
    return setPrimaryStoreDomain(deps, owner, storeId, added.id);
  }

  it('follows the primary domain’s root, and is verified once its three records are there', async () => {
    const { deps, publish, emails } = createDomainsDependencies();
    const { owner, storeId } = await createCatalogStore();
    expect((await listStoreDomains(deps, owner, storeId)).sender).toBeNull();
    const root = `sender-${randomUUID().slice(0, 8)}.com`;
    const list = await connectPrimaryDomain(deps, publish, owner, storeId, `www.${root}`);
    expect(emails).toEqual([`register ${root}`]);
    expect(list.sender).toMatchObject({
      domain: root,
      address: `hello@${root}`,
      status: 'pending',
    });
    expect(list.sender?.records.map((record) => [record.type, record.label, record.state])).toEqual(
      [
        ['TXT', '@', 'missing'],
        ['CNAME', 'pf._domainkey', 'missing'],
        ['TXT', '_dmarc', 'missing'],
      ],
    );
    publish(list.sender?.records.slice(0, 2) ?? []);
    const partial = await verifyStoreSenderDomain(deps, owner, storeId);
    expect(partial.status).toBe('pending');
    expect(partial.records.map((record) => record.state)).toEqual(['found', 'found', 'missing']);
    publish(list.sender?.records ?? []);
    expect(await verifyStoreSenderDomain(deps, owner, storeId)).toMatchObject({
      status: 'verified',
    });
  });

  it('is replaced with the primary domain, and removed with the free address', async () => {
    const { deps, publish, emails } = createDomainsDependencies();
    const { owner, storeId } = await createCatalogStore();
    const first = `one-${randomUUID().slice(0, 8)}.com`;
    const second = `two-${randomUUID().slice(0, 8)}.com`;
    await connectPrimaryDomain(deps, publish, owner, storeId, first);
    const switched = await connectPrimaryDomain(deps, publish, owner, storeId, second);
    expect(switched.sender?.domain).toBe(second);
    expect(emails).toEqual([`register ${first}`, `register ${second}`, `remove ses-${first}`]);
    const free = await setPrimaryStoreDomain(deps, owner, storeId, null);
    expect(free.sender).toBeNull();
    expect(emails.at(-1)).toBe(`remove ses-${second}`);
  });

  it('is checked by editors only, and only with a custom primary domain', async () => {
    const { deps, publish } = createDomainsDependencies();
    const { owner, storeId, accountId } = await createCatalogStore();
    expect(await catchDomainError(verifyStoreSenderDomain(deps, owner, storeId))).toEqual([
      'NOT_FOUND',
      undefined,
    ]);
    await connectPrimaryDomain(deps, publish, owner, storeId, `ed-${randomUUID().slice(0, 8)}.org`);
    const manager = await addMemberWithRole(owner, accountId, storeId, 'manager');
    expect((await listStoreDomains(deps, manager, storeId)).sender).not.toBeNull();
    expect(await catchDomainError(verifyStoreSenderDomain(deps, manager, storeId))).toEqual([
      'FORBIDDEN',
      undefined,
    ]);
  });

  it('is checked on the worker’s pass', async () => {
    const { deps, publish } = createDomainsDependencies();
    const { owner, storeId } = await createCatalogStore();
    const list = await connectPrimaryDomain(
      deps,
      publish,
      owner,
      storeId,
      `pass-${randomUUID().slice(0, 8)}.net`,
    );
    publish(list.sender?.records ?? []);
    // A pass takes 200 oldest-checked first; the test database keeps other runs' pending ones.
    let status = list.sender?.status;
    for (let pass = 0; pass < 20 && status !== 'verified'; pass += 1) {
      await checkPendingSenderDomains(deps, client);
      status = (await listStoreDomains(deps, owner, storeId)).sender?.status;
    }
    expect(status).toBe('verified');
  });
});
