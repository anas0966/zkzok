// Accounts and the store setup wizard against the real test database (docs/tasks/P1-04).
import { randomUUID } from 'node:crypto';
import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { assertTenantIsolation, findUnprotectedTables } from '@zkzok/db/testing';
import { count, eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  accountMembers,
  createAccountForOwner,
  listUserAccountIds,
} from '../src/modules/accounts/index.ts';
import {
  StoreSetupError,
  archiveStore,
  calculateMonthlyPrice,
  calculateNextRenewal,
  readStoreStatus,
  restoreStore,
  checkSubdomainAvailability,
  chooseStorePlan,
  createStore,
  findSubdomainProblem,
  findUserStore,
  listUserStores,
  suggestMarketDefaults,
  suggestSubdomain,
  updateStoreDetails,
  updateStoreMarkets,
  type StoreDetailsInput,
} from '../src/modules/stores/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const client = createDatabaseClient(config.DATABASE_URL, { applicationName: 'stores-test' });

afterAll(async () => {
  await closeDatabaseClient(client);
});

// A subdomain no other test uses.
const newSubdomain = (): string => `shop-${randomUUID().slice(0, 8)}`;

// Screen 03 input for a new store.
const details = (subdomain = newSubdomain()): StoreDetailsInput => ({
  name: 'Urban Threads',
  subdomain,
  industry: 'fashion',
  country: 'JO',
  sellingStage: 'starting',
});

const MARKETS: {
  languages: ('ar' | 'en')[];
  defaultLanguage: 'ar' | 'en';
  currencies: ('JOD' | 'USD')[];
  defaultCurrency: 'JOD';
  primaryMarket: 'JO';
  otherMarkets: ('SA' | 'AE')[];
} = {
  languages: ['ar', 'en'],
  defaultLanguage: 'ar',
  currencies: ['JOD', 'USD'],
  defaultCurrency: 'JOD',
  primaryMarket: 'JO',
  otherMarkets: ['SA', 'AE'],
};

// The error a setup call throws, to check its code and field.
async function catchSetupError(work: Promise<unknown>): Promise<StoreSetupError> {
  try {
    await work;
  } catch (error) {
    if (error instanceof StoreSetupError) return error;
    throw error;
  }
  throw new Error('expected a StoreSetupError');
}

describe('subdomain rules', () => {
  it.each([
    ['ab', 'tooShort'],
    ['a'.repeat(41), 'tooLong'],
    ['urban_threads', 'invalidCharacters'],
    ['-urban', 'edgeHyphen'],
    ['admin', 'reserved'],
    ['urban-threads', null],
  ])('%s → %s', (subdomain, problem) => {
    expect(findSubdomainProblem(subdomain)).toBe(problem);
  });

  it('suggests one from Latin names and leaves Arabic names to the person', () => {
    expect(suggestSubdomain('Café Olé — Amman!')).toBe('cafe-ole-amman');
    expect(suggestSubdomain('متجر عمّان')).toBe('');
  });
});

describe('catalog', () => {
  it('suggests the country currency first, then USD', () => {
    expect(suggestMarketDefaults('JO')).toEqual({
      currencies: ['JOD', 'USD'],
      defaultCurrency: 'JOD',
      primaryMarket: 'JO',
    });
    expect(suggestMarketDefaults('US').currencies).toEqual(['USD']);
  });

  it('takes 20% off yearly billing', () => {
    expect(calculateMonthlyPrice(79, 'monthly')).toBe(79);
    expect(calculateMonthlyPrice(79, 'yearly')).toBe(63.2);
  });
});

describe('creating a store (screen 03)', () => {
  it("creates the person's first account, as owner, then reuses it", async () => {
    const user = randomUUID();
    expect(await listUserAccountIds(client, user)).toEqual([]);
    const first = await createStore(client, user, details());
    expect(first.setupStep).toBe('markets');
    const accounts = await listUserAccountIds(client, user);
    expect(accounts).toEqual([first.accountId]);

    const second = await createStore(client, user, details());
    expect(second.accountId).toBe(first.accountId);
    expect((await listUserStores(client, user)).map((store) => store.id)).toEqual([
      first.id,
      second.id,
    ]);
  });

  it('keeps each address unique across accounts that cannot see each other', async () => {
    const subdomain = newSubdomain();
    await createStore(client, randomUUID(), details(subdomain));
    expect(await checkSubdomainAvailability(client, subdomain.toUpperCase())).toEqual({
      subdomain,
      problem: 'taken',
    });
    const refused = await catchSetupError(createStore(client, randomUUID(), details(subdomain)));
    expect(refused.code).toBe('SUBDOMAIN_TAKEN');
    expect(refused.field).toBe('subdomain');
  });

  it('refuses invalid details, naming the field', async () => {
    const user = randomUUID();
    const badIndustry = await catchSetupError(
      createStore(client, user, { ...details(), industry: 'weapons' as never }),
    );
    expect(badIndustry).toMatchObject({ code: 'VALIDATION', field: 'industry' });
    const reserved = await catchSetupError(createStore(client, user, details('admin')));
    expect(reserved).toMatchObject({ code: 'VALIDATION', field: 'subdomain' });
    expect(await listUserStores(client, user)).toEqual([]);
  });

  it('releases the old address when the address changes', async () => {
    const user = randomUUID();
    const before = newSubdomain();
    const store = await createStore(client, user, details(before));
    const after = newSubdomain();
    await updateStoreDetails(client, user, store.id, details(after));
    expect((await checkSubdomainAvailability(client, before)).problem).toBeNull();
    expect((await checkSubdomainAvailability(client, after)).problem).toBe('taken');
  });
});

