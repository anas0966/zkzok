import {
  closeDatabaseClient,
  createDatabaseClient,
  readDatabaseConfig,
  runInTenantContext,
} from '@zkzok/db';
import { assertTenantIsolation, findUnprotectedTables } from '@zkzok/db/testing';
import { count, eq, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { accounts } from '../src/modules/accounts/index.ts';
import { stores } from '../src/modules/stores/index.ts';

const config = readDatabaseConfig({
  DATABASE_URL: process.env['TEST_DATABASE_URL'],
  DATABASE_OWNER_URL: process.env['TEST_DATABASE_OWNER_URL'],
});
const app = createDatabaseClient(config.DATABASE_URL, { applicationName: 'core-test' });
const owner = createDatabaseClient(config.DATABASE_OWNER_URL, {
  applicationName: 'core-test-owner',
});

const A = '0193a000-0000-7000-8000-0000000000a1';
const B = '0193a000-0000-7000-8000-0000000000b1';

// Each account creates itself inside its own context (WITH CHECK requires id = app.account_id).
async function createAccount(id: string, name: string): Promise<void> {
  await runInTenantContext(app, { accountId: id }, (tx) =>
    tx.insert(accounts).values({ id, name }),
  );
}

beforeEach(async () => {
  await owner.db.execute(sql`truncate stores, store_subdomains, account_members, accounts cascade`);
  await createAccount(A, 'Odeh Retail Group');
  await createAccount(B, 'Other Merchant');
});

afterAll(async () => {
  await closeDatabaseClient(app);
  await closeDatabaseClient(owner);
});

describe('tenant isolation (ADR-0014)', () => {
  it('protects every table that has a tenant column: RLS, FORCE and a policy', async () => {
    expect(await findUnprotectedTables(app)).toEqual([]);
  });

  it('reports a new tenant table that forgot its policies', async () => {
    await owner.db.execute(sql`create table if not exists forgot_policies (id int, store_id uuid)`);
    try {
      expect(await findUnprotectedTables(app)).toEqual([
        { table: 'forgot_policies', missing: ['row level security', 'force', 'policy'] },
      ]);
    } finally {
      await owner.db.execute(sql`drop table forgot_policies`);
    }
  });

  it('shows each account only itself, and nothing without a context', async () => {
    const seen = await runInTenantContext(app, { accountId: A }, (tx) =>
      tx.select().from(accounts),
    );
    expect(seen.map((row) => row.id)).toEqual([A]);
    expect(await runInTenantContext(app, {}, (tx) => tx.select().from(accounts))).toEqual([]);
  });

  it('keeps stores apart: B cannot read, change, delete or forge A’s stores', async () => {
    let next = 0;
    await assertTenantIsolation(
      app,
      { a: { accountId: A }, b: { accountId: B } },
      {
        insertRow: async (tx, tenant) => {
          next += 1;
          await tx.insert(stores).values({
            accountId: tenant.accountId ?? '',
            name: `Store ${String(next)}`,
            subdomain: `store-${String(next)}`,
            industry: 'fashion',
            country: 'JO',
            sellingStage: 'starting',
          });
        },
        countRows: async (tx) => (await tx.select({ n: count() }).from(stores))[0]?.n ?? 0,
        updateRows: async (tx) =>
          (await tx.update(stores).set({ name: 'hijacked' }).returning()).length,
        deleteRows: async (tx) => (await tx.delete(stores).returning()).length,
      },
    );
  });

  it('cannot reach another account by id even when the id is known', async () => {
    const found = await runInTenantContext(app, { accountId: B }, (tx) =>
      tx.select().from(accounts).where(eq(accounts.id, A)),
    );
    expect(found).toEqual([]);
  });

  it('applies the policies to the owner role too (FORCE)', async () => {
    // The owner reads accounts only for its own functions (the platform admin's reads, 0084);
    // it writes none outside a tenant's context.
    await expect(
      owner.db.insert(accounts).values({ name: 'Written by the owner' }),
    ).rejects.toThrow();
    const renamed = await owner.db
      .update(accounts)
      .set({ name: 'Renamed by the owner' })
      .returning({ id: accounts.id });
    expect(renamed).toEqual([]);
    expect(await owner.db.delete(accounts).returning({ id: accounts.id })).toEqual([]);
  });
});
