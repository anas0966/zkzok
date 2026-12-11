// Store helpers shared by the catalog and media tests (P2-02, P2-03): the test database, a
// store with markets set, members with a template role, and reading a list item safely.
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
import { chooseStorePlan, createStore, updateStoreMarkets } from '../src/modules/stores/index.ts';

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
  const store = await createStore(
    client,
    owner,
    {
      name: 'Urban Threads',
      subdomain: `cat-${randomUUID().slice(0, 8)}`,
      industry: 'fashion',
      country: 'JO',
      sellingStage: 'starting',
    },
    accountId,
  );
  await updateStoreMarkets(client, owner, store.id, {
    languages: ['ar', 'en'],
    defaultLanguage: 'ar',
    currencies: ['JOD'],
    defaultCurrency: 'JOD',
    primaryMarket: 'JO',
    otherMarkets: ['SA'],
  });
  await chooseStorePlan(client, owner, store.id, { plan: 'pro', billingInterval: 'monthly' });
  return { owner, storeId: store.id, accountId: store.accountId };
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