describe('isolation between accounts', () => {
  it("never shows or changes another person's store", async () => {
    const owner = randomUUID();
    const stranger = randomUUID();
    const store = await createStore(client, owner, details());
    await createStore(client, stranger, details());
    expect(await findUserStore(client, stranger, store.id)).toBeNull();
    expect(await findUserStore(client, stranger, 'not-a-uuid')).toBeNull();
    const refused = await catchSetupError(updateStoreMarkets(client, stranger, store.id, MARKETS));
    expect(refused.code).toBe('NOT_FOUND');
    expect((await findUserStore(client, owner, store.id))?.languages).toEqual([]);
  });

  it('lets a person read only their own memberships without an account chosen', async () => {
    const owner = randomUUID();
    await createStore(client, owner, details());
    const seen = await runInTenantContext(
      client,
      { userId: randomUUID() },
      async (tx) => (await tx.select({ n: count() }).from(accountMembers))[0]?.n ?? 0,
    );
    expect(seen).toBe(0);
  });

  it('isolates memberships by account, and every tenant table is protected', async () => {
    const a = await createStore(client, randomUUID(), details());
    const b = await createStore(client, randomUUID(), details());
    await assertTenantIsolation(
      client,
      { a: { accountId: a.accountId }, b: { accountId: b.accountId } },
      {
        insertRow: async (tx, tenant) => {
          await tx
            .insert(accountMembers)
            .values({ accountId: tenant.accountId ?? '', userId: randomUUID(), role: 'owner' });
        },
        // Only A's rows: B legitimately sees its own owner membership.
        countRows: async (tx) =>
          (
            await tx
              .select({ n: count() })
              .from(accountMembers)
              .where(eq(accountMembers.accountId, a.accountId))
          )[0]?.n ?? 0,
        updateRows: async (tx) =>
          (
            await tx
              .update(accountMembers)
              .set({ role: 'owner' })
              .where(eq(accountMembers.accountId, a.accountId))
              .returning()
          ).length,
        deleteRows: async (tx) =>
          (
            await tx
              .delete(accountMembers)
              .where(eq(accountMembers.accountId, a.accountId))
              .returning()
          ).length,
      },
    );
    expect(await findUnprotectedTables(client)).toEqual([]);
    // The subdomain registry has no tenant column on purpose: it holds public addresses only.
    const columns = await client.db.execute(
      sql`select column_name from information_schema.columns where table_name = 'store_subdomains' order by 1`,
    );
    expect(columns.map((row) => row['column_name'])).toEqual(['created_at', 'subdomain']);
  });
});

describe('the wizard steps (screens 04, 05)', () => {
  it('saves markets, then the plan with a 14-day trial, and finishes', async () => {
    const user = randomUUID();
    const store = await createStore(client, user, details());
    const markets = await updateStoreMarkets(client, user, store.id, MARKETS);
    expect(markets).toMatchObject({
      setupStep: 'plan',
      languages: ['ar', 'en'],
      defaultCurrency: 'JOD',
      otherMarkets: ['SA', 'AE'],
    });

    const now = new Date('2026-12-09T10:00:00Z');
    const planned = await chooseStorePlan(
      client,
      user,
      store.id,
      { plan: 'pro', billingInterval: 'yearly' },
      now,
    );
    expect(planned).toMatchObject({ setupStep: 'done', plan: 'pro', billingInterval: 'yearly' });
    expect(planned.trialEndsAt?.toISOString()).toBe('2026-12-23T10:00:00.000Z');

    const changed = await chooseStorePlan(
      client,
      user,
      store.id,
      { plan: 'basic', billingInterval: 'monthly' },
      new Date('2026-12-20T00:00:00Z'),
    );
    expect(changed.trialEndsAt?.toISOString()).toBe('2026-12-23T10:00:00.000Z');
    // Editing markets after the wizard keeps it finished.
    expect((await updateStoreMarkets(client, user, store.id, MARKETS)).setupStep).toBe('done');
  });

  it('refuses a plan before the markets', async () => {
    const user = randomUUID();
    const store = await createStore(client, user, details());
    const refused = await catchSetupError(
      chooseStorePlan(client, user, store.id, { plan: 'pro', billingInterval: 'monthly' }),
    );
    expect(refused.code).toBe('STEP_ORDER');
  });

  it.each([
    [{ defaultLanguage: 'en', languages: ['ar'] }, 'defaultLanguage'],
    [{ defaultCurrency: 'EUR' }, 'defaultCurrency'],
    [{ otherMarkets: ['JO'] }, 'otherMarkets'],
    [{ currencies: [] }, 'currencies'],
    [{ currencies: ['BTC'] }, 'currencies.0'],
  ])('refuses inconsistent markets %j', async (change, field) => {
    const user = randomUUID();
    const store = await createStore(client, user, details());
    const refused = await catchSetupError(
      updateStoreMarkets(client, user, store.id, { ...MARKETS, ...change } as never),
    );
    expect(refused).toMatchObject({ code: 'VALIDATION', field });
  });
});

