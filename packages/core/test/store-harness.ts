// Store helpers shared by the catalog and media tests (P2-02, P2-03): the test database, a
// store with markets set, members with a template role, and reading a list item safely.
import {
  createLocalDnsResolver,
  createLocalEmailIdentityProvider,
  createLocalHostnameProvider,
} from '../src/modules/domains/index.ts';
import { createThemePreviewKey } from '../src/modules/online-store/index.ts';
import { createLocalFieldCipher } from '../src/field-cipher.ts';
import { createSimulatedIdentityVerifier } from '../src/modules/verification/index.ts';
import { randomUUID } from 'node:crypto';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { afterAll } from 'vitest';
import { accountMembers } from '../src/modules/accounts/index.ts';
import {
  assignStoreRole,
  findTemplateRoleId,
  type RoleTemplate,
} from '../src/modules/permissions/index.ts';
import { createSetUpStore } from '../src/testing/stores.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
export const client = createDatabaseClient(config.DATABASE_URL, { applicationName: 'store-test' });

afterAll(async () => {
  await closeDatabaseClient(client);
});

// A store with markets set: Arabic by default plus English, JOD, Jordan plus Saudi Arabia.
export async function createCatalogStore(
  owner: string = randomUUID(),
  accountId?: string,
): Promise<{ owner: string; storeId: string; accountId: string }> {
  const store = await createSetUpStore(
    client,
    owner,
    { name: 'Urban Threads', subdomain: `cat-${randomUUID().slice(0, 8)}` },
    accountId,
  );
  return { owner, ...store };
}

// Adds a member with a template role in a store.
export async function addMemberWithRole(
  owner: string,
  accountId: string,
  storeId: string,
  template: Exclude<RoleTemplate, 'admin'>,
): Promise<string> {
  const member = randomUUID();
  await runInTenantContext(client, { accountId }, (tx) =>
    tx.insert(accountMembers).values({ accountId, userId: member, role: 'member' }),
  );
  const roleId = await findTemplateRoleId(client, owner, accountId, template);
  await assignStoreRole(client, owner, { storeId, memberUserId: member, roleId });
  return member;
}

// The item at an index, failing the test when it is missing.
export function readItem<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`missing item ${String(index)}`);
  return item;
}

/**
 * The storefront fields of a test GraphQL context: its domain, its address, and the theme
 * preview key (P3-06a).
 */
export const STOREFRONT_TEST_CONTEXT = {
  storefrontDomain: 'zkzok.com',
  buildStorefrontUrl: (subdomain: string): string => `https://${subdomain}.zkzok.com`,
  themePreviewKey: createThemePreviewKey('test-only-secret-with-at-least-32-characters'),
  cipher: createLocalFieldCipher(Buffer.alloc(32, 9)),
  identity: createSimulatedIdentityVerifier('http://127.0.0.1:4320/api/identity-checks'),
  domains: {
    dns: createLocalDnsResolver(),
    ssl: createLocalHostnameProvider(),
    email: createLocalEmailIdentityProvider('dkim.zkzok.com'),
    senderDns: { spfInclude: 'mail.zkzok.com' },
    routing: { cnameTarget: 'shops.zkzok.com', aRecords: ['203.0.113.10'] },
    platformDomains: ['zkzok.com'],
    allowLocal: true,
    buildFreeHost: (subdomain: string): string => `${subdomain}.zkzok.com`,
  },
};
