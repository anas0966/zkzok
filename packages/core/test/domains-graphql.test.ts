// Stores' own domains through the admin GraphQL API (docs/tasks/P3-08a-domains-platform.md):
// a local domain connects at once (the test context's DNS answers `*.localhost`), becomes
// the primary address that `storefrontUrl` follows, and a refused domain names its problem.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { listAuditEvents } from '../src/modules/audit/index.ts';
import { readData, runAs } from './graphql-harness.ts';
import { createPerson } from './identity-harness.ts';
import { client, createCatalogStore } from './store-harness.ts';

describe('store domains in GraphQL', () => {
  it('connects a domain, makes it primary, and the store’s address follows', async () => {
    const { userId: owner } = await createPerson({ name: 'Huda Saleh' });
    const { storeId, accountId } = await createCatalogStore(owner);
    const hostname = `shop-${randomUUID().slice(0, 8)}.localhost`;
    const added = readData<{
      addStoreDomain: { id: string; status: string; records: { type: string; state: string }[] };
    }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $hostname: String!) { addStoreDomain(storeId: $storeId, hostname: $hostname) { id status records { type state } } }`,
        { storeId, hostname: hostname.toUpperCase() },
      ),
    ).addStoreDomain;
    expect(added.status).toBe('active');
    expect(added.records).toEqual([
      { type: 'TXT', state: 'found' },
      { type: 'A', state: 'found' },
    ]);
    const primary = readData<{ setPrimaryStoreDomain: { primaryHost: string; freeHost: string } }>(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID) { setPrimaryStoreDomain(storeId: $storeId, id: $id) { primaryHost freeHost } }`,
        { storeId, id: added.id },
      ),
    ).setPrimaryStoreDomain;
    expect(primary.primaryHost).toBe(hostname);
    const store = readData<{ store: { storefrontUrl: string } }>(
      await runAs(owner, `query ($id: ID!) { store(id: $id) { storefrontUrl } }`, { id: storeId }),
    );
    expect(store.store.storefrontUrl).toBe(`https://${hostname}`);

    const refused = await runAs(
      owner,
      `mutation ($storeId: ID!) { addStoreDomain(storeId: $storeId, hostname: "co.uk") { id } }`,
      { storeId },
    );
    expect(refused.errors?.[0]?.extensions).toMatchObject({
      code: 'VALIDATION',
      field: 'hostname.suffix',
    });
    // Removing it brings the free address back; all three are in the activity log (P3-08b).
    readData(
      await runAs(
        owner,
        `mutation ($storeId: ID!, $id: ID!) { removeStoreDomain(storeId: $storeId, id: $id) }`,
        { storeId, id: added.id },
      ),
    );
    const { events } = await listAuditEvents(client, owner, accountId, {
      visibleStoreIds: null,
      limit: 10,
    });
    expect(
      events
        .filter((event) => event.action.includes('omain'))
        .map((event) => [event.action, (event.details as { hostname?: string }).hostname]),
    ).toEqual([
      ['onlineStore.domainRemoved', hostname],
      ['onlineStore.primaryDomainChanged', hostname],
      ['onlineStore.domainAdded', hostname],
    ]);
  });
});