describe('store status and renewals (screens 07 and 08)', () => {
  const now = new Date('2026-12-09T12:00:00.000Z');
  it.each([
    [{ setupStep: 'plan', trialEndsAt: null, archivedAt: null }, 'setup'],
    [{ setupStep: 'done', trialEndsAt: '2026-12-20T00:00:00.000Z', archivedAt: null }, 'trial'],
    [{ setupStep: 'done', trialEndsAt: '2026-12-09T12:00:00.000Z', archivedAt: null }, 'active'],
    [{ setupStep: 'done', trialEndsAt: null, archivedAt: '2026-12-01T00:00:00.000Z' }, 'archived'],
  ])('%j → %s', (store, status) => {
    expect(readStoreStatus(store, now)).toBe(status);
  });

  it('charges at the end of the trial, then every month or year from that day', () => {
    expect(calculateNextRenewal(null, 'monthly', now)).toBeNull();
    expect(calculateNextRenewal('2026-12-20T00:00:00.000Z', null, now)).toBeNull();
    expect(calculateNextRenewal('2026-12-20T00:00:00.000Z', 'monthly', now)?.toISOString()).toBe(
      '2026-12-20T00:00:00.000Z',
    );
    expect(calculateNextRenewal('2026-10-15T00:00:00.000Z', 'monthly', now)?.toISOString()).toBe(
      '2026-12-15T00:00:00.000Z',
    );
    expect(calculateNextRenewal('2026-12-09T12:00:00.000Z', 'monthly', now)?.toISOString()).toBe(
      '2027-01-09T12:00:00.000Z',
    );
    expect(calculateNextRenewal('2025-03-01T00:00:00.000Z', 'yearly', now)?.toISOString()).toBe(
      '2027-03-01T00:00:00.000Z',
    );
  });
});

describe('archiving and creating in an account (screen 07)', () => {
  it('lets the owner archive and restore, freezing settings meanwhile; others are refused', async () => {
    const owner = randomUUID();
    const store = await createStore(client, owner, details());
    const member = randomUUID();
    await runInTenantContext(client, { accountId: store.accountId }, (tx) =>
      tx
        .insert(accountMembers)
        .values({ accountId: store.accountId, userId: member, role: 'member' }),
    );
    expect((await catchSetupError(archiveStore(client, member, store.id))).code).toBe('FORBIDDEN');
    expect((await catchSetupError(archiveStore(client, randomUUID(), store.id))).code).toBe(
      'NOT_FOUND',
    );

    const archived = await archiveStore(client, owner, store.id);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(readStoreStatus(archived)).toBe('archived');
    expect((await catchSetupError(updateStoreMarkets(client, owner, store.id, MARKETS))).code).toBe(
      'ARCHIVED',
    );
    const restored = await restoreStore(client, owner, store.id);
    expect(restored.archivedAt).toBeNull();
    expect((await updateStoreMarkets(client, owner, store.id, MARKETS)).setupStep).toBe('plan');
  });

  it('creates a store in a chosen account the person owns, and refuses any other', async () => {
    const owner = randomUUID();
    const first = await createStore(client, owner, details());
    const secondAccount = await createAccountForOwner(client, {
      ownerUserId: owner,
      name: 'Second',
    });
    const inSecond = await createStore(client, owner, details(), secondAccount);
    expect(inSecond.accountId).toBe(secondAccount);
    expect((await createStore(client, owner, details())).accountId).toBe(first.accountId);

    const stranger = randomUUID();
    expect(
      (await catchSetupError(createStore(client, stranger, details(), first.accountId))).code,
    ).toBe('FORBIDDEN');
    expect(
      (await catchSetupError(createStore(client, stranger, details(), 'not-a-uuid'))).field,
    ).toBe('accountId');
  });
});
