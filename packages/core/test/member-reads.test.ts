// A person's accounts and stores in one query each (P2-01): the member-read policy on
// `accounts` and `stores`, and the isolation it must keep.
import { randomUUID } from 'node:crypto';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountMembers, accounts, listUserAccounts } from '../src/modules/accounts/index.ts';
import { createStore, listUserStores, stores } from '../src/modules/stores/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const client = createDatabaseClient(config.DATABASE_URL, { applicationName: 'member-reads' });

afterAll(async () => {
  await closeDatabaseClient(client);
});

// A store with a fresh address, created by its account's owner.
const createOwnStore = (ownerId: string, name: string) =>
  createStore(client, ownerId, {
    name,
    subdomain: `member-${randomUUID().slice(0, 8)}`,
    industry: 'fashion',
    country: 'JO',
    sellingStage: 'starting',
  });

const person = randomUUID();
const otherOwner = randomUUID();
const stranger = randomUUID();
let own: Awaited<ReturnType<typeof createOwnStore>>;
let joined: Awaited<ReturnType<typeof createOwnStore>>;

beforeAll(async () => {
  own = await createOwnStore(person, 'Own Store');
  joined = await createOwnStore(otherOwner, 'Joined Store');
  // The person joins the other account as a member that must turn two-factor on.
  await runInTenantContext(client, { accountId: joined.accountId }, (tx) =>
    tx.insert(accountMembers).values({
      accountId: joined.accountId,
      userId: person,
      role: 'member',
      twoFactorRequired: true,
    }),
  );
});

describe('reading a person’s accounts and stores', () => {
  it('lists every account with the person’s role, oldest membership first', async () => {
    const found = await listUserAccounts(client, person);
    expect(
      found.map(({ id, role, twoFactorRequired }) => ({ id, role, twoFactorRequired })),
    ).toEqual([
      { id: own.accountId, role: 'owner', twoFactorRequired: false },
      { id: joined.accountId, role: 'member', twoFactorRequired: true },
    ]);
    expect(found.every((account) => account.name.length > 0)).toBe(true);
  });

  it('lists the stores of every account, by account then age', async () => {
    const found = await listUserStores(client, person);
    expect(found.map((store) => store.id)).toEqual([own.id, joined.id]);
  });

  it('shows a stranger nothing, and nothing without a person', async () => {
    expect(await listUserAccounts(client, stranger)).toEqual([]);
    expect(await listUserStores(client, stranger)).toEqual([]);
    for (const context of [{ userId: stranger }, {}]) {
      const seen = await runInTenantContext(client, context, async (tx) => ({
        accounts: (await tx.select().from(accounts)).length,
        stores: (await tx.select().from(stores)).length,
      }));
      expect(seen).toEqual({ accounts: 0, stores: 0 });
    }
  });

  it('only lets members read: no change through the new policy', async () => {
    const changed = await runInTenantContext(client, { userId: person }, async (tx) => ({
      accounts: (
        await tx
          .update(accounts)
          .set({ name: 'Taken over' })
          .where(eq(accounts.id, joined.accountId))
          .returning()
      ).length,
      stores: (
        await tx
          .update(stores)
          .set({ name: 'Taken over' })
          .where(eq(stores.id, joined.id))
          .returning()
      ).length,
    }));
    expect(changed).toEqual({ accounts: 0, stores: 0 });
  });

  it('forgets a member as soon as the membership ends', async () => {
    await runInTenantContext(client, { accountId: joined.accountId }, (tx) =>
      tx.execute(
        sql`delete from account_members where account_id = ${joined.accountId} and user_id = ${person}`,
      ),
    );
    expect((await listUserAccounts(client, person)).map((account) => account.id)).toEqual([
      own.accountId,
    ]);
    expect((await listUserStores(client, person)).map((store) => store.id)).toEqual([own.id]);
  });
});
